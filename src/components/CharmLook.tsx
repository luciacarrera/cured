import { Environment, Lightformer } from '@react-three/drei'
import { charmDef } from '../three/charms'
import { resinMaterial } from '../three/resinMaterial'
import type { CharmType, ResinColor } from '../types'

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

/**
 * The display material of a charm, in the resin it prints in; `selected` adds
 * the blue highlight. Materials are cached and shared, so they're never
 * disposed when a charm unmounts.
 */
export function CharmMaterial({
  type,
  color,
  selected = false,
}: {
  type: CharmType
  color: ResinColor
  selected?: boolean
}) {
  const material = resinMaterial(color, { kind: 'charm', flatShading: charmDef(type).flatShading, selected })
  return <primitive object={material} attach="material" dispose={null} />
}
