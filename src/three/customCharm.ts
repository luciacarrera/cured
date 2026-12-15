import * as THREE from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'

/**
 * Turning an uploaded STL into a charm: the same layout as the built-in charms in charms.ts
 * (mm, sitting on y = 0, growing +Y, centred in X/Z) and few enough triangles for stacking
 * and dragging to stay quick.
 */

/** Files bigger than this are refused before reading (bytes). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024
/** Most triangles an uploaded charm keeps. */
const TRIANGLE_BUDGET = 5000
/** A file whose footprint is already in this range (mm), and no taller than KEEP_MAX, keeps its size. */
const KEEP_MIN = 1
const KEEP_MAX = 10
/** Anything else is resized so its largest side is this long (mm), like the built-ins. */
const FIT_SIZE = 3.2

export interface ReducedCharm {
  /** Non-indexed triangles in charm space. */
  positions: Float32Array
  /** Footprint width (x), height (y) and depth (z), mm. */
  size: THREE.Vector3
  /** The file's largest side before resizing (mm), when it had to be resized. */
  resizedFrom: number | null
}

export class CharmFileError extends Error {}

/** Read an STL (binary or ASCII) and reduce it to charm format. Throws CharmFileError. */
export function reduceStl(data: ArrayBuffer): ReducedCharm {
  let geometry: THREE.BufferGeometry
  try {
    geometry = new STLLoader().parse(data)
  } catch {
    throw new CharmFileError("That file isn't a readable STL.")
  }
  const source = geometry.getAttribute('position')
  const count = source ? source.count - (source.count % 3) : 0
  if (count < 3) throw new CharmFileError('That file has no shape in it.')
  let positions: Float32Array = new Float32Array((source.array as Float32Array).subarray(0, count * 3))
  if (!positions.every(Number.isFinite)) throw new CharmFileError("That file isn't a readable STL.")
  geometry.dispose()

  // STL files are Z-up (Rhino, slicers); charms are Y-up. The inverse of the export turn.
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1]
    positions[i + 1] = positions[i + 2]
    positions[i + 2] = -y
  }

  const size = sizeOf(positions)
  const footprint = Math.max(size.x, size.z)
  const largest = Math.max(footprint, size.y)
  if (!(footprint > 0) || !(size.y > 0)) throw new CharmFileError("That shape is flat, so it can't be printed.")
  const keep = footprint >= KEEP_MIN && footprint <= KEEP_MAX && size.y <= KEEP_MAX
  if (!keep) for (let i = 0; i < positions.length; i++) positions[i] *= FIT_SIZE / largest

  // Simplifying moves vertices a little, so the charm is centred and stood on y = 0 after it.
  if (positions.length / 9 > TRIANGLE_BUDGET) positions = simplify(positions, TRIANGLE_BUDGET)
  positions = settle(positions)
  return { positions, size: sizeOf(positions), resizedFrom: keep ? null : largest }
}

/** Centre a charm in X/Z and stand it on y = 0, in place. */
function settle(positions: Float32Array): Float32Array {
  const box = bounds(positions)
  const cx = (box.min.x + box.max.x) / 2
  const cz = (box.min.z + box.max.z) / 2
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] -= cx
    positions[i + 1] -= box.min.y
    positions[i + 2] -= cz
  }
  return positions
}

/**
 * Tip a charm forward by `quarterTurns` × 90° about X (2 turns it over), then centre it and
 * stand it back on y = 0. For files that arrive upside down or lying on their side.
 */
export function turnCharm(positions: Float32Array, quarterTurns: 1 | 2): Float32Array {
  const out = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1]
    const z = positions[i + 2]
    out[i] = positions[i]
    out[i + 1] = quarterTurns === 2 ? -y : -z
    out[i + 2] = quarterTurns === 2 ? -z : y
  }
  return settle(out)
}

export function sizeOf(positions: Float32Array) {
  const box = bounds(positions)
  return box.max.sub(box.min)
}

function bounds(positions: Float32Array) {
  const box = new THREE.Box3()
  box.setFromArray(positions)
  return box
}

/**
 * Cut a mesh down to at most `budget` triangles by vertex clustering: snap every vertex to a
 * grid cell, merge the vertices in each cell to their average, and drop triangles that
 * collapse. Fast enough for files of a million triangles, and fine at charm scale, where
 * the grid stays far finer than a printer can show.
 */
