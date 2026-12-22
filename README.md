# Sword Swarm

Control a swarm of **5,000 glowing 3D swords** with your hand, live, through your webcam.

Make a fist and the blades collapse into a spinning vortex around your hand. Open your palm and they rise into a halo behind you. Point, and they line up into a lance aimed where your finger points. Show a peace sign ✌️ and they become a wave (an ocean, a ripple, a dragon or a DNA helix) whose height and direction you shape by pinching and turning your hand.

Everything runs in the browser. There is no backend, and webcam frames never leave your machine.

## Preview

![Sword Swarm running in mouse mode](./screenshots/sword-swarm.png)

### All formations

| | |
|:---:|:---:|
| ![Vortex: swords in a spinning sphere](./screenshots/formations/vortex.jpg) | ![Halo: swords fanned into rings](./screenshots/formations/halo.jpg) |
| ✊ **Vortex** (fist) | 🖐 **Halo** (open palm) |
| ![Lance: swords in a column](./screenshots/formations/lance.jpg) | ![Idle: a tilted galaxy disc](./screenshots/formations/idle.jpg) |
| ☝️ **Lance** (point) | **Idle** (no hand) |
| ![Ocean: a rolling sheet of swords](./screenshots/formations/ocean.jpg) | ![Ripple: rings spreading out](./screenshots/formations/ripple.jpg) |
| 🌊 **Ocean** (✌️ flow) | 💧 **Ripple** (✌️ flow) |
| ![Dragon: a serpent of swords](./screenshots/formations/dragon.jpg) | ![Helix: a DNA double helix of swords](./screenshots/formations/helix.jpg) |
| 🐉 **Dragon** (✌️ flow) | 🧬 **Helix** (✌️ flow) |

---

## Contents

