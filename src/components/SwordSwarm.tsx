import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useHandStore, waveAmplitude, type GestureState } from '../store/useHandStore'

const PALETTE = ['#39ff88', '#ffc94a', '#3de8ff'] as const
const PALETTE_WEIGHTS = [0.4, 0.25, 0.35] as const

const EMISSIVE_BY_GESTURE: Record<GestureState, number> = {
  IDLE: 2.2,
  GATHER: 3.4,
  EXPAND: 2.8,
  POINT: 3.8,
  FLOW: 2.6,
}

// ── Wave formations ────────────────────────────────────────────────────────────
// Each is a height function over a flat sheet. Positions come from the height; blade
// direction comes from evaluating it twice a small step apart (finite difference), so
// the blades lie along the surface and tilt with the slope of the wave.

const OCEAN = { width: 22, depth: 12, tilt: 0.5, offsetY: -1.8, offsetZ: -2 }
const RIPPLE = { innerRadius: 0.35, radius: 8, tilt: 0.85, offsetY: -0.8, offsetZ: -1 }
const WAVE_EPSILON = 0.05

/**
 * Rolling ocean: three travelling swells plus a raised mound under the hand at (bx, bz).
 * (dX, dZ) is the unit travel direction in the sheet plane; (1, 0) means waves roll right.
 */
function oceanHeight(
  x: number,
  z: number,
  t: number,
  bx: number,
  bz: number,
  dX: number,
  dZ: number,
): number {
  const along = x * dX + z * dZ
  const across = z * dX - x * dZ
  let h =
    0.55 * Math.sin(0.7 * along - 1.4 * t) +
    0.3 * Math.sin(1.3 * (0.6 * along + 0.8 * across) - 2.1 * t) +
    0.12 * Math.sin(2.7 * across + 0.5 * along - 0.9 * t)
  const dx = x - bx
  const dz = z - bz
  h += 1.4 * Math.exp(-(dx * dx + dz * dz) * 0.18)
  return h
}

/**
 * Concentric rings fading with distance. `phase` is accumulated over time by the caller:
 * increasing phase moves the rings outward, decreasing moves them inward.
 */
function rippleHeight(r: number, phase: number): number {
  return (
    0.75 * Math.sin(1.6 * r - phase) * Math.exp(-r * 0.16) +
    0.15 * Math.sin(3.1 * r - phase * 1.4) * Math.exp(-r * 0.3)
  )
}

/** Ripple ring speed (phase units per second) and pond swirl speed (radians per second) at full turn. */
const RIPPLE_SPEED = 3.2
const RIPPLE_SWIRL = 0.6

/**
 * Dragon: the head flies a figure-8 around the hand and every body segment replays the same
 * path a little later in time, so the body follows exactly where the head has been.
 */
const DRAGON = {
  loopRadius: 3.4,
  speed: 0.9, // radians of the figure-8 per second
  bodySpan: 2.6, // seconds of flight path covered by the body (head to tail)
  thickness: 0.5, // body radius at the head
  undulation: 0.3, // slither amplitude at amplitude multiplier 1
}
const DRAGON_TANGENT_STEP = 0.02
const dragonA = new Float32Array(3)
const dragonB = new Float32Array(3)

/** Dragon flight path relative to the hand at time tau, rotated in the screen plane by (cosR, sinR). */
function dragonPath(tau: number, cosR: number, sinR: number, out: Float32Array): void {
  const w = DRAGON.speed * tau
  const R = DRAGON.loopRadius
  const x = R * Math.sin(w)
  const y = 0.45 * R * Math.sin(2 * w)
  out[0] = x * cosR - y * sinR
  out[1] = x * sinR + y * cosR
  out[2] = 0.55 * R * Math.cos(w)
}

/** DNA double helix: two counter-placed strands spinning around an axis, joined by rungs. */
const HELIX = {
  length: 15,
  turnLength: 4.5, // axis distance per full twist
  spin: 1.4, // radians per second
  rungShare: 0.12, // fraction of swords used for the rungs
  rungSpacing: 0.55,
  strandThickness: 0.25,
}

