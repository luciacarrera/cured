import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { Canvas } from '@react-three/fiber'
import { Html, Line, OrbitControls } from '@react-three/drei'
import { formatMillimeters } from './measurementUnits'
import { buildNailShell } from './nailShell'
import type { CalibratedOutline, CalibratedProfile } from './nailShell'
import { ARCH_COLOR, LENGTH_COLOR, NumbersCard, StatusChip, WIDTH_COLOR, type NumberRow, type ScanUnit } from './scanUi'

/** The Review step: the scanned nail in 3D with its key numbers. */
export default function NailShellPreview({ outline, front, side, estimated, unit, setUnit, onBuilt }: {
  outline: CalibratedOutline
  front: CalibratedProfile | null
  side: CalibratedProfile | null
  estimated: boolean
  unit: ScanUnit
  setUnit: (unit: ScanUnit) => void
  /** Whether a printable shell came out of these measurements. */
  onBuilt: (built: boolean) => void
}) {
  const labelPortal = useRef<HTMLDivElement>(null)
  const result = useMemo(() => {
    const flat = (chordMM: number) => ({ chordMM, riseMM: 0, samplesMM: [0, 0] })
    try {
      return { mesh: buildNailShell(
        outline,
        front ?? flat(outline.measurement.maxWidthPixels * outline.mmPerPixel),
        side ?? flat(outline.measurement.lengthPixels * outline.mmPerPixel),
      ) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }, [outline, front, side])
  const mesh = result.mesh
  useEffect(() => () => mesh?.dispose(), [mesh])
  useEffect(() => onBuilt(Boolean(mesh)), [mesh, onBuilt])

  const dimensions = useMemo(() => {
    if (!mesh || !mesh.boundingBox) return null
    const { min, max } = mesh.boundingBox
    const positions = mesh.getAttribute('position')
    let widestZ = 0
    for (let i = 0; i < positions.count; i++) {
      if (positions.getX(i) === max.x) {
        widestZ = positions.getZ(i)
        break
      }
    }
    return { min, max, widestZ }
  }, [mesh])

  const length = outline.measurement.lengthPixels * outline.mmPerPixel
  const width = outline.measurement.maxWidthPixels * outline.mmPerPixel
  const frame = Math.max(length, width)
  const show = (mm: number) => `${formatMillimeters(mm, unit)} ${unit}`
  const rows: NumberRow[] = [
    { label: 'Length', value: show(length), color: LENGTH_COLOR },
    { label: 'Width', value: show(width), color: WIDTH_COLOR },
    ...(front ? [{ label: 'Arch across', value: show(front.riseMM), color: ARCH_COLOR }] : []),
    ...(side ? [{ label: 'Arch along', value: show(side.riseMM), color: '#573486' }] : []),
  ]

  return (
    <div className="absolute inset-0 bg-gradient-to-b from-white to-baby-50">
      {mesh ? (
        <>
          <div ref={labelPortal} className="pointer-events-none absolute inset-0 z-10" />
          <Canvas camera={{ position: [frame * 0.67, frame * 1.55, frame * 0.52], far: Math.max(100, length * 20) }}
            fallback={<p className="p-6 text-center text-navy-500">The 3D preview needs WebGL.</p>}>
            <ambientLight intensity={1.8} />
            <directionalLight position={[3, 8, 4]} intensity={2} />
            <mesh geometry={mesh}>
              <meshStandardMaterial color="#fbe1da" roughness={0.45} />
            </mesh>
            {dimensions && (
              <>
                <DimensionLine portal={labelPortal}
                  start={[dimensions.max.x + frame * 0.12, dimensions.max.y + 0.2, dimensions.min.z]}
                  end={[dimensions.max.x + frame * 0.12, dimensions.max.y + 0.2, dimensions.max.z]}
                  tick={[frame * 0.025, 0, 0]}
                  label={`Length ${show(length)}`} color={LENGTH_COLOR} />
                <DimensionLine portal={labelPortal}
                  start={[dimensions.min.x, dimensions.max.y + 0.2, dimensions.widestZ]}
                  end={[dimensions.max.x, dimensions.max.y + 0.2, dimensions.widestZ]}
                  tick={[0, 0, frame * 0.025]}
                  label={`Width ${show(width)}`} color={WIDTH_COLOR} />
              </>
            )}
            <OrbitControls target={[0, 0, -length / 2]} />
          </Canvas>
          <NumbersCard rows={rows} unit={unit} onUnit={setUnit} />
          <StatusChip>{estimated || outline.method === 'ai' ? 'Estimated size · check fit' : 'Drag to turn'}</StatusChip>
        </>
      ) : (
        <StatusChip tone="error">{result.error ?? 'Could not build the nail'}</StatusChip>
      )}
    </div>
  )
}

type Coordinate = [number, number, number]

function DimensionLine({ start, end, tick, label, color, portal }: {
  start: Coordinate
  end: Coordinate
  tick: Coordinate
  label: string
  color: string
  portal: RefObject<HTMLDivElement | null>
}) {
  const midpoint = start.map((value, axis) => (value + end[axis]) / 2) as Coordinate
  return (
    <group>
      <Line points={[start, end]} color={color} lineWidth={2} />
      {[start, end].map((point, index) => (
        <Line key={index} color={color} lineWidth={2} points={[
          point.map((value, axis) => value - tick[axis]) as Coordinate,
          point.map((value, axis) => value + tick[axis]) as Coordinate,
        ]} />
      ))}
      {/* Centred on the line itself, like a dimension on a drawing. */}
      <Html portal={portal.current ? { current: portal.current } : undefined} position={midpoint} center style={{ pointerEvents: 'none' }}>
        <span className="block whitespace-nowrap rounded-full bg-white/95 px-2.5 py-0.5 text-sm font-semibold shadow-sm"
          style={{ color }}>{label}</span>
      </Html>
    </group>
  )
}
