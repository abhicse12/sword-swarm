import { create } from 'zustand'

export type GestureState = 'IDLE' | 'GATHER' | 'EXPAND' | 'POINT' | 'FLOW'
/** Wave formations the FLOW gesture can show, in swipe / cycle order. */
export const FLOW_PATTERNS = ['OCEAN', 'RIPPLE', 'DRAGON', 'HELIX'] as const
export type FlowPattern = (typeof FLOW_PATTERNS)[number]
export type InputMode = 'webcam' | 'mouse'
export type TrackerStatus = 'loading' | 'ready' | 'error'
export type Vec3 = [number, number, number]

/** Camera settings shared by the scene and the screen-to-world mapping. */
export const CAMERA_Z = 12
export const CAMERA_FOV = 50

/** Wave height control at which the waves look as originally tuned (amplitude multiplier ≈ 1). */
export const DEFAULT_WAVE_HEIGHT = 0.45

/** Converts the 0..1 wave height control into an amplitude multiplier for the wave functions. */
export function waveAmplitude(waveHeight: number): number {
  return 0.15 + waveHeight * 1.85
}

/** High-frequency write; skips tiny changes so subscribers aren't woken for noise. */
export function setWaveHeight(value: number): void {
  const v = Math.min(1, Math.max(0, value))
  if (Math.abs(useHandStore.getState().waveHeight - v) > 0.002) useHandStore.setState({ waveHeight: v })
}

/** High-frequency write, clamped to -π..π (no wrap, so smoothing never spins the long way round). */
export function setWaveDirection(radians: number): void {
  const v = Math.min(Math.PI, Math.max(-Math.PI, radians))
  if (Math.abs(useHandStore.getState().waveDirection - v) > 0.002) useHandStore.setState({ waveDirection: v })
}

interface HandState {
  /** Hand (or cursor) position in Three.js world units. */
  targetPos: Vec3
  /** Unit vector the swarm aims along in POINT mode. */
  pointDir: Vec3
  isHandDetected: boolean
  gestureState: GestureState
  inputMode: InputMode
  trackerStatus: TrackerStatus
  statusMessage: string
  showPreview: boolean
  flowPattern: FlowPattern
  /** Wave height control, 0 (calm) .. 1 (towering). Set by pinch or mouse wheel. */
  waveHeight: number
  /**
   * Wave direction in radians, -π..π, counter-clockwise as seen on screen. 0 = waves travel right.
   * Set by hand roll or arrow keys.
   */
  waveDirection: number
  setInputMode: (mode: InputMode) => void
  togglePreview: () => void
  setFlowPattern: (pattern: FlowPattern) => void
  /** Next (+1) or previous (−1) pattern, wrapping around. */
  cycleFlowPattern: (step: 1 | -1) => void
}

export const useHandStore = create<HandState>()((set) => ({
  targetPos: [0, 0, 0],
  pointDir: [0, 0, 1],
  isHandDetected: false,
  gestureState: 'IDLE',
  inputMode: 'webcam',
  trackerStatus: 'loading',
  statusMessage: 'Starting webcam…',
  showPreview: true,
  flowPattern: 'OCEAN',
  setFlowPattern: (flowPattern) => set({ flowPattern }),
  cycleFlowPattern: (step) =>
    set((s) => {
      const n = FLOW_PATTERNS.length
      const i = FLOW_PATTERNS.indexOf(s.flowPattern)
      return { flowPattern: FLOW_PATTERNS[(i + step + n) % n] }
    }),
  waveHeight: DEFAULT_WAVE_HEIGHT,
  waveDirection: 0,
  setInputMode: (inputMode) =>
    set({
      inputMode,
      isHandDetected: false,
      gestureState: 'IDLE',
      trackerStatus: inputMode === 'webcam' ? 'loading' : 'ready',
      statusMessage: inputMode === 'webcam' ? 'Starting webcam…' : 'Mouse mode',
    }),
  togglePreview: () => set((s) => ({ showPreview: !s.showPreview })),
}))

/**
 * High-frequency writes. Called from rAF / pointer handlers, never from React render.
 * Components that need these values read them with useHandStore.getState() inside useFrame.
 */
export function setHandFrame(
  targetPos: Vec3,
  pointDir: Vec3,
  isHandDetected: boolean,
  gestureState: GestureState,
): void {
  const s = useHandStore.getState()
  // Only replace the flags when they change so UI subscribers are not woken every frame.
  if (s.isHandDetected !== isHandDetected || s.gestureState !== gestureState) {
    useHandStore.setState({ targetPos, pointDir, isHandDetected, gestureState })
  } else {
    useHandStore.setState({ targetPos, pointDir })
  }
}

/**
 * Maps a normalized screen point (0..1, origin top-left) onto the z = 0 plane
 * as seen by the scene camera.
 */
export function screenToWorld(nx: number, ny: number, z = 0): Vec3 {
  const halfH = Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180) * (CAMERA_Z - z)
  const halfW = halfH * (window.innerWidth / window.innerHeight)
  return [(nx * 2 - 1) * halfW, -(ny * 2 - 1) * halfH, z]
}
