import { Canvas } from '@react-three/fiber'
import { createPortal } from 'react-dom'
import { useDesign } from '../store/designStore'
import { charmGeometry } from '../three/charms'
import type { CharmType } from '../types'
import { CharmMaterial, StudioLighting } from './CharmLook'

/** On-screen size of the floating charm (px). */
const SIZE = 72

interface Props {
  type: CharmType
  x: number
  y: number
  /** Hidden (but kept alive, so its WebGL view isn't rebuilt) while the charm is over the nail. */
  hidden: boolean
}

/**
 * The 3D charm that follows the pointer while it's dragged from the palette and isn't over
 * the nail. Portalled: the glass panel's backdrop-filter would otherwise offset `fixed`.
 */
export function CharmGhost({ type, x, y, hidden }: Props) {
  // A new charm starts in the set's resin.
  const color = useDesign((s) => s.color)
  const geometry = charmGeometry(type)
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  // Built-ins fit a 4.6 mm view; bigger uploaded charms widen it so they stay whole.
  const view = Math.max(4.6, geometry.boundingSphere!.radius * 2.2)
  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_6px_12px_rgb(27_42_74/0.35)]"
      style={{ left: x, top: y, width: SIZE, height: SIZE, visibility: hidden ? 'hidden' : 'visible' }}
    >
      <Canvas
        orthographic
        // Seen from above and slightly in front, so it reads as a solid charm.
        camera={{ position: [0, 40, 22], zoom: SIZE / view, near: 1, far: 200 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true }}
        style={{ pointerEvents: 'none' }}
      >
        <StudioLighting />
        <mesh geometry={geometry} position={[0, -0.6, 0]}>
          <CharmMaterial type={type} color={color} />
        </mesh>
      </Canvas>
    </div>,
    document.body,
  )
}
