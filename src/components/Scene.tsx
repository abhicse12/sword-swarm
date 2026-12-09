import { useRef } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { Sparkles } from '@react-three/drei'
import { Bloom, EffectComposer, ToneMapping, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import * as THREE from 'three'
import SwordSwarm from './SwordSwarm'
import MagicCircle from './MagicCircle'
import { CAMERA_FOV, CAMERA_Z, useHandStore } from '../store/useHandStore'

/** A coloured light that rides with the hand so nearby blades catch highlights. */
function HandLight() {
  const lightRef = useRef<THREE.PointLight>(null)
  useFrame((_, dt) => {
    const light = lightRef.current
    if (!light) return
    const { targetPos, isHandDetected } = useHandStore.getState()
    const k = 1 - Math.exp(-Math.min(dt, 0.05) * 8)
    light.position.x += (targetPos[0] - light.position.x) * k
    light.position.y += (targetPos[1] - light.position.y) * k
    light.position.z += (targetPos[2] + 1.5 - light.position.z) * k
    light.intensity += ((isHandDetected ? 40 : 10) - light.intensity) * k
  })
  return <pointLight ref={lightRef} color="#7dffcf" intensity={10} distance={14} decay={2} />
}

export default function Scene() {
  return (
    <Canvas
      camera={{ position: [0, 0, CAMERA_Z], fov: CAMERA_FOV, near: 0.1, far: 100 }}
      dpr={[1, 1.5]}
      gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
    >
      <color attach="background" args={['#050508']} />
      <fog attach="fog" args={['#050508', 14, 30]} />

      <ambientLight intensity={0.15} />
      <directionalLight position={[4, 6, 8]} intensity={0.6} color="#bfe9ff" />
      <HandLight />

      <MagicCircle />
      <SwordSwarm count={5000} />

      <Sparkles count={400} scale={[26, 15, 12]} size={2} speed={0.25} opacity={0.5} color="#9fe8ff" />
      <Sparkles count={150} scale={[18, 10, 8]} size={3} speed={0.15} opacity={0.35} color="#ffd98a" />

      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={1} intensity={1.5} />
        <Vignette offset={0.25} darkness={0.75} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </Canvas>
  )
}
