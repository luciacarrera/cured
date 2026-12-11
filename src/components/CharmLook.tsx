import { Environment, Lightformer } from '@react-three/drei'
import * as THREE from 'three'
import { charmDef } from '../three/charms'
import type { CharmType } from '../types'

/** Lights and studio reflections shared by the nail view and the dragged charm. */
export function StudioLighting() {
  return (
    <>
      <ambientLight intensity={0.5} />
      <directionalLight position={[20, 40, -10]} intensity={1.6} />
      <directionalLight position={[-25, 20, 30]} intensity={0.6} color="#dff1ff" />
      {/* Studio reflections built locally (no HDR download needed). */}
      <Environment resolution={64} environmentIntensity={0.7}>
        <Lightformer form="rect" intensity={3} position={[0, 10, 0]} rotation-x={Math.PI / 2} scale={[20, 20, 1]} />
        <Lightformer form="rect" intensity={1.5} color="#bfe3ff" position={[-10, 2, 0]} rotation-y={Math.PI / 2} scale={[20, 6, 1]} />
        <Lightformer form="rect" intensity={1.5} position={[10, 2, -5]} rotation-y={-Math.PI / 2} scale={[20, 6, 1]} />
      </Environment>
    </>
  )
}

/** The display material of a charm; `selected` adds the blue highlight. */
export function CharmMaterial({ type, selected = false }: { type: CharmType; selected?: boolean }) {
  const def = charmDef(type)
  return (
    <meshPhysicalMaterial
      color={def.color}
      metalness={def.metalness}
      roughness={def.roughness}
      flatShading={def.flatShading}
      clearcoat={0.6}
      emissive={selected ? '#5fb8ec' : '#000000'}
      emissiveIntensity={selected ? 0.35 : 0}
      side={THREE.DoubleSide}
    />
  )
}