/** Builds one sword (blade + tip + crossguard + grip + pommel) pointing along +Y, pivot at the guard. */
function createSwordGeometry(): THREE.BufferGeometry {
  // Each part carries an `aGlow` value: how strongly it emits light.
  const part = (geo: THREE.BufferGeometry, glow: number) => {
    const count = geo.attributes.position.count
    geo.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(count).fill(glow), 1))
    return geo
  }

  // Four radial segments + flattened Z gives a diamond cross-section: a proper blade edge.
  const blade = new THREE.CylinderGeometry(0.045, 0.06, 0.85, 4, 1)
  blade.scale(1, 1, 0.22)
  blade.translate(0, 0.425 + 0.03, 0)

  const tip = new THREE.ConeGeometry(0.045, 0.24, 4, 1)
  tip.scale(1, 1, 0.22)
  tip.translate(0, 0.88 + 0.12, 0)

  const guard = new THREE.BoxGeometry(0.3, 0.045, 0.07)

  const grip = new THREE.CylinderGeometry(0.022, 0.026, 0.26, 6, 1)
  grip.translate(0, -0.15, 0)

  const pommel = new THREE.OctahedronGeometry(0.045, 0)
  pommel.translate(0, -0.3, 0)

  const parts = [
    part(blade, 1.0),
    part(tip, 1.4),
    part(guard, 0.55),
    part(grip, 0.08),
    part(pommel, 0.8),
  ].map((g) => (g.index ? g.toNonIndexed() : g)) // Octahedron is non-indexed, so make all of them match.

  const merged = mergeGeometries(parts, false)
  parts.forEach((p) => p.dispose())
  if (!merged) throw new Error('Failed to merge sword geometry')
  merged.computeBoundingSphere()
  return merged
}

/** Standard material whose emissive is tinted per instance and scaled per vertex by aGlow. */
function createSwordMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#0d0d10',
    metalness: 0.6,
    roughness: 0.3,
    emissive: '#ffffff',
    emissiveIntensity: EMISSIVE_BY_GESTURE.IDLE,
    toneMapped: false,
  })
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        [
          '#include <emissivemap_fragment>',
          '#ifdef USE_COLOR',
          '  totalEmissiveRadiance *= vColor.rgb;',
          '#endif',
          'totalEmissiveRadiance *= vGlow;',
        ].join('\n'),
      )
  }
  return mat
}

function pickPaletteColor(rand: number): string {
  let acc = 0
  for (let i = 0; i < PALETTE.length; i++) {
    acc += PALETTE_WEIGHTS[i]
    if (rand <= acc) return PALETTE[i]
  }
  return PALETTE[PALETTE.length - 1]
}

interface SwordSwarmProps {
  count?: number
}

