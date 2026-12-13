import * as THREE from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { FINGERS, NAIL_SIZES } from '../data/fingers'
import type { FingerId, NailSet, PlacedCharm } from '../types'
import { charmGeometry, merge } from './charms'
import { loadNail, nailScale, scannedNail } from './loadNail'
import { resolveCharmMatrices } from './stacking'
import { saveFile, type SaveResult } from '../platform'

const GAP = 6 // mm between nails on the plate

/** Build one geometry containing all 10 nails (with charms) laid out in a 5×2 grid, Y-up. */
export async function buildPlate(
  designs: Record<FingerId, PlacedCharm[]>,
  sizes: Record<FingerId, number>,
  scans: NailSet["scans"] = {},
): Promise<THREE.BufferGeometry> {
  const base = await loadNail()
  const measured = Object.values(scans)
  const cellW = Math.max(...NAIL_SIZES.map((s) => s.width), ...measured.map((s) => s.width)) + GAP
  const cellL = Math.max(...NAIL_SIZES.map((s) => s.length), ...measured.map((s) => s.length + (s.tip?.extension ?? 0))) + GAP

  const parts: THREE.BufferGeometry[] = []
  FINGERS.forEach((finger, i) => {
    const col = i % 5
    const row = Math.floor(i / 5)
    const scan = scans[finger.id]
    const nail = scan ? scannedNail(scan) : base
    const scale = nailScale(nail, sizes[finger.id])
    const offset = new THREE.Matrix4().makeTranslation(
      (col - 2) * cellW,
      0,
      (row - 0.5) * cellL,
    )

    const nailGeom = nail.geometry.clone()
    nailGeom.applyMatrix4(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z))
    nailGeom.applyMatrix4(offset)
    parts.push(nailGeom)

    // Same stacking as on screen: charms in each other's way rest on top, never overlap.
    const charms = designs[finger.id] ?? []
    const matrices = resolveCharmMatrices(charms, scale)
    for (const [i, charm] of charms.entries()) {
      const g = charmGeometry(charm.type).clone()
      g.applyMatrix4(matrices[i])
      g.applyMatrix4(offset)
      parts.push(g)
    }
  })
  return merge(parts)
}

/** "Chrome hearts" -> "chrome-hearts.stl". */
export function stlFileName(setName: string) {
  const slug = setName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `${slug || 'cured-nails'}.stl`
}

/** Export the plate as a binary STL (Z-up, mm) and hand it to the user (download / share sheet). */
export async function exportStl(
  designs: Record<FingerId, PlacedCharm[]>,
  sizes: Record<FingerId, number>,
  filename = 'cured-nails.stl',
  scans?: NailSet['scans'],
): Promise<SaveResult> {
  const geometry = await buildPlate(designs, sizes, scans)
  geometry.rotateX(Math.PI / 2) // three.js Y-up -> slicer Z-up
  const mesh = new THREE.Mesh(geometry)
  const data = new STLExporter().parse(mesh, { binary: true }) as DataView
  const blob = new Blob([data.buffer as ArrayBuffer], { type: 'model/stl' })
  return saveFile(blob, filename)
}
