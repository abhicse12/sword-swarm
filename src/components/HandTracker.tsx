import { useEffect, useRef } from 'react'
import {
  DrawingUtils,
  FilesetResolver,
  HandLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision'
import {
  screenToWorld,
  setHandFrame,
  setWaveDirection,
  setWaveHeight,
  useHandStore,
  type GestureState,
  type Vec3,
} from '../store/useHandStore'

// Keep this version in sync with the @mediapipe/tasks-vision version in package.json.
const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

/** Frames a new gesture must persist before it is committed (removes flicker). */
const GESTURE_STABLE_FRAMES = 4
/** In FLOW, frames another gesture must persist before it can end the flow (pinching bends fingers). */
const FLOW_EXIT_FRAMES = 8
/** Thumb–index distance (in palm lengths) treated as a closed pinch / fully open pinch. */
const PINCH_CLOSED = 0.2
const PINCH_OPEN = 1.1
/** Below this the fingers are touching: never leave FLOW while pinched. */
const PINCH_TOUCH = 0.25
/** Smoothing for the pinch-driven wave height. */
const PINCH_SMOOTHING = 0.3
/** Hand roll within ±ROLL_DEAD_ZONE of upright counts as upright (default wave direction). */
const ROLL_DEAD_ZONE = (8 * Math.PI) / 180
/** Roll beyond the dead zone that maps to a full half-turn (±180°) of wave direction. */
const ROLL_FULL_RANGE = (64 * Math.PI) / 180
/** Smoothing for the roll-driven wave direction. */
const ROLL_SMOOTHING = 0.25
/**
 * Frames the hand may vanish before we treat it as gone. Fast swipes blur the frame and
 * MediaPipe can drop the hand briefly; without this, wave mode would reset mid-swipe.
 */
const LOST_HAND_GRACE_FRAMES = 10
/** Swipe: horizontal palm travel (fraction of frame width) within the time window. */
const SWIPE_MIN_DISTANCE = 0.22
const SWIPE_WINDOW_MS = 220
/** Swipe must be this much more horizontal than vertical. */
const SWIPE_HORIZONTAL_RATIO = 2
/** Minimum time between swipes. */
const SWIPE_COOLDOWN_MS = 700
/** After a swipe, the palm must stay within this travel over the window before swipes re-arm. */
const SWIPE_SETTLE_DISTANCE = 0.05
/** Screen-space gain so the swarm can reach the edges without your hand leaving the frame. */
const REACH_GAIN = 1.3
/** Exponential smoothing factor for the tracked position (0 = frozen, 1 = raw). */
const POSITION_SMOOTHING = 0.45

// MediaPipe hand landmark indices.
const WRIST = 0
const THUMB_TIP = 4
const INDEX_MCP = 5
const INDEX_TIP = 8
const MIDDLE_MCP = 9
const FINGERS: ReadonlyArray<readonly [tip: number, mcp: number]> = [
  [8, 5], // index
  [12, 9], // middle
  [16, 13], // ring
  [20, 17], // pinky
]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function dist(a: NormalizedLandmark, b: NormalizedLandmark, aspect: number): number {
  const dx = (a.x - b.x) * aspect
  const dy = a.y - b.y
  const dz = (a.z - b.z) * aspect
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

/** A finger counts as extended when its tip is much further from the wrist than its knuckle. */
function extendedFingers(lm: NormalizedLandmark[], aspect: number): boolean[] {
  const wrist = lm[WRIST]
  return FINGERS.map(([tip, mcp]) => dist(lm[tip], wrist, aspect) > dist(lm[mcp], wrist, aspect) * 1.45)
}

function classifyGesture(lm: NormalizedLandmark[], aspect: number): GestureState {
  const [index, middle, ring, pinky] = extendedFingers(lm, aspect)
  const count = [index, middle, ring, pinky].filter(Boolean).length
  if (index && !middle && !ring && !pinky) return 'POINT'
  if (index && middle && !ring && !pinky) return 'FLOW' // peace sign
  if (count >= 3) return 'EXPAND'
  if (count === 0) return 'GATHER'
  return 'IDLE'
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / len, v[1] / len, v[2] / len]
}

async function createLandmarker(): Promise<HandLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL)
  const options = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO' as const,
    numHands: 1,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.5,
  })
  try {
    return await HandLandmarker.createFromOptions(fileset, options('GPU'))
  } catch {
    return await HandLandmarker.createFromOptions(fileset, options('CPU'))
  }
}

