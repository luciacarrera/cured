import * as THREE from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { zipSync } from 'fflate'
import { FINGERS, NAIL_SIZES } from '../data/fingers'
import { setColors, toResin } from '../data/resinColors'
import type { NailSet, ResinColor } from '../types'
import { charmGeometry, merge } from './charms'
import { loadNail, nailScale } from './loadNail'
import { charmMatrix } from './placement'
import { saveFile, type SaveResult } from '../platform'

const GAP = 6 // mm between nails on the plate

type PrintableSet = Pick<NailSet, 'name' | 'color' | 'designs' | 'sizes'>

/**
 * Lay all 10 nails (with charms) out in a 5×2 grid, Y-up, and group the pieces
 * by resin. Every piece keeps its plate position, so the groups line up when
 * exported as separate files.
 */
export async function buildPlateParts(set: PrintableSet): Promise<Map<ResinColor, THREE.BufferGeometry[]>> {
  const nail = await loadNail()
  const cellW = Math.max(...NAIL_SIZES.map((s) => s.width)) + GAP
  const cellL = Math.max(...NAIL_SIZES.map((s) => s.length)) + GAP

  const parts = new Map<ResinColor, THREE.BufferGeometry[]>(setColors(set).map((c) => [c, []]))
  FINGERS.forEach((finger, i) => {
    const col = i % 5
    const row = Math.floor(i / 5)
    const scale = nailScale(nail, set.sizes[finger.id])
    const offset = new THREE.Matrix4().makeTranslation(
      (col - 2) * cellW,
      0,
      (row - 0.5) * cellL,
    )

    const nailGeom = nail.geometry.clone()
    nailGeom.applyMatrix4(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z))
    nailGeom.applyMatrix4(offset)
    parts.get(toResin(set.color))!.push(nailGeom)

    for (const charm of set.designs[finger.id] ?? []) {
      const g = charmGeometry(charm.type).clone()
      g.applyMatrix4(charmMatrix(charm, scale))
      g.applyMatrix4(offset)
      parts.get(toResin(charm.color))!.push(g)
    }
  })
  return parts
}

/** Binary STL (Z-up, mm) of a Y-up geometry. */
function toStlBytes(geometry: THREE.BufferGeometry): Uint8Array {
  geometry.rotateX(Math.PI / 2) // three.js Y-up -> slicer Z-up
  const data = new STLExporter().parse(new THREE.Mesh(geometry), { binary: true }) as DataView
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
}

/** "Chrome hearts" -> "chrome-hearts". */
function slug(setName: string) {
  return setName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cured-nails'
}

export type ExportMode =
  /** Everything merged into one STL. */
  | 'single'
  /** A zip with one STL per resin colour, all sharing the same plate coordinates. */
  | 'by-color'

/** Export a set and hand it to the user (download / share sheet). */
export async function exportStl(set: PrintableSet, mode: ExportMode = 'single'): Promise<SaveResult> {
  const parts = await buildPlateParts(set)
  const name = slug(set.name)

  if (mode === 'single') {
    const bytes = toStlBytes(merge([...parts.values()].flat()))
    return saveFile(new Blob([bytes as BlobPart], { type: 'model/stl' }), `${name}.stl`)
  }

  const files: Record<string, Uint8Array> = {}
  for (const [color, geoms] of parts) {
    if (geoms.length) files[`${name}-${color}.stl`] = toStlBytes(merge(geoms))
  }
  // STL is already dense binary, so storing beats spending time compressing.
  const zip = zipSync(files, { level: 0 })
  return saveFile(new Blob([zip as BlobPart], { type: 'application/zip' }), `${name}.zip`)
}
