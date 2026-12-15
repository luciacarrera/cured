import { Canvas } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { newCustomCharmType, useCustomCharms } from '../store/customCharms'
import { useDesign } from '../store/designStore'
import { CHARM_PINK } from '../three/charms'
import { CharmFileError, MAX_FILE_BYTES, charmThumbnail, reduceStl, turnCharm, sizeOf, type ReducedCharm } from '../three/customCharm'
import { resinMaterial } from '../three/resinMaterial'
import { ConfirmDialog } from './ConfirmDialog'
import { StudioLighting } from './CharmLook'
import { FlipVertical2, Plus, RotateCw } from 'lucide-react'

/** On-screen size of the preview (px). */
const PREVIEW = 176
const NAME_MAX = 24

type Step =
  | { kind: 'reading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; charm: ReducedCharm; positions: Float32Array }

interface Props {
  /**
   * The STL the user picked. Mount the dialog only while there is one, so each file starts
   * from scratch and closing it takes the 3D preview away with it.
   */
  file: File
  onClose: () => void
}

const nameFrom = (file: File) => file.name.replace(/\.stl$/i, '').trim().slice(0, NAME_MAX) || 'My charm'

/** Shows an uploaded STL as it will be as a charm, to name it and add it to the palette. */
export function UploadCharmDialog({ file, onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'reading' })
  const [name, setName] = useState(() => nameFrom(file))
  const add = useCustomCharms((s) => s.add)
  /** Set while the charm is being saved, so Enter plus a click can't add it twice. */
  const saving = useRef(false)

  useEffect(() => {
    let alive = true
    if (file.size > MAX_FILE_BYTES) {
      setStep({ kind: 'error', message: 'That file is too big. Charms can be up to 50 MB.' })
      return
    }
    file
      .arrayBuffer()
      // Let "Reading…" paint before the work, which can take a moment on big files.
      .then((data) => new Promise<ArrayBuffer>((resolve) => setTimeout(() => resolve(data), 30)))
      .then((data) => {
        if (!alive) return
        const charm = reduceStl(data)
        setStep({ kind: 'ready', charm, positions: charm.positions })
      })
      .catch((e) => {
        if (!alive) return
        setStep({ kind: 'error', message: e instanceof CharmFileError ? e.message : "That file couldn't be read." })
      })
    return () => {
      alive = false
    }
  }, [file])

  const use = async () => {
    if (step.kind !== 'ready' || saving.current) return
    saving.current = true
    try {
      await add({
        type: newCustomCharmType(),
        name: name.trim() || 'My charm',
        positions: step.positions,
        thumbnail: charmThumbnail(step.positions, CHARM_PINK),
        createdAt: Date.now(),
      })
      onClose()
    } catch {
      setStep({ kind: 'error', message: "There's no room left on this device to keep the charm." })
    } finally {
      saving.current = false
    }
  }

  if (step.kind === 'error') {
    return (
      <ConfirmDialog
        open
        title="Can't use that file"
        message={step.message}
        tone="default"
        hideCancel
        confirmLabel="OK"
        onConfirm={onClose}
        onCancel={onClose}
      />
    )
  }

  const size = step.kind === 'ready' ? sizeOf(step.positions) : null
  return (
    <ConfirmDialog
      open
      title="New charm"
      tone="default"
      closeOnBackdrop={false}
      confirmLabel="Add charm"
      confirmIcon={Plus}
      onConfirm={use}
      onCancel={onClose}
    >
      {step.kind === 'reading' ? (
        <p role="status" className="mt-4 text-sm text-navy-500">
          Reading…
        </p>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-3">
          <CharmPreview positions={step.positions} />
          <p className="text-sm tabular-nums text-navy-500">
            {size!.x.toFixed(1)} × {size!.z.toFixed(1)} mm, {size!.y.toFixed(1)} mm tall
            {step.charm.resizedFrom !== null && (
              <>
                <br />
                Resized to fit a nail (it was {Math.round(step.charm.resizedFrom)} mm across)
              </>
            )}
          </p>
          <div className="flex flex-wrap justify-center gap-1">
            <button
              type="button"
              onClick={() => setStep({ ...step, positions: turnCharm(step.positions, 2) })}
              className="flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-navy-600 transition hover:bg-baby-100"
            >
              <FlipVertical2 aria-hidden className="h-5 w-5" />
              Turn over
            </button>
            <button
              type="button"
              onClick={() => setStep({ ...step, positions: turnCharm(step.positions, 1) })}
              className="flex min-h-11 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-navy-600 transition hover:bg-baby-100"
            >
              <RotateCw aria-hidden className="h-5 w-5" />
              Quarter turn
            </button>
          </div>
          <label className="grid w-full gap-1 text-left text-sm font-semibold text-navy-600">
            Name
            <input
              value={name}
              maxLength={NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') use()
              }}
              className="rounded-xl border border-chrome bg-white px-3 py-2 font-normal"
            />
          </label>
        </div>
      )}
    </ConfirmDialog>
  )
}

/** The charm in the set's resin, seen from above and a little in front like the dragged charm. */
function CharmPreview({ positions }: { positions: Float32Array }) {
  const color = useDesign((s) => s.color)
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    return toCreasedNormals(g, Math.PI / 6)
  }, [positions])
  useEffect(() => () => geometry.dispose(), [geometry])
  const size = sizeOf(positions)
  const span = Math.max(size.x, size.y, size.z)
  return (
    <div className="rounded-2xl bg-gradient-to-b from-white to-baby-50" style={{ width: PREVIEW, height: PREVIEW }}>
      <Canvas
        orthographic
        camera={{ position: [0, 40, 22], zoom: PREVIEW / (span * 1.5), near: 1, far: 200 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: true }}
      >
        <StudioLighting />
        <mesh geometry={geometry} position={[0, -size.y / 2, 0]} dispose={null}>
          <primitive object={resinMaterial(color, { kind: 'charm' })} attach="material" dispose={null} />
        </mesh>
      </Canvas>
    </div>
  )
}
