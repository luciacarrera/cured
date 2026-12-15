import * as THREE from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useEffect, useState } from 'react'
import { buildMeasuredShell, type MeasuredNail } from '../scanning/nailShell'
import type { PlacedCharm } from '../types'
import { NAIL_SIZES } from '../data/fingers'

export const NAIL_URL = `${import.meta.env.BASE_URL}models/nail.stl`

export interface NailBase {
  geometry: THREE.BufferGeometry
  /** Base nail width (x), length (z) and height (y) in mm. */
  width: number
  length: number
  height: number
  measured?: boolean
}

let cache: Promise<NailBase> | null = null

/**
 * Loads the base nail STL once (Y up, mm, as scripts/convert-3dm.mjs writes it) and
 * turns it 180° about Y so the free edge points toward -Z and the cuticle toward +Z,
 * where the finger is.
 * The geometry is centered in X/Z and rests on y = 0.
 */
export function loadNail(): Promise<NailBase> {
  cache ??= fetch(NAIL_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`Could not load ${NAIL_URL} (${r.status})`)
      return r.arrayBuffer()
    })
    .then((buf) => {
      let g = new STLLoader().parse(buf)
      g.deleteAttribute('normal')
      g = mergeVertices(g, 1e-4)
      g.rotateY(Math.PI)
      g.computeBoundingBox()
      const bb = g.boundingBox!
      const c = new THREE.Vector3()
      bb.getCenter(c)
      g.translate(-c.x, -bb.min.y, -c.z)
      g.computeVertexNormals()
      g.computeBoundingBox()
      const size = new THREE.Vector3()
      g.boundingBox!.getSize(size)
      return { geometry: g, width: size.x, length: size.z, height: size.y }
    })
  return cache
}

export function useNail(): { nail: NailBase | null; error: string | null } {
  const [nail, setNail] = useState<NailBase | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    loadNail()
      .then((n) => alive && setNail(n))
      .catch((e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [])
  return { nail, error }
}

/** Non-uniform scale that turns the base nail into the given gel-x size. */
export function nailScale(nail: NailBase, size: number): THREE.Vector3 {
  if (nail.measured) return new THREE.Vector3(1, 1, 1)
  const s = NAIL_SIZES[size] ?? NAIL_SIZES[NAIL_SIZES.length - 1]
  const sx = s.width / nail.width
  const sz = s.length / nail.length
  return new THREE.Vector3(sx, sx, sz)
}

const scannedNails = new WeakMap<MeasuredNail, NailBase>()

export function scannedNail(scan: MeasuredNail): NailBase {
  const cached = scannedNails.get(scan)
  if (cached) return cached
  const geometry = buildMeasuredShell(scan)
  const bounds = geometry.boundingBox!
  const center = bounds.getCenter(new THREE.Vector3())
  const size = bounds.getSize(new THREE.Vector3())
  geometry.translate(-center.x, -bounds.min.y, -center.z)
  geometry.computeBoundingBox()
  const nail = { geometry, width: size.x, height: size.y, length: size.z, measured: true }
  scannedNails.set(scan, nail)
  return nail
}

/**
 * Copy decorations from one nail of its own shape to another: each charm keeps its place
 * relative to the nail's width and length, then drops onto the new surface.
 */
export function moveCharmsToNail(charms: PlacedCharm[], from: MeasuredNail, to: MeasuredNail): PlacedCharm[] {
  if (!charms.length) return charms
  const fromLength = from.length + (from.tip?.extension ?? 0)
  const toLength = to.length + (to.tip?.extension ?? 0)
  const across = to.width / from.width
  const along = toLength / fromLength
  const scaled = charms.map((charm): PlacedCharm => {
    const [x, y, z] = charm.position
    return { ...charm, position: [x * across, y, fromLength / 2 - (fromLength / 2 - z) * along] }
  })
  return reprojectScannedCharms(scaled, from, to)
}

/** Keep decorations on the surface when the free edge moves or narrows. */
export function reprojectScannedCharms(
  charms: PlacedCharm[], previous: MeasuredNail, next: MeasuredNail,
): PlacedCharm[] {
  if (!charms.length) return charms
  const oldLength = previous.length + (previous.tip?.extension ?? 0)
  const nail = scannedNail(next)
  const mesh = new THREE.Mesh(nail.geometry)
  const ray = new THREE.Raycaster()
  return charms.map((charm) => {
    const [x, , z] = charm.position
    const along = oldLength / 2 - z
    const newZ = nail.length / 2 - Math.min(nail.length - 0.1, Math.max(0.1, along))
    const origin = new THREE.Vector3(x, nail.height + 1, newZ)
    const down = new THREE.Vector3(0, -1, 0)
    // Move inward if the old position falls outside a narrower tip.
    for (const fraction of [1, 0.85, 0.65, 0.4, 0]) {
      origin.x = x * fraction
      ray.set(origin, down)
      const hit = ray.intersectObject(mesh)[0]
      if (hit?.face) return { ...charm, position: hit.point.toArray(), normal: hit.face.normal.toArray() }
    }
    return charm
  })
}
