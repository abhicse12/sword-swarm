import { useEffect, useState } from 'react'
import Scene from './components/Scene'
import HandTracker from './components/HandTracker'
import { useHandStore, type FlowPattern, type GestureState } from './store/useHandStore'

const GESTURE_LABEL: Record<GestureState, string> = {
  IDLE: 'Idle orbit',
  GATHER: 'Fist · Vortex',
  EXPAND: 'Open palm · Halo',
  POINT: 'Point · Lance',
  FLOW: 'Peace · Flow',
}

const FLOW_LABEL: Record<FlowPattern, string> = {
  OCEAN: 'Ocean',
  RIPPLE: 'Ripple',
  DRAGON: 'Dragon',
  HELIX: 'Helix',
}

/** Big centred label that flashes the new pattern name whenever it changes (swipe, key or button). */
function PatternToast() {
  const [toast, setToast] = useState<{ pattern: FlowPattern; id: number } | null>(null)

  useEffect(
    () =>
      useHandStore.subscribe((state, prev) => {
        if (state.flowPattern !== prev.flowPattern) {
          setToast((t) => ({ pattern: state.flowPattern, id: (t?.id ?? 0) + 1 }))
        }
      }),
    [],
  )

  if (!toast) return null
  return (
    // key restarts the CSS animation on every change.
    <div key={toast.id} className="toast" role="status" onAnimationEnd={() => setToast(null)}>
      {FLOW_LABEL[toast.pattern]}
    </div>
  )
}

function Hud() {
  // Only low-frequency values are subscribed here; positions never re-render React.
  const gesture = useHandStore((s) => s.gestureState)
  const detected = useHandStore((s) => s.isHandDetected)
  const inputMode = useHandStore((s) => s.inputMode)
  const status = useHandStore((s) => s.statusMessage)
  const showPreview = useHandStore((s) => s.showPreview)
  const setInputMode = useHandStore((s) => s.setInputMode)
  const togglePreview = useHandStore((s) => s.togglePreview)
  const flowPattern = useHandStore((s) => s.flowPattern)
  const setFlowPattern = useHandStore((s) => s.setFlowPattern)
  // Rounded to 5% steps so the meter re-renders only on visible change, not every frame.
  const waveHeight = useHandStore((s) => Math.round(s.waveHeight * 20) / 20)
  // Rounded to 5° steps for the same reason.
  const waveDeg = useHandStore((s) => Math.round((s.waveDirection * 180) / Math.PI / 5) * 5)
  const rippleFlow = Math.abs(waveDeg) < 45 ? 'Outward' : Math.abs(waveDeg) > 135 ? 'Inward' : 'Swirl'

  // 4–7 choose the flow pattern in both input modes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '4') setFlowPattern('OCEAN')
      if (e.key === '5') setFlowPattern('RIPPLE')
      if (e.key === '6') setFlowPattern('DRAGON')
      if (e.key === '7') setFlowPattern('HELIX')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setFlowPattern])

  const label = gesture === 'FLOW' ? `Peace · ${FLOW_LABEL[flowPattern]}` : GESTURE_LABEL[gesture]

  return (
    <div className="hud">
      <div className="hud__panel">
        <h1 className="hud__title">Sword Swarm</h1>
        <div className={`hud__gesture ${detected ? 'is-live' : ''}`}>
          {detected ? label : 'No hand detected'}
        </div>
        {detected && gesture === 'FLOW' && (
          <div className="hud__meter" aria-label={`Wave height ${Math.round(waveHeight * 100)}%`}>
            <span className="hud__meter-label">Wave height</span>
            <span className="hud__meter-track">
              <span className="hud__meter-fill" style={{ width: `${waveHeight * 100}%` }} />
            </span>
          </div>
        )}
        {detected && gesture === 'FLOW' && (
          <div className="hud__meter" aria-label={`Wave direction ${waveDeg} degrees`}>
            <span className="hud__meter-label">Direction</span>
            {/* CSS rotation is clockwise, waveDirection is counter-clockwise. */}
            <span className="hud__compass" style={{ transform: `rotate(${-waveDeg}deg)` }}>
              ➜
            </span>
            <span>{flowPattern === 'RIPPLE' ? rippleFlow : `${waveDeg}°`}</span>
          </div>
        )}
        <p className="hud__status">{status}</p>
        {inputMode === 'webcam' ? (
          <ul className="hud__help">
            <li>
              <b>Fist</b> gathers a vortex
            </li>
            <li>
              <b>Open palm</b> raises the halo
            </li>
            <li>
              <b>Point</b> aims the blades
            </li>
            <li>
              <b>Peace ✌</b> turns them into a wave
            </li>
            <li>
              Then <b>pinch</b> thumb and index: closer is calmer, wider is taller
            </li>
            <li>
              <b>Tilt</b> your hand like a steering wheel to turn the waves
            </li>
            <li>
              <b>Swipe</b> left or right to change the pattern
            </li>
          </ul>
        ) : (
          <ul className="hud__help">
            <li>
              <b>Move</b> the mouse to lead the swarm
            </li>
            <li>
              <b>Left hold</b> vortex · <b>Right hold</b> halo · <b>Middle hold</b> lance
            </li>
            <li>
              Keys <b>1</b> vortex · <b>2</b> halo · <b>3</b> lance · <b>0</b> idle
            </li>
            <li>
              <b>4</b> ocean · <b>5</b> ripple · <b>6</b> dragon · <b>7</b> helix
            </li>
            <li>
              <b>Scroll</b> height · <b>← →</b> direction
            </li>
          </ul>
        )}
        <div className="hud__segment" role="group" aria-label="Wave pattern">
          {(Object.keys(FLOW_LABEL) as FlowPattern[]).map((p) => (
            <button
              key={p}
              type="button"
              className={flowPattern === p ? 'is-active' : ''}
              aria-pressed={flowPattern === p}
              onClick={() => setFlowPattern(p)}
            >
              {FLOW_LABEL[p]}
            </button>
          ))}
        </div>
        <div className="hud__actions">
          <button type="button" onClick={() => setInputMode(inputMode === 'webcam' ? 'mouse' : 'webcam')}>
            {inputMode === 'webcam' ? 'Use mouse' : 'Use webcam'}
          </button>
          {inputMode === 'webcam' && (
            <button type="button" onClick={togglePreview}>
              {showPreview ? 'Hide camera' : 'Show camera'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <>
      <Scene />
      <Hud />
      <PatternToast />
      <HandTracker />
    </>
  )
}