- [Preview](#preview)
  - [All formations](#all-formations)
- [Quick start](#quick-start)
- [Controls](#controls)
- [Tech stack and why](#tech-stack-and-why)
- [How it works](#how-it-works)
- [Project structure](#project-structure)
- [Tuning](#tuning)
- [Troubleshooting](#troubleshooting)
- [Privacy](#privacy)

---

## Quick start

**Requirements:** Node.js 20.19+ or 22.12+ (required by Vite 8) and a browser with WebGL2 (any recent Chrome, Edge, Firefox or Safari). A webcam is optional; without one the app falls back to mouse control.

```bash
npm install
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`) and allow camera access.

| Script | What it does |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm run build` | Type-checks with `tsc`, then builds to `dist/` |
| `npm run preview` | Serves the production build locally |

> Browsers only allow webcam access on `localhost` or over HTTPS. If you deploy the build, serve it over HTTPS.

---

## Controls

### Webcam

| Hand | Formation |
|---|---|
| ✊ Fist | **Vortex:** a tight spinning sphere around your hand |
| 🖐 Open palm | **Halo:** counter-rotating rings fanning out behind your hand |
| ☝️ Point (index only) | **Lance:** a spiralling column aimed along your finger |
| ✌️ Peace sign | **Flow:** the selected wave pattern (see below) |
| No hand | **Idle:** a slow, tilted galaxy disc |

Once you are in **Flow** (✌️), it stays on while you adjust it, so you can move your fingers freely:

| While flowing | Effect |
|---|---|
| **Pinch** thumb and index | Wave height: fingers together = calm, apart = tall |
| **Tilt** your hand like a steering wheel | Wave direction |
| **Swipe** left / right quickly | Previous / next pattern |

To leave Flow, hold a fist, an open palm or a point for about a quarter of a second.

### Flow patterns

| Pattern | What you see | Pinch controls | Tilt controls |
|---|---|---|---|
| 🌊 **Ocean** | A tilted sheet of swords rolling like the sea, with a swell under your hand | Wave height | Which way the waves travel |
| 💧 **Ripple** | Rings spreading across a pond centred on your hand | Wave height | Upright = outward, half-turn = whirlpool, full turn = inward |
| 🐉 **Dragon** | A serpent flying figure-8s around your hand, its body following the head's path | How much the body slithers | Tilt of the flight path |
| 🧬 **Helix** | A spinning DNA double helix through your hand, with rungs | Helix radius | Angle of the helix axis |

### Mouse fallback

Used automatically if no webcam is available, or switch to it with the **Use mouse** button.

| Input | Effect |
|---|---|
| Move | Lead the swarm |
| Hold left / right / middle button | Vortex / Halo / Lance |
| `1` `2` `3` `0` | Vortex / Halo / Lance / Idle |
| `4` `5` `6` `7` | Flow as Ocean / Ripple / Dragon / Helix |
| Scroll wheel | Wave height |
| `←` `→` | Wave direction (15° steps) |

The **Ocean / Ripple / Dragon / Helix** buttons in the panel work in both modes, and so do keys `4`–`7`.

---

## Tech stack and why

| Technology | Role | Why this choice |
|---|---|---|
| **React 19 + TypeScript** | UI shell, component structure | Components keep the tracker, the swarm and the effects independent. TypeScript catches mistakes in the math-heavy code, such as a wrong gesture name or a missing formation, at build time. |
| **Vite** | Dev server and bundler | Near-instant startup and hot reload, and it handles TypeScript with no configuration. |
| **Three.js** | WebGL 3D engine | The standard for 3D in the browser. It provides the `InstancedMesh` that makes 5,000 swords affordable. |
| **React Three Fiber** | React renderer for Three.js | Write the scene as JSX, with a `useFrame` hook that runs every frame, while still getting direct access to raw Three.js objects for the performance-critical parts. |
| **@react-three/drei** | Ready-made helpers | `<Sparkles />` for the floating dust, so there is no need to write a particle system. |
| **@react-three/postprocessing** + **postprocessing** | Screen effects | Bloom produces the anime-style energy glow; also vignette and tone mapping. |
| **MediaPipe Tasks Vision** | Hand tracking | Google's `HandLandmarker` finds 21 points per hand in real time, in the browser (WebAssembly + GPU). No server and no training needed. |
| **Zustand** | Shared state | A tiny store that can be **read and written outside React**. That is essential here; see below. |

### Why Zustand instead of React state?

The hand position changes 30–60 times a second. If it lived in React state (`useState`, Context), every update would re-render components, and at that rate React would become the bottleneck.

With Zustand:

- the **tracker writes** with `setState` directly from its camera loop, outside React;
- the **3D scene reads** with `useHandStore.getState()` inside `useFrame`, which re-renders nothing;
- the **panel subscribes** only to slow-changing values (current gesture, pattern). Even the meters are rounded to 5% / 5° steps, so they re-render only when the change is visible.

### Why `InstancedMesh`?

5,000 separate meshes would mean 5,000 draw calls per frame, which no browser can do at 60 FPS. An `InstancedMesh` draws **all 5,000 swords in a single draw call**: one shared sword shape, plus one transform matrix and one colour per sword, uploaded to the GPU as a single buffer.

---

## How it works

### Data flow

```mermaid
flowchart LR
    CAM[Webcam] --> MP[MediaPipe<br/>HandLandmarker]
    MP -->|21 landmarks / frame| HT[HandTracker<br/>gestures · pinch · roll · swipe]
    MOUSE[Mouse / keyboard] -.fallback.-> HT
    HT -->|setState, outside React| ST[(Zustand store)]
    ST -->|getState in useFrame| SW[SwordSwarm]
    ST -->|getState in useFrame| MC[MagicCircle]
    ST -->|throttled selectors| HUD[HUD panel]
    SW --> FX[Bloom · Vignette · Tone mapping]
    MC --> FX
    FX --> SCREEN[Screen]
```

There are two independent loops:

1. **Tracking loop** in `HandTracker`, run on `requestAnimationFrame` and processed only when the camera delivers a new frame. It reads the hand and writes the results to the store.
2. **Render loop**, `useFrame` in React Three Fiber, once per display frame. It reads the store and moves every sword.

Because they only communicate through the store, a slow camera never slows down the rendering, and the reverse is also true.

### 1. Hand tracking (`HandTracker.tsx`)

Each camera frame goes through these steps:

1. **Detect.** `HandLandmarker.detectForVideo()` returns 21 normalized 3D landmarks (wrist, knuckles, finger joints, fingertips).
2. **Classify the gesture.** A finger counts as *extended* when its tip is more than 1.45× as far from the wrist as its knuckle is. Using a ratio makes this work at any distance from the camera.
   - index only → `POINT`
   - index + middle → `FLOW`
   - 3–4 fingers → `EXPAND`
   - none → `GATHER`
3. **Debounce.** A new gesture must hold for 4 frames before it takes effect, which removes flicker. `FLOW` is *latched*: pinching bends the index finger, which would otherwise read as another gesture, so leaving `FLOW` takes a clear gesture held for 8 frames, and never while the fingers are touching.
4. **Position.** The palm centre (or the index fingertip when pointing) is mirrored, as in a mirror, and mapped from screen space onto the 3D plane the camera sees. Depth comes from **apparent palm size**: a bigger hand means a hand closer to the camera. The position is then smoothed.
5. **Flow controls** (only in `FLOW`):
   - **Pinch:** thumb-tip to index-tip distance divided by palm length gives a 0–1 wave height.
   - **Roll:** the angle of the wrist-to-middle-knuckle line, with an 8° dead zone, gives the wave direction.
   - **Swipe:** the palm moving more than 22% of the frame width within 220 ms, mostly horizontally, cycles the pattern. Swipes then stay disarmed until the hand settles, so the return stroke isn't read as a swipe back.
6. **Dropout grace.** If MediaPipe loses the hand for up to 10 frames (common during fast swipes because of motion blur), the last pose is held instead of resetting.

If `getUserMedia` fails (no camera, permission denied), the tracker switches to mouse mode and shows the reason in the panel.

### 2. The swarm (`SwordSwarm.tsx`)

**The sword shape** is built once in code by merging five simple shapes: a blade (a 4-sided cylinder flattened into a diamond cross-section), a tip, a crossguard, a grip and a pommel. Each part carries a per-vertex `aGlow` value, so the blade blazes while the grip stays dark.

**The glow material** is a `MeshStandardMaterial` with a small shader injection (`onBeforeCompile`) that multiplies the emissive light by each sword's colour (green, gold or cyan) and by `aGlow`. With `toneMapped={false}` the brightness can exceed 1.0, and the bloom pass picks up exactly those pixels.

**Every frame, for each of the 5,000 swords:**

```
1. target  = formation(gesture, sword's random seed, time, hand)   → where it should be
2. heading = the formation's flow direction at that point          → where its tip should point
3. position  += (target − position) × (1 − e^(−dt·speed))          → smooth, frame-rate independent
4. if moving fast: blend heading toward its velocity                → blades fly tip-first
5. heading   → quaternion (rotate +Y onto heading)
6. position + quaternion + scale → write 16 floats into the instance matrix
```

Each sword has its own random speed, so in a transition the swarm streams rather than moving as one rigid block.

**Formations** are plain math on each sword's fixed random numbers:

| Formation | Shape |
|---|---|
| Vortex | Points on a Fibonacci sphere, rotated around the hand; inner shells spin faster |
| Halo | Polar coordinates, `√random` radius for even density, alternating spin per ring |
| Lance | A cone behind the fingertip, built on an orthonormal basis around the pointing direction |
| Idle | A tilted disc orbiting at radius-dependent speed |
| Ocean | A grid sheet; height = sum of three travelling sine waves + a Gaussian swell under the hand |
| Ripple | Polar disc; height = `sin(k·r − phase)·e^(−r)`, with the phase accumulated over time so speed can change without jumps |
| Dragon | The head follows a figure-8 path `H(t)`; a body segment at position `s` sits at `H(t − s·span)`, so the body traces the head's exact path |
| Helix | Two strands at angle `u·k − spin·t` and `+π` around an axis; ~12% of swords form the rungs |

**Heading without calculus.** For the wave patterns, the blade direction is not derived by hand. The height function is evaluated twice, a tiny step apart, and the difference gives the surface direction. Blades therefore lie along the wave and tilt with its slope, and any new pattern gets correct headings for free.

**No garbage in the hot loop.** All per-sword state lives in flat `Float32Array`s (structure-of-arrays), and the matrix is composed by hand straight into the instance buffer. Nothing is allocated per frame, so the garbage collector never causes stutter.

### 3. Atmosphere (`MagicCircle.tsx`, `Scene.tsx`)

- **Magic circle:** a single plane with a custom fragment shader that draws everything procedurally (concentric rings, tick marks, a band of hashed "runes", a rotating hexagram and square, and a soft aura), plus two glowing torus rings on tilted axes. Additive blending makes overlaps glow brighter. It drifts with the hand and scales and brightens per gesture.
- **Hand light:** a point light that follows the hand so nearby blades catch highlights.
- **Dust:** two layers of drei `<Sparkles />`.
- **Post-processing:** `Bloom` (mipmap blur, luminance threshold 1, intensity 1.5) → `Vignette` → `ToneMapping` (ACES). The effect composer disables the renderer's own tone mapping, so it is applied as the final effect to stop the HDR glow from clipping to flat white.

---

## Project structure

```
sword-swarm/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── main.tsx                  # React entry point
    ├── App.tsx                   # Composes the scene, HUD panel, pattern toast and tracker
    ├── index.css                 # HUD, webcam preview and toast styles
    ├── store/
    │   └── useHandStore.ts       # Zustand store + fast setters + screen→world mapping
    └── components/
        ├── HandTracker.tsx       # Webcam, MediaPipe, gestures, pinch/roll/swipe, mouse fallback
        ├── SwordSwarm.tsx        # Sword geometry, glow material, all formations, per-frame update
        ├── MagicCircle.tsx       # Procedural shader circle + orbiting rings
        └── Scene.tsx             # Canvas, camera, lights, sparkles, post-processing
```

---

## Tuning

All knobs are named constants at the top of their files.

| What | Where | Constant |
|---|---|---|
| Number of swords | `Scene.tsx` | `<SwordSwarm count={5000} />` |
| Sword colours | `SwordSwarm.tsx` | `PALETTE`, `PALETTE_WEIGHTS` |
| Glow strength per gesture | `SwordSwarm.tsx` | `EMISSIVE_BY_GESTURE` |
| Pattern shapes | `SwordSwarm.tsx` | `OCEAN`, `RIPPLE`, `DRAGON`, `HELIX` |
| Wave formulas | `SwordSwarm.tsx` | `oceanHeight()`, `rippleHeight()`, `dragonPath()` |
| Gesture flicker vs. responsiveness | `HandTracker.tsx` | `GESTURE_STABLE_FRAMES`, `FLOW_EXIT_FRAMES` |
| Finger-extended threshold | `HandTracker.tsx` | `1.45` in `extendedFingers()` |
| Pinch range | `HandTracker.tsx` | `PINCH_CLOSED`, `PINCH_OPEN` |
| Steering sensitivity | `HandTracker.tsx` | `ROLL_DEAD_ZONE`, `ROLL_FULL_RANGE` |
| Swipe sensitivity | `HandTracker.tsx` | `SWIPE_MIN_DISTANCE`, `SWIPE_WINDOW_MS`, `SWIPE_COOLDOWN_MS` |
| Height range | `useHandStore.ts` | `waveAmplitude()` |
| Bloom | `Scene.tsx` | `<Bloom … />` props |

**Adding a new pattern** takes three steps:

1. Add its name to `FLOW_PATTERNS` in `useHandStore.ts`.
2. Add its label to `FLOW_LABEL` in `App.tsx`. The button and the swipe order then pick it up automatically.
3. Add a `gesture === 'FLOW' && pattern === '…'` branch in `SwordSwarm.tsx` that sets the target position (`tx, ty, tz`) and heading (`fx, fy, fz`).

TypeScript will flag any place you missed.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Panel says *Webcam unavailable* | Allow camera permission in the browser, make sure no other app is using the camera, and use `localhost` or HTTPS. |
| Stuck on *Loading hand model…* | The model (~8 MB) and WASM are downloaded from Google's storage and jsDelivr on first load. Check your network or ad-blocker. |
| Gestures flicker or misfire | Use even lighting and keep your whole hand in frame. Raise `GESTURE_STABLE_FRAMES`, or adjust the `1.45` finger threshold. |
| Swipes trigger too often / not at all | Raise / lower `SWIPE_MIN_DISTANCE`. |
| Low frame rate | Lower the `count` in `Scene.tsx`, or reduce `dpr={[1, 1.5]}` to `1`. |
| After upgrading `@mediapipe/tasks-vision`, tracking fails | `WASM_URL` in `HandTracker.tsx` is pinned to the installed version (`1.3.0`). Update both together. |

---

## Privacy

Hand tracking runs **entirely on your device** in WebAssembly. Camera frames are never uploaded or stored. The only network requests are one-time downloads of the MediaPipe runtime (jsDelivr CDN) and the hand-landmark model (Google Cloud Storage).
