import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { useHandStore, type GestureState } from '../store/useHandStore'

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;

  #define PI 3.14159265359
  #define TAU 6.28318530718

  float ring(float r, float radius, float w) {
    return smoothstep(w, 0.0, abs(r - radius));
  }

  // Outline of a regular n-gon with the given apothem, rotated by rot.
  float polygon(vec2 p, float n, float apothem, float rot, float w) {
    float a = atan(p.y, p.x) + rot;
    float seg = TAU / n;
    float d = cos(mod(a, seg) - seg * 0.5) * length(p) - apothem;
    return smoothstep(w, 0.0, abs(d));
  }

  float hash(float n) {
    return fract(sin(n) * 43758.5453123);
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float a = atan(p.y, p.x);
    float t = uTime;
    float w = 0.006;

    float m = 0.0;
    m += ring(r, 0.965, w * 1.6);
    m += ring(r, 0.905, w);
    m += ring(r, 0.715, w);
    m += ring(r, 0.645, w * 0.8);
    m += ring(r, 0.30, w);

    // Tick marks between the two outer rings, drifting slowly.
    float ticks = step(0.82, fract((a - t * 0.05) / TAU * 120.0));
    m += ticks * step(0.91, r) * step(r, 0.96) * 0.6;

    // Rotating band of procedural rune glyphs.
    float u = fract((a + t * 0.15) / TAU);
    float cells = 64.0;
    float cell = floor(u * cells);
    float local = fract(u * cells);
    float band = step(0.73, r) * step(r, 0.885);
    float sub = floor((r - 0.73) / 0.155 * 4.0);
    float glyph = step(0.45, hash(cell * 7.13 + sub * 3.71));
    glyph *= step(0.15, local) * step(local, 0.85);
    m += glyph * band * 0.7;

    // Hexagram + counter-rotating square inside the inner ring, hexagon at the core.
    float inner = step(r, 0.65);
    m += polygon(p, 3.0, 0.3225, t * 0.3, w) * inner;
    m += polygon(p, 3.0, 0.3225, t * 0.3 + PI / 3.0, w) * inner;
    m += polygon(p, 4.0, 0.456, -t * 0.2, w) * inner * 0.7;
    m += polygon(p, 6.0, 0.26, t * 0.5, w) * step(r, 0.3);

    // Soft aura around the outer ring and the centre.
    float glow = exp(-pow((r - 0.93) * 12.0, 2.0)) * 0.25 + exp(-r * 3.0) * 0.08;

    float mixer = clamp(smoothstep(0.2, 0.95, r) + 0.15 * sin(a * 3.0 + t), 0.0, 1.0);
    vec3 col = mix(uColorB, uColorA, mixer);
    float pulse = 0.85 + 0.15 * sin(t * 2.0);
    float edge = smoothstep(1.0, 0.97, r);

    gl_FragColor = vec4(col * (m + glow) * uIntensity * pulse * edge, 1.0);
  }
`

const SCALE_BY_GESTURE: Record<GestureState, number> = {
  IDLE: 1.0,
  GATHER: 0.65,
  EXPAND: 1.35,
  POINT: 0.85,
  FLOW: 1.15,
}

const INTENSITY_BY_GESTURE: Record<GestureState, number> = {
  IDLE: 1.6,
  GATHER: 2.4,
  EXPAND: 3.0,
  POINT: 2.0,
  FLOW: 1.2, // dimmed so the wave sheet stays the focus
}

export default function MagicCircle() {
  const groupRef = useRef<THREE.Group>(null)
  const ringARef = useRef<THREE.Mesh>(null)
  const ringBRef = useRef<THREE.Mesh>(null)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uIntensity: { value: INTENSITY_BY_GESTURE.IDLE },
      uColorA: { value: new THREE.Color('#ffc94a') },
      uColorB: { value: new THREE.Color('#3de8ff') },
    }),
    [],
  )

  useFrame((_, rawDt) => {
    const group = groupRef.current
    if (!group) return
    const dt = Math.min(rawDt, 1 / 20)
    const { targetPos, isHandDetected, gestureState } = useHandStore.getState()
    const gesture: GestureState = isHandDetected ? gestureState : 'IDLE'

    uniforms.uTime.value += dt
    const k = 1 - Math.exp(-dt * 3)
    uniforms.uIntensity.value += (INTENSITY_BY_GESTURE[gesture] - uniforms.uIntensity.value) * k

    // Sits behind the swarm and loosely follows the hand for parallax.
    const tx = isHandDetected ? targetPos[0] * 0.6 : 0
    const ty = isHandDetected ? targetPos[1] * 0.6 : 0
    const tz = (isHandDetected ? targetPos[2] * 0.3 : 0) - 5
    group.position.x += (tx - group.position.x) * k
    group.position.y += (ty - group.position.y) * k
    group.position.z += (tz - group.position.z) * k

    const s = group.scale.x + (SCALE_BY_GESTURE[gesture] - group.scale.x) * k
    group.scale.setScalar(s)
    group.rotation.z -= dt * 0.08

    const t = uniforms.uTime.value
    if (ringARef.current) {
      ringARef.current.rotation.x = Math.sin(t * 0.4) * 0.6
      ringARef.current.rotation.y = t * 0.5
    }
    if (ringBRef.current) {
      ringBRef.current.rotation.x = t * 0.35
      ringBRef.current.rotation.y = Math.cos(t * 0.3) * 0.7
    }
  })

  return (
    <group ref={groupRef}>
      <mesh>
        <planeGeometry args={[15, 15]} />
        <shaderMaterial
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          uniforms={uniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <mesh ref={ringARef}>
        <torusGeometry args={[7.6, 0.025, 8, 256]} />
        <meshBasicMaterial
          color={[1.6, 1.2, 0.4]}
          transparent
          opacity={0.8}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh ref={ringBRef}>
        <torusGeometry args={[6.9, 0.018, 8, 256]} />
        <meshBasicMaterial
          color={[0.3, 1.5, 1.8]}
          transparent
          opacity={0.7}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
