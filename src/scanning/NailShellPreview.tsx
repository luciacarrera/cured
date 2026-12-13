import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { Canvas } from '@react-three/fiber'
import { Html, Line, OrbitControls } from '@react-three/drei'
import { Mesh } from 'three'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { formatPhotoMeasurement, type MeasurementUnit } from './measurementUnits'
import { buildNailShell } from './nailShell'
import type { CalibratedOutline, CalibratedProfile, MeasuredNail } from './nailShell'

export default function NailShellPreview({ outline, front, side, estimatedProfile, unit, onUseScan }: {
  outline: CalibratedOutline | null
  front: CalibratedProfile | null
  side: CalibratedProfile | null
  estimatedProfile: boolean
  unit: MeasurementUnit
  onUseScan: (scan: MeasuredNail) => void
}) {
  const labelPortal = useRef<HTMLDivElement>(null)
  const result = useMemo(() => {
    if (!outline || (!front && !side)) return null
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
  const mesh = result?.mesh
  useEffect(() => () => mesh?.dispose(), [mesh])

  function stlBytes() {
    if (!mesh) return
    const data = new STLExporter().parse(new Mesh(mesh), { binary: true })
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer
  }

  function download() {
    const bytes = stlBytes()
    if (!bytes) return
    const url = URL.createObjectURL(new Blob([bytes], { type: 'model/stl' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'cured-personalized-nail-mm.stl'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function customize() {
    if (!mesh || !outline) return
    const length = outline.measurement.lengthPixels * outline.mmPerPixel
    const width = outline.measurement.maxWidthPixels * outline.mmPerPixel
    onUseScan({
      length,
      width,
      frontRise: front ? front.riseMM * width / front.chordMM : 0,
      sideRise: side?.riseMM ?? 0,
    })
  }

  const dimensions = useMemo(() => {
    if (!mesh || !outline || !mesh.boundingBox) return null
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
  }, [mesh, outline])
  const length = outline ? outline.measurement.lengthPixels * outline.mmPerPixel : 0
  const width = outline ? outline.measurement.maxWidthPixels * outline.mmPerPixel : 0
  const frame = Math.max(length, width)
  const dimensionUnit = unit === 'px' ? 'mm' : unit
  const lengthLabel = outline && formatPhotoMeasurement(outline.measurement.lengthPixels, dimensionUnit, outline.mmPerPixel)
  const widthLabel = outline && formatPhotoMeasurement(outline.measurement.maxWidthPixels, dimensionUnit, outline.mmPerPixel)
  return (
    <section className="mt-4 rounded-3xl border border-chrome bg-white/70 p-4">
      <h3 className="font-display text-xl font-bold">Personalized nail</h3>
      {mesh ? (
        <>
          <p className="my-2 text-sm">Rounded-tip shell · 0.8 mm thickness along the height axis</p>
          {(outline?.method === 'ai' || estimatedProfile) && <p className="mb-2 text-xs">Uses estimated dimensions. Check fit before printing.</p>}
          {!front && <p className="mb-2 text-xs">Across-nail curvature is flat until you add a front profile.</p>}
          {!side && <p className="mb-2 text-xs">Along-nail curvature is flat until you add a side profile.</p>}
          <div className="relative h-64 rounded-2xl bg-baby-50">
            <div ref={labelPortal} className="pointer-events-none absolute inset-0 z-10" />
            <Canvas camera={{ position: [frame * 0.67, frame * 1.55, frame * 0.52], far: Math.max(100, length * 20) }}
              fallback={<p>3D preview requires WebGL. STL download is available below.</p>}>
              <ambientLight intensity={1.8} />
              <directionalLight position={[3, 8, 4]} intensity={2} />
              <mesh geometry={mesh}>
                <meshStandardMaterial color="#fbe1da" roughness={0.45} />
              </mesh>
              {dimensions && (
                <>
                  <DimensionLine portal={labelPortal}
                    start={[dimensions.min.x - frame * 0.12, dimensions.max.y + 0.2, dimensions.min.z]}
                    end={[dimensions.min.x - frame * 0.12, dimensions.max.y + 0.2, dimensions.max.z]}
                    tick={[frame * 0.025, 0, 0]}
                    label={`Length ${lengthLabel} ${dimensionUnit}`} labelInset color="#942a52" />
                  <DimensionLine portal={labelPortal}
                    start={[dimensions.min.x, dimensions.max.y + 0.2, dimensions.widestZ]}
                    end={[dimensions.max.x, dimensions.max.y + 0.2, dimensions.widestZ]}
                    tick={[0, 0, frame * 0.025]}
                    label={`Width ${widthLabel} ${dimensionUnit}`} color="#0b5974" />
                </>
              )}
              <OrbitControls target={[0, 0, -length / 2]} />
            </Canvas>
          </div>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button className="y2k-gloss rounded-full border border-chrome px-4 py-2 text-sm"
              onClick={download}>Download STL (mm)</button>
            <button className="y2k-gloss rounded-full border border-chrome px-4 py-2 text-sm"
              onClick={customize}>Choose finger</button>
          </div>
        </>
      ) : (
        <p className="mt-2 text-sm">
          {result?.error ?? 'Get a top-view scale and mark at least one profile curve to preview.'}
        </p>
      )}
    </section>
  )
}

type Coordinate = [number, number, number]

function DimensionLine({ start, end, tick, label, color, portal, labelInset = false }: {
  start: Coordinate
  end: Coordinate
  tick: Coordinate
  label: string
  color: string
  labelInset?: boolean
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
      <Html portal={portal.current ? { current: portal.current } : undefined} position={midpoint} center style={{ pointerEvents: 'none' }}>
        <span className="block -translate-y-4 whitespace-nowrap rounded-full bg-white/90 px-2 py-0.5 text-xs font-semibold shadow-sm"
          style={{ color, marginLeft: labelInset ? 44 : undefined }}>{label}</span>
      </Html>
    </group>
  )
}