export default function SwordSwarm({ count = 5000 }: SwordSwarmProps) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const geometry = useMemo(createSwordGeometry, [])
  const material = useMemo(createSwordMaterial, [])

  // Structure-of-arrays state: no per-sword objects, no per-frame allocations.
  const sim = useMemo(() => {
    const rand = new Float32Array(count * 4) // r1, r2, r3, phase
    const sphere = new Float32Array(count * 3) // fibonacci sphere directions
    const pos = new Float32Array(count * 3)
    const dir = new Float32Array(count * 3)
    const scale = new Float32Array(count)
    const grid = new Float32Array(count * 2) // ocean sheet coordinates, -0.5..0.5
    const golden = Math.PI * (3 - Math.sqrt(5))
    const cols = Math.ceil(Math.sqrt((count * OCEAN.width) / OCEAN.depth))
    const rows = Math.ceil(count / cols)

    for (let i = 0; i < count; i++) {
      rand[i * 4] = Math.random()
      rand[i * 4 + 1] = Math.random()
      rand[i * 4 + 2] = Math.random()
      rand[i * 4 + 3] = Math.random() * Math.PI * 2

      const y = 1 - (i / (count - 1)) * 2
      const rr = Math.sqrt(1 - y * y)
      const th = golden * i
      sphere[i * 3] = Math.cos(th) * rr
      sphere[i * 3 + 1] = y
      sphere[i * 3 + 2] = Math.sin(th) * rr

      // Start scattered far away so the swarm flies in on load.
      const u = Math.random() * 2 - 1
      const t = Math.random() * Math.PI * 2
      const s = Math.sqrt(1 - u * u)
      const r = 14 + Math.random() * 10
      pos[i * 3] = Math.cos(t) * s * r
      pos[i * 3 + 1] = u * r
      pos[i * 3 + 2] = Math.sin(t) * s * r - 10
      dir[i * 3 + 1] = 1

      scale[i] = 0.36 + Math.random() * 0.24

      // Even grid with a little jitter so the sheet doesn't look like a spreadsheet.
      grid[i * 2] = ((i % cols) + 0.5 + (Math.random() - 0.5) * 0.6) / cols - 0.5
      grid[i * 2 + 1] = (Math.floor(i / cols) + 0.5 + (Math.random() - 0.5) * 0.6) / rows - 0.5
    }
    return { rand, sphere, pos, dir, scale, grid, center: new THREE.Vector3(), time: 0, waveAmp: 1, waveDir: 0, ripplePhase: 0, rippleSwirl: 0 }
  }, [count])

  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    const color = new THREE.Color()
    const tint = new THREE.Color()
    for (let i = 0; i < count; i++) {
      color.set(pickPaletteColor(Math.random()))
      // Small hue/brightness jitter so the swarm doesn't look flat.
      tint.setHSL(Math.random(), 0.6, 0.6)
      color.lerp(tint, 0.08).multiplyScalar(0.85 + Math.random() * 0.3)
      mesh.setColorAt(i, color)
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [count])

  useLayoutEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((_, rawDt) => {
    const mesh = meshRef.current
    if (!mesh) return
    const dt = Math.min(rawDt, 1 / 20)
    sim.time += dt
    const t = sim.time

    const { targetPos, pointDir, isHandDetected, gestureState, flowPattern: pattern, waveHeight, waveDirection } =
      useHandStore.getState()
    const gesture: GestureState = isHandDetected ? gestureState : 'IDLE'

    // Swarm centre follows the hand; drifts home when the hand is lost.
    const c = sim.center
    const ck = 1 - Math.exp(-dt * 8)
    if (isHandDetected) {
      c.x += (targetPos[0] - c.x) * ck
      c.y += (targetPos[1] - c.y) * ck
      c.z += (targetPos[2] - c.z) * ck
    } else {
      c.multiplyScalar(Math.exp(-dt * 1.5))
    }

    // Glow responds to the gesture.
    const ek = 1 - Math.exp(-dt * 4)
    material.emissiveIntensity += (EMISSIVE_BY_GESTURE[gesture] - material.emissiveIntensity) * ek

    // Orthonormal basis around the pointing direction.
    const Dx = pointDir[0]
    const Dy = pointDir[1]
    const Dz = pointDir[2]
    let Ux = Dz
    let Uy = 0
    let Uz = -Dx // cross(D, worldUp) without allocation
    let ul = Math.hypot(Ux, Uy, Uz)
    if (ul < 1e-4) {
      Ux = 1
      Uy = 0
      Uz = 0
      ul = 1
    }
    Ux /= ul
    Uy /= ul
    Uz /= ul
    const Vx = Uy * Dz - Uz * Dy
    const Vy = Uz * Dx - Ux * Dz
    const Vz = Ux * Dy - Uy * Dx

    const { rand, sphere, pos, dir, scale, grid } = sim

    // Flow sheets are tilted toward the camera so the waves read from the front.
    const flowTilt = pattern === 'OCEAN' ? OCEAN.tilt : RIPPLE.tilt
    const cosFlow = Math.cos(flowTilt)
    const sinFlow = Math.sin(flowTilt)
    // Ocean stays anchored in the world; the hand raises a swell and nudges the height.
    const oceanY = c.y * 0.35 + OCEAN.offsetY
    const swellX = c.x
    const swellZ = c.z * 1.5
    // Wave amplitude eases toward the pinch / wheel value so height changes swell rather than snap.
    sim.waveAmp += (waveAmplitude(waveHeight) - sim.waveAmp) * (1 - Math.exp(-dt * 4))
    const amp = sim.waveAmp
    // Direction eases toward the hand-roll / arrow-key value so the sea turns rather than snaps.
    sim.waveDir += (waveDirection - sim.waveDir) * (1 - Math.exp(-dt * 3))
    const cosDir = Math.cos(sim.waveDir)
    const sinDir = Math.sin(sim.waveDir)
    // Ocean travel direction in the sheet: screen-up maps to -Z (away from the camera).
    const oceanDX = cosDir
    const oceanDZ = -sinDir
    // Ripple: cos part = outward (+) / inward (−) flow, sin part = whirlpool swirl.
    // Accumulated, so changing speed never makes the pattern jump.
    sim.ripplePhase += RIPPLE_SPEED * cosDir * dt
    sim.rippleSwirl += RIPPLE_SWIRL * sinDir * dt
    const m = mesh.instanceMatrix.array as Float32Array
    const dirK = 1 - Math.exp(-dt * 7)
    const idleTilt = 0.35
    const cosTilt = Math.cos(idleTilt)
    const sinTilt = Math.sin(idleTilt)
    // Faster settling for vortex and waves so the motion stays crisp.
    const speedBoost = gesture === 'GATHER' ? 1.5 : gesture === 'FLOW' ? 1.6 : 1
    const scaleMul =
      gesture === 'GATHER' ? 0.85 : gesture === 'POINT' ? 1.1 : gesture === 'FLOW' ? 0.8 : 1

    for (let i = 0; i < count; i++) {
      const i3 = i * 3
      const r1 = rand[i * 4]
      const r2 = rand[i * 4 + 1]
      const r3 = rand[i * 4 + 2]
      const ph = rand[i * 4 + 3]

      let tx: number
      let ty: number
      let tz: number
      let fx: number
      let fy: number
      let fz: number
      let crest = 0 // wave height, used to enlarge blades riding a crest

      if (gesture === 'FLOW' && pattern === 'OCEAN') {
        // Sheet in the local XZ plane; blades lie along the direction the main swell travels.
        const x = grid[i * 2] * OCEAN.width
        const z = grid[i * 2 + 1] * OCEAN.depth
        const base = oceanHeight(x, z, t, swellX, swellZ, oceanDX, oceanDZ)
        const h = base * amp
        const ex = WAVE_EPSILON * oceanDX
        const ez = WAVE_EPSILON * oceanDZ
        const slope = (oceanHeight(x + ex, z + ez, t, swellX, swellZ, oceanDX, oceanDZ) - base) * amp
        crest = h
        tx = x
        ty = oceanY + h * cosFlow - z * sinFlow
        tz = OCEAN.offsetZ + h * sinFlow + z * cosFlow
        fx = ex
        fy = slope * cosFlow - ez * sinFlow
        fz = slope * sinFlow + ez * cosFlow
      } else if (gesture === 'FLOW' && pattern === 'RIPPLE') {
        // Pond around the hand; blades follow the flow (out / in / swirl) and tilt with each crest.
        const r = RIPPLE.innerRadius + Math.sqrt(r1) * (RIPPLE.radius - RIPPLE.innerRadius)
        const a = ph + t * 0.05 + sim.rippleSwirl
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        const base = rippleHeight(r, sim.ripplePhase)
        const h = base * amp
        const slope = (rippleHeight(r + WAVE_EPSILON, sim.ripplePhase) - base) * amp
        crest = h
        const lz = sa * r
        tx = c.x + ca * r
        ty = c.y + RIPPLE.offsetY + h * cosFlow - lz * sinFlow
        tz = c.z + RIPPLE.offsetZ + h * sinFlow + lz * cosFlow
        // Local flow = radial step (with wave slope) × cos + tangential step × sin.
        const lx = (ca * cosDir - sa * sinDir) * WAVE_EPSILON
        const ly = slope * cosDir
        const dlz = (sa * cosDir + ca * sinDir) * WAVE_EPSILON
        fx = lx
        fy = ly * cosFlow - dlz * sinFlow
        fz = ly * sinFlow + dlz * cosFlow
      } else if (gesture === 'FLOW' && pattern === 'DRAGON') {
        // More swords toward the head; s = 0 head, s = 1 tail.
        const s = Math.pow(r1, 1.2)
        const tau = t - s * DRAGON.bodySpan
        dragonPath(tau, cosDir, sinDir, dragonA)
        dragonPath(tau + DRAGON_TANGENT_STEP, cosDir, sinDir, dragonB)
        // Forward tangent of the spine.
        let Tx = dragonB[0] - dragonA[0]
        let Ty = dragonB[1] - dragonA[1]
        let Tz = dragonB[2] - dragonA[2]
        const tl = Math.sqrt(Tx * Tx + Ty * Ty + Tz * Tz) || 1
        Tx /= tl
        Ty /= tl
        Tz /= tl
        // Body frame: U = T × worldUp (sideways), W = U × T (body "up").
        let Bx = -Tz
        let Bz = Tx
        const bl = Math.sqrt(Bx * Bx + Bz * Bz)
        if (bl < 1e-4) {
          Bx = 1
          Bz = 0
        } else {
          Bx /= bl
          Bz /= bl
        }
        const Wx = -Bz * Ty
        const Wy = Bz * Tx - Bx * Tz
        const Wz = Bx * Ty
        // Thick head tapering to a thin tail, plus a slither wave running down the body.
        const radius = DRAGON.thickness * (0.3 + 0.7 * Math.pow(1 - s, 0.7)) * (s < 0.06 ? 1.35 : 1)
        const slither = DRAGON.undulation * amp * Math.sin(s * 14 - t * 5) * (0.4 + s)
        const ca = Math.cos(ph) * radius
        const sa = Math.sin(ph) * radius
        tx = c.x + dragonA[0] + Bx * ca + Wx * (sa + slither)
        ty = c.y + dragonA[1] + Wy * (sa + slither)
        tz = c.z + dragonA[2] + Bz * ca + Wz * (sa + slither)
        // Blades fly forward with an outward flare, like a ridge of spines.
        const flare = 0.45 / (radius || 1)
        fx = Tx + (Bx * ca + Wx * sa) * flare
        fy = Ty + Wy * sa * flare
        fz = Tz + (Bz * ca + Wz * sa) * flare
      } else if (gesture === 'FLOW' && pattern === 'HELIX') {
        // Axis through the hand in the screen plane, turned by hand roll. N1 = toward camera, N2 = in-plane normal.
        const Ax = cosDir
        const Ay = sinDir
        const N2x = -Ay
        const N2y = Ax
        const R = 0.45 + 0.75 * amp
        const k = (Math.PI * 2) / HELIX.turnLength
        const isRung = r3 < HELIX.rungShare
        let u = (r1 - 0.5) * HELIX.length
        if (isRung) u = Math.round(u / HELIX.rungSpacing) * HELIX.rungSpacing
        // A gentle sway so the helix feels alive rather than rigid.
        const bend = 0.35 * Math.sin(u * 0.35 + t * 0.8)
        const axX = c.x + Ax * u + N2x * bend
        const axY = c.y + Ay * u + N2y * bend
        const axZ = c.z
        const a = u * k - t * HELIX.spin
        if (isRung) {
          // Bar across the axis from one strand to the other; blades point along the bar.
          const f = r2 * 2 - 1
          const ox = Math.cos(a) * N2x * R
          const oy = Math.cos(a) * N2y * R
          const oz = Math.sin(a) * R
          tx = axX + ox * f
          ty = axY + oy * f
          tz = axZ + oz * f
          fx = ox
          fy = oy
          fz = oz
        } else {
          const strand = r3 > (1 + HELIX.rungShare) / 2 ? Math.PI : 0
          const a2 = a + strand
          const Rj = R + (r2 - 0.5) * HELIX.strandThickness
          const ca = Math.cos(a2)
          const sa = Math.sin(a2)
          tx = axX + ca * N2x * Rj
          ty = axY + ca * N2y * Rj
          tz = axZ + sa * Rj
          // d/du of the strand: along the axis plus the twist around it.
          fx = Ax - sa * N2x * Rj * k
          fy = Ay - sa * N2y * Rj * k
          fz = ca * Rj * k
        }
      } else if (gesture === 'GATHER') {
        // Tight spinning vortex sphere; inner shells spin faster.
        const R = (0.7 + Math.pow(r1, 0.7) * 1.5) * (1 + 0.06 * Math.sin(t * 3 + ph))
        const w = (2.2 + r2 * 1.5) / (0.5 + R * 0.5)
        const a = t * w + ph
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        const sx = sphere[i3]
        const sy = sphere[i3 + 1]
        const sz = sphere[i3 + 2]
        tx = c.x + (sx * ca - sz * sa) * R
        ty = c.y + sy * R
        tz = c.z + (sx * sa + sz * ca) * R
        fx = -sx * sa - sz * ca
        fy = 0.25
        fz = sx * ca - sz * sa
      } else if (gesture === 'EXPAND') {
        // Sunburst halo: concentric counter-rotating rings in a shallow dish behind the hand.
        const r = 1.4 + Math.sqrt(r1) * 4.6
        const spin = r3 > 0.5 ? 1 : -1
        const a = ph + spin * t * (0.25 / (1 + r * 0.2))
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        tx = c.x + ca * r
        ty = c.y + sa * r
        tz = c.z - 2.2 - r * 0.25 + Math.sin(t * 1.6 + r * 1.2) * 0.18
        fx = ca
        fy = sa
        fz = 0.12
      } else if (gesture === 'POINT') {
        // Spiralling lance trailing behind the fingertip, every blade aimed along the point direction.
        const d = 0.6 + r1 * 8 + Math.sin(t * 3 + ph) * 0.12
        const spread = (0.12 + d * 0.16) * Math.sqrt(r2)
        const a = ph + t * 1.2
        const ca = Math.cos(a) * spread
        const sa = Math.sin(a) * spread
        tx = c.x - Dx * d + Ux * ca + Vx * sa
        ty = c.y - Dy * d + Uy * ca + Vy * sa
        tz = c.z - Dz * d + Uz * ca + Vz * sa
        fx = Dx
        fy = Dy
        fz = Dz
      } else {
        // Idle: a slow tilted galaxy disc.
        const r = 3 + r1 * 5.5
        const a = ph + t * (0.35 / (0.6 + r * 0.15))
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        const lx = ca * r
        const ly = (r2 - 0.5) * 1.6 + Math.sin(t * 0.8 + ph * 2) * 0.3
        const lz = sa * r * 0.55 - 1
        tx = c.x + lx
        ty = c.y + ly * cosTilt - lz * sinTilt
        tz = c.z + ly * sinTilt + lz * cosTilt
        const dx = -sa
        const dz = ca * 0.55
        fx = dx
        fy = -dz * sinTilt
        fz = dz * cosTilt
      }

      // Subtle floating wave shared by every formation.
      ty += Math.sin(t * 1.3 + ph + r1 * 4) * 0.05

      // Staggered, frame-rate independent position lerp.
      const pk = 1 - Math.exp(-dt * (2.5 + r3 * 3.5) * speedBoost)
      const ox = pos[i3]
      const oy = pos[i3 + 1]
      const oz = pos[i3 + 2]
      const px = ox + (tx - ox) * pk
      const py = oy + (ty - oy) * pk
      const pz = oz + (tz - oz) * pk
      pos[i3] = px
      pos[i3 + 1] = py
      pos[i3 + 2] = pz

      // Blades fly tip-first while travelling fast, then settle into their formation heading.
      const vx = px - ox
      const vy = py - oy
      const vz = pz - oz
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz) / dt
      const fl = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1
      fx /= fl
      fy /= fl
      fz /= fl
      if (speed > 2) {
        const blend = Math.min((speed - 2) / 10, 0.85)
        const inv = 1 / (speed * dt)
        fx += (vx * inv - fx) * blend
        fy += (vy * inv - fy) * blend
        fz += (vz * inv - fz) * blend
      }
      let dx = dir[i3] + (fx - dir[i3]) * dirK
      let dy = dir[i3 + 1] + (fy - dir[i3 + 1]) * dirK
      let dz = dir[i3 + 2] + (fz - dir[i3 + 2]) * dirK
      const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1
      dx /= dl
      dy /= dl
      dz /= dl
      dir[i3] = dx
      dir[i3 + 1] = dy
      dir[i3 + 2] = dz

      // Quaternion rotating +Y onto (dx, dy, dz).
      let qx: number
      let qz: number
      let qw = 1 + dy
      if (qw < 1e-5) {
        qx = 1
        qz = 0
        qw = 0
      } else {
        qx = dz
        qz = -dx
        const ql = Math.sqrt(qx * qx + qz * qz + qw * qw)
        qx /= ql
        qz /= ql
        qw /= ql
      }

      // Inline Matrix4.compose(position, quaternion(qx, 0, qz, qw), uniform scale).
      const s = scale[i] * scaleMul * (1 + Math.max(-0.4, Math.min(crest * 0.2, 0.4)))
      const x2 = qx + qx
      const z2 = qz + qz
      const xx = qx * x2
      const xz = qx * z2
      const zz = qz * z2
      const wx = qw * x2
      const wz = qw * z2
      const o = i * 16
      m[o] = (1 - zz) * s
      m[o + 1] = wz * s
      m[o + 2] = xz * s
      m[o + 3] = 0
      m[o + 4] = -wz * s
      m[o + 5] = (1 - (xx + zz)) * s
      m[o + 6] = wx * s
      m[o + 7] = 0
      m[o + 8] = xz * s
      m[o + 9] = -wx * s
      m[o + 10] = (1 - xx) * s
      m[o + 11] = 0
      m[o + 12] = px
      m[o + 13] = py
      m[o + 14] = pz
      m[o + 15] = 1
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return <instancedMesh ref={meshRef} args={[geometry, material, count]} frustumCulled={false} />
}