export default function HandTracker() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inputMode = useHandStore((s) => s.inputMode)
  const showPreview = useHandStore((s) => s.showPreview)
  const trackerStatus = useHandStore((s) => s.trackerStatus)

  // ── Webcam + MediaPipe pipeline ─────────────────────────────────────────────
  useEffect(() => {
    if (inputMode !== 'webcam') return
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const drawer = new DrawingUtils(ctx)

    let cancelled = false
    let stream: MediaStream | null = null
    let landmarker: HandLandmarker | null = null
    let raf = 0
    let lastVideoTime = -1
    let smoothed: Vec3 | null = null
    let committed: GestureState = 'IDLE'
    let candidate: GestureState = 'IDLE'
    let candidateFrames = 0
    let missingFrames = 0
    // Swipe tracking: recent palm samples in mirrored, normalized screen space.
    const swipeHistory: { x: number; y: number; t: number }[] = []
    let swipeArmed = true
    let lastSwipeAt = -Infinity

    const resetTracking = () => {
      smoothed = null
      candidateFrames = 0
      committed = 'IDLE'
      swipeHistory.length = 0
      swipeArmed = true
    }

    /** Detects a fast horizontal palm swipe while in FLOW and cycles the wave pattern. */
    const detectSwipe = (lm: NormalizedLandmark[]) => {
      const now = performance.now()
      swipeHistory.push({ x: 1 - lm[MIDDLE_MCP].x, y: lm[MIDDLE_MCP].y, t: now })
      while (swipeHistory.length > 0 && now - swipeHistory[0].t > SWIPE_WINDOW_MS) swipeHistory.shift()
      if (committed !== 'FLOW' || swipeHistory.length < 3) return

      const first = swipeHistory[0]
      const last = swipeHistory[swipeHistory.length - 1]
      const dx = last.x - first.x
      const dy = last.y - first.y

      if (!swipeArmed) {
        // Re-arm only once the hand has settled, so the return stroke of a swipe isn't
        // read as a swipe in the opposite direction.
        if (now - lastSwipeAt > SWIPE_COOLDOWN_MS && Math.abs(dx) < SWIPE_SETTLE_DISTANCE) swipeArmed = true
        return
      }
      if (Math.abs(dx) > SWIPE_MIN_DISTANCE && Math.abs(dx) > Math.abs(dy) * SWIPE_HORIZONTAL_RATIO) {
        useHandStore.getState().cycleFlowPattern(dx > 0 ? 1 : -1)
        swipeArmed = false
        lastSwipeAt = now
        swipeHistory.length = 0
      }
    }

    const stopAll = () => {
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      landmarker?.close()
      landmarker = null
      video.srcObject = null
    }

    const processLandmarks = (lm: NormalizedLandmark[] | undefined) => {
      const prev = useHandStore.getState()
      if (!lm) {
        missingFrames++
        if (missingFrames <= LOST_HAND_GRACE_FRAMES && prev.isHandDetected) {
          // Brief dropout: hold the last pose instead of resetting.
          setHandFrame(prev.targetPos, prev.pointDir, true, committed)
          return
        }
        resetTracking()
        setHandFrame(prev.targetPos, prev.pointDir, false, 'IDLE')
        return
      }
      missingFrames = 0

      const aspect = video.videoWidth / video.videoHeight || 4 / 3
      const palmSize = dist(lm[WRIST], lm[MIDDLE_MCP], aspect)
      // Pinch measured in palm lengths, so it doesn't change with distance from the camera.
      const pinchRatio = dist(lm[THUMB_TIP], lm[INDEX_TIP], aspect) / palmSize

      // Debounced gesture classification.
      const raw = classifyGesture(lm, aspect)
      if (raw === candidate) candidateFrames++
      else {
        candidate = raw
        candidateFrames = 1
      }
      if (committed === 'FLOW') {
        // FLOW is latched: pinching bends the index finger, which would otherwise read as
        // IDLE / GATHER / EXPAND. Leave only for a clear, held gesture without a pinch.
        const isExit = candidate !== 'FLOW' && candidate !== 'IDLE'
        if (isExit && pinchRatio > PINCH_TOUCH && candidateFrames >= FLOW_EXIT_FRAMES) committed = candidate
      } else if (candidateFrames >= GESTURE_STABLE_FRAMES) {
        committed = candidate
      }

      detectSwipe(lm)

      // While flowing, thumb–index spread sets the wave height.
      if (committed === 'FLOW') {
        const target = clamp((pinchRatio - PINCH_CLOSED) / (PINCH_OPEN - PINCH_CLOSED), 0, 1)
        const current = useHandStore.getState().waveHeight
        setWaveHeight(current + (target - current) * PINCH_SMOOTHING)

        // Hand roll (wrist → middle knuckle) steers the waves, like turning a wheel.
        // Measured in the mirrored view the user sees; counter-clockwise is positive.
        const ux = -(lm[MIDDLE_MCP].x - lm[WRIST].x) * aspect
        const uy = -(lm[MIDDLE_MCP].y - lm[WRIST].y)
        const roll = Math.atan2(-ux, uy)
        const beyond = Math.max(0, Math.abs(roll) - ROLL_DEAD_ZONE)
        const steer = Math.sign(roll) * Math.min(beyond / ROLL_FULL_RANGE, 1) * Math.PI
        const dirNow = useHandStore.getState().waveDirection
        setWaveDirection(dirNow + (steer - dirNow) * ROLL_SMOOTHING)
      }

      // Anchor: index fingertip while pointing, palm centre otherwise. The video is mirrored.
      const anchor = committed === 'POINT' ? lm[INDEX_TIP] : lm[MIDDLE_MCP]
      const nx = 0.5 + (1 - anchor.x - 0.5) * REACH_GAIN
      const ny = 0.5 + (anchor.y - 0.5) * REACH_GAIN
      // Apparent palm size gives depth: a bigger hand is closer to the camera.
      const z = clamp((palmSize - 0.22) * 14, -3, 3)
      const raw3: Vec3 = screenToWorld(clamp(nx, 0, 1), clamp(ny, 0, 1), z)

      smoothed = smoothed
        ? [
            smoothed[0] + (raw3[0] - smoothed[0]) * POSITION_SMOOTHING,
            smoothed[1] + (raw3[1] - smoothed[1]) * POSITION_SMOOTHING,
            smoothed[2] + (raw3[2] - smoothed[2]) * POSITION_SMOOTHING,
          ]
        : raw3

      // Direction of the index finger (knuckle → tip), mirrored, with a forward bias toward the viewer.
      const tip = lm[INDEX_TIP]
      const mcp = lm[INDEX_MCP]
      const dir = normalize([
        -(tip.x - mcp.x) * aspect,
        -(tip.y - mcp.y),
        (mcp.z - tip.z) * aspect + 0.08,
      ])
      const pd = prev.pointDir
      const pointDir = normalize([pd[0] + (dir[0] - pd[0]) * 0.35, pd[1] + (dir[1] - pd[1]) * 0.35, pd[2] + (dir[2] - pd[2]) * 0.35])

      setHandFrame(smoothed, pointDir, true, committed)
    }

    const draw = (lm: NormalizedLandmark[] | undefined) => {
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (!lm || !useHandStore.getState().showPreview) return
      drawer.drawConnectors(lm, HandLandmarker.HAND_CONNECTIONS, { color: '#3dffb0', lineWidth: 3 })
      drawer.drawLandmarks(lm, { color: '#ffd166', fillColor: '#0b0b12', lineWidth: 1.5, radius: 3 })
      if (committed === 'FLOW') {
        // Pinch gauge: thumb tip to index tip.
        const a = lm[THUMB_TIP]
        const b = lm[INDEX_TIP]
        ctx.strokeStyle = '#3de8ff'
        ctx.lineWidth = 4
        ctx.beginPath()
        ctx.moveTo(a.x * canvas.width, a.y * canvas.height)
        ctx.lineTo(b.x * canvas.width, b.y * canvas.height)
        ctx.stroke()
      }
    }

    const loop = () => {
      raf = requestAnimationFrame(loop)
      if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) return
      lastVideoTime = video.currentTime
      const result = landmarker.detectForVideo(video, performance.now())
      const lm = result.landmarks[0]
      processLandmarks(lm)
      draw(lm)
    }

    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera API not available')
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: false,
        })
        if (cancelled) return stopAll()
        video.srcObject = stream
        await video.play()
        if (cancelled) return stopAll()

        useHandStore.setState({ statusMessage: 'Loading hand model…' })
        landmarker = await createLandmarker()
        if (cancelled) return stopAll()

        useHandStore.setState({ trackerStatus: 'ready', statusMessage: 'Show your hand to the camera' })
        raf = requestAnimationFrame(loop)
      } catch (err) {
        if (cancelled) return
        stopAll()
        const reason = err instanceof Error ? err.message : String(err)
        useHandStore.getState().setInputMode('mouse')
        useHandStore.setState({ statusMessage: `Webcam unavailable (${reason}). Using mouse.` })
      }
    }

    start()
    return () => {
      cancelled = true
      stopAll()
    }
  }, [inputMode])

  // ── Mouse / keyboard fallback ───────────────────────────────────────────────
  useEffect(() => {
    if (inputMode !== 'mouse') return

    let keyGesture: GestureState = 'IDLE'
    let buttonGesture: GestureState | null = null
    let pos: Vec3 = [0, 0, 0]

    const publish = () => {
      const pointDir = normalize([pos[0], pos[1], 6])
      setHandFrame(pos, pointDir, true, buttonGesture ?? keyGesture)
    }

    const onMove = (e: PointerEvent) => {
      pos = screenToWorld(e.clientX / window.innerWidth, e.clientY / window.innerHeight)
      publish()
    }
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return
      buttonGesture = e.button === 2 ? 'EXPAND' : e.button === 1 ? 'POINT' : 'GATHER'
      publish()
    }
    const onUp = () => {
      buttonGesture = null
      publish()
    }
    const onKey = (e: KeyboardEvent) => {
      // ← / → steer the waves in 15° steps.
      const step = Math.PI / 12
      const { waveDirection } = useHandStore.getState()
      if (e.key === 'ArrowLeft') setWaveDirection(waveDirection + step)
      if (e.key === 'ArrowRight') setWaveDirection(waveDirection - step)
      // 4–7 also pick the flow pattern (handled by the HUD's key listener).
      const map: Record<string, GestureState> = {
        '1': 'GATHER',
        '2': 'EXPAND',
        '3': 'POINT',
        '4': 'FLOW',
        '5': 'FLOW',
        '6': 'FLOW',
        '7': 'FLOW',
        '0': 'IDLE',
      }
      if (map[e.key]) {
        keyGesture = map[e.key]
        publish()
      }
    }
    const onContext = (e: MouseEvent) => e.preventDefault()
    // Scroll up = taller waves, scroll down = calmer.
    const onWheel = (e: WheelEvent) => {
      setWaveHeight(useHandStore.getState().waveHeight - e.deltaY * 0.0008)
    }

    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey)
    window.addEventListener('contextmenu', onContext)
    publish()
    return () => {
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('contextmenu', onContext)
    }
  }, [inputMode])

  // The video element stays mounted while the preview is hidden so tracking keeps running.
  const visible = inputMode === 'webcam' && showPreview
  return (
    <div className={`pip ${visible ? 'pip--visible' : ''}`} aria-hidden={!visible}>
      <video ref={videoRef} className="pip__video" playsInline muted />
      <canvas ref={canvasRef} className="pip__canvas" />
      {trackerStatus === 'loading' && <div className="pip__status">Loading…</div>}
    </div>
  )
}