function simplify(positions: Float32Array, budget: number): Float32Array {
  const box = bounds(positions)
  const extent = box.getSize(new THREE.Vector3())
  const longest = Math.max(extent.x, extent.y, extent.z)
  let cells = 256
  let result = cluster(positions, box.min, longest / cells)
  // A surface's triangle count grows with the square of the grid, so aim straight at the budget.
  while (result.length / 9 > budget && cells > 8) {
    cells = Math.max(8, Math.min(cells - 1, Math.floor(cells * Math.sqrt(budget / (result.length / 9)) * 0.95)))
    result = cluster(positions, box.min, longest / cells)
  }
  return result
}

function cluster(positions: Float32Array, min: THREE.Vector3, cell: number): Float32Array {
  const ids = new Map<number, number>()
  const sums: number[] = []
  const counts: number[] = []
  const vertexCount = positions.length / 3
  const clusterOf = new Uint32Array(vertexCount)
  const span = 1 << 11 // up to 2048 cells per axis; 2048³ stays an exact integer key
  for (let v = 0; v < vertexCount; v++) {
    const x = positions[v * 3]
    const y = positions[v * 3 + 1]
    const z = positions[v * 3 + 2]
    const key =
      Math.min(span - 1, Math.floor((x - min.x) / cell)) +
      Math.min(span - 1, Math.floor((y - min.y) / cell)) * span +
      Math.min(span - 1, Math.floor((z - min.z) / cell)) * span * span
    let id = ids.get(key)
    if (id === undefined) {
      id = counts.length
      ids.set(key, id)
      sums.push(0, 0, 0)
      counts.push(0)
    }
    sums[id * 3] += x
    sums[id * 3 + 1] += y
    sums[id * 3 + 2] += z
    counts[id]++
    clusterOf[v] = id
  }
  const seen = new Set<string>()
  const out: number[] = []
  for (let t = 0; t < vertexCount; t += 3) {
    const a = clusterOf[t]
    const b = clusterOf[t + 1]
    const c = clusterOf[t + 2]
    if (a === b || b === c || a === c) continue
    const key = [a, b, c].sort((p, q) => p - q).join(',')
    if (seen.has(key)) continue
    seen.add(key)
    for (const id of [a, b, c]) out.push(sums[id * 3] / counts[id], sums[id * 3 + 1] / counts[id], sums[id * 3 + 2] / counts[id])
  }
  return new Float32Array(out)
}

/**
 * The palette picture: the charm seen from the top, as an image data URL. Upward faces
 * are drawn lowest first, each shaded by how it faces a light up and to the left.
 */
export function charmThumbnail(positions: Float32Array, color: string, px = 96): string {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = px
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const box = bounds(positions)
  const pad = px * 0.08
  const scale = (px - pad * 2) / Math.max(box.max.x - box.min.x, box.max.z - box.min.z)
  const ox = px / 2 - ((box.min.x + box.max.x) / 2) * scale
  const oz = px / 2 - ((box.min.z + box.max.z) / 2) * scale
  const base = new THREE.Color(color)
  const light = new THREE.Vector3(-0.4, 1, -0.5).normalize()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const n = new THREE.Vector3()
  const faces: { y: number; pts: number[]; shade: string }[] = []
  for (let i = 0; i < positions.length; i += 9) {
    a.fromArray(positions, i)
    b.fromArray(positions, i + 3)
    c.fromArray(positions, i + 6)
    n.subVectors(c, b).cross(a.clone().sub(b)).normalize()
    if (!(n.y > 0)) continue
    const lit = 0.55 + 0.45 * Math.max(0, n.dot(light))
    const shade = base.clone().multiplyScalar(lit).getStyle()
    faces.push({
      y: Math.max(a.y, b.y, c.y),
      pts: [a.x, a.z, b.x, b.z, c.x, c.z].map((v, k) => v * scale + (k % 2 ? oz : ox)),
      shade,
    })
  }
  faces.sort((p, q) => p.y - q.y)
  ctx.lineJoin = 'round'
  ctx.lineWidth = 0.6
  for (const f of faces) {
    ctx.beginPath()
    ctx.moveTo(f.pts[0], f.pts[1])
    ctx.lineTo(f.pts[2], f.pts[3])
    ctx.lineTo(f.pts[4], f.pts[5])
    ctx.closePath()
    ctx.fillStyle = ctx.strokeStyle = f.shade
    ctx.fill()
    ctx.stroke()
  }
  return canvas.toDataURL('image/png')
}
