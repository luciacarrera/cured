import * as THREE from 'three'
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js'
import type { PlacedCharm } from '../types'
import { charmShapePoints } from './charms'
import type { NailBase } from './loadNail'
import { charmMatrix, type SurfaceHit } from './placement'
import { DEFAULT_RESIN } from '../data/resinColors'

/** What the wall needs to know about a charm besides where it is. */
export type CharmShape = Pick<PlacedCharm, 'type' | 'spin' | 'scale'>

/**
 * Skin around the nail, for display only (never clickable, never exported): one smooth
 * shape made of a wall along the cuticle and side rims that flows into a pad of skin
 * (the nail bed) under the nail, ending in a rounded fingertip. Nothing can be placed
 * under the nail where the bed and fingertip are. Charms may rest against the wall but never cross it.
 */

/** Fraction of the nail's length, from the cuticle, that the side walls run along. */
const OVER_FINGER = 0.4
/** Fraction of the nail's length, from the cuticle, that the fingertip reaches under it. */
const FINGERTIP = 0.55

export interface Cuticle {
  skin: THREE.BufferGeometry
  /**
   * Check a charm about to sit at `hit` (base-nail local space). On top of the nail it
   * may rest against the wall but not cross it: returns 'ok' if it fits, or where to put
   * it instead so it just touches the wall (`surfaceAt` finds the nail's top surface at a
   * world x/z). Under the nail, where the nail bed is, it is 'blocked'.
   */
  constrain: (
    shape: CharmShape,
    hit: SurfaceHit,
    surfaceAt: (x: number, z: number) => SurfaceHit | null,
  ) => 'ok' | 'blocked' | SurfaceHit
}

// --- sampling the nail ------------------------------------------------------

/**
 * Points where the nail's triangle edges cross the plane `axis = value`. The mesh is
 * sparse (long thin triangles), so slicing gives a far truer rim than nearest vertices.
 */
function section(geometry: THREE.BufferGeometry, axis: 0 | 1 | 2, value: number): THREE.Vector3[] {
  const pos = geometry.getAttribute('position')
  const index = geometry.getIndex()
  const vert = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(i) : i)
  const count = index ? index.count : pos.count
  const out: THREE.Vector3[] = []
  for (let i = 0; i < count; i += 3) {
    const tri = [vert(i), vert(i + 1), vert(i + 2)]
    for (let e = 0; e < 3; e++) {
      const A = tri[e]
      const B = tri[(e + 1) % 3]
      const da = A.getComponent(axis) - value
      const db = B.getComponent(axis) - value
      if (da * db > 0 || da === db) continue
      out.push(A.clone().lerp(B, da / (da - db)))
    }
  }
  return out
}

const maxBy = (pts: THREE.Vector3[], f: (p: THREE.Vector3) => number) =>
  pts.reduce((m, p) => Math.max(m, f(p)), -Infinity)

/** Chaikin corner cutting: rounds the corners of an open polyline, keeping its ends. */
function chaikin(pts: THREE.Vector3[], rounds: number): THREE.Vector3[] {
  let p = pts
  for (let r = 0; r < rounds; r++) {
    const next = [p[0]]
    for (let i = 0; i < p.length - 1; i++) {
      next.push(p[i].clone().lerp(p[i + 1], 0.25), p[i].clone().lerp(p[i + 1], 0.75))
    }
    next.push(p[p.length - 1])
    p = next
  }
  return p
}

/**
 * The nail's rim around the cuticle end, in base-nail space: up the left side, round the
 * cuticle arch, back down the right side. Each point is on the top edge of the rim.
 */
function rimOutline(nail: NailBase): THREE.Vector3[] {
  const g = nail.geometry
  const { length: L, width: W } = nail
  const zMax = g.boundingBox!.max.z
  const sideStart = zMax - L * OVER_FINGER
  const arcStart = zMax - L * 0.08 // where the rounded cuticle end takes over
  const tol = 0.3

  const left: THREE.Vector3[] = []
  const right: THREE.Vector3[] = []
  const slices = 14
  for (let k = 0; k <= slices; k++) {
    const z = sideStart + (k / slices) * (arcStart - sideStart - L * 0.04)
    const s = section(g, 2, z)
    if (!s.length) continue
    const xMin = -maxBy(s, (p) => -p.x)
    const xMax = maxBy(s, (p) => p.x)
    left.push(new THREE.Vector3(xMin, maxBy(s.filter((p) => p.x < xMin + tol), (p) => p.y), z))
    right.push(new THREE.Vector3(xMax, maxBy(s.filter((p) => p.x > xMax - tol), (p) => p.y), z))
  }

  const arc: THREE.Vector3[] = []
  const cols = 16
  for (let k = 0; k <= cols; k++) {
    const x = (k / cols - 0.5) * W * 0.98
    const s = section(g, 0, x)
    if (!s.length) continue
    const z = maxBy(s, (p) => p.z)
    if (z < arcStart) continue
    arc.push(new THREE.Vector3(x, maxBy(s.filter((p) => p.z > z - tol), (p) => p.y), z))
  }
  return chaikin([...left, ...arc, ...right.reverse()], 3)
}

/**
 * Height of the nail's underside on a grid over the finger, in base-nail space, found by
 * casting rays up from below. rows run along z (front -> cuticle), cols across x.
 */
interface Underside {
  z: number[]
  halfWidth: number[]
  /** y[row][col], col spanning -halfWidth..halfWidth. */
  y: number[][]
}
/** Thickness (mm) of the nail bed; the fold reaches down this far to meet it. */
const BED_DEPTH = 1.1
const BED_ROWS = 28
const BED_COLS = 17

function underside(nail: NailBase): Underside {
  const g = nail.geometry
  const zMax = g.boundingBox!.max.z
  const zFront = zMax - nail.length * (FINGERTIP + 0.03)
  const zBack = zMax - nail.length * 0.01
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  const ray = new THREE.Raycaster()
  const up = new THREE.Vector3(0, 1, 0)
  const out: Underside = { z: [], halfWidth: [], y: [] }
  for (let r = 0; r < BED_ROWS; r++) {
    const z = zFront + (r / (BED_ROWS - 1)) * (zBack - zFront)
    const s = section(g, 2, z)
    const half = s.length ? (maxBy(s, (p) => p.x) + maxBy(s, (p) => -p.x)) / 2 : 0
    const hw = Math.max(0, half - 0.1) // reach the rim, where the fold comes down to meet it
    const row: number[] = []
    for (let c = 0; c < BED_COLS; c++) {
      const x = (c / (BED_COLS - 1) - 0.5) * 2 * hw
      ray.set(new THREE.Vector3(x, -20, z), up)
      const hit = ray.intersectObject(mesh, false)[0]
      row.push(hit ? hit.point.y : NaN)
    }
    // Fill misses near the rim from the nearest column that hit.
    const filled = row.map((v, c) => {
      if (!isNaN(v)) return v
      for (let d = 1; d < BED_COLS; d++) {
        if (!isNaN(row[c - d])) return row[c - d]
        if (!isNaN(row[c + d])) return row[c + d]
      }
      return 0
    })
    row.splice(0, row.length, ...filled)
    out.z.push(z)
    out.halfWidth.push(hw)
    out.y.push(row)
  }
  ;(mesh.material as THREE.Material).dispose()
  return out
}


const samples = new WeakMap<NailBase, { rim: THREE.Vector3[]; under: Underside }>()
function sample(nail: NailBase) {
  let s = samples.get(nail)
  if (!s) samples.set(nail, (s = { rim: rimOutline(nail), under: underside(nail) }))
  return s
}

// --- the skin as a distance field ---------------------------------------------

/** Grid spacing (mm) of the distance field; finer is smoother but slower. */
const VOXEL = 0.16
const MAX_RES = 112
/** How far (mm) the wall and the bed melt into each other. */
const BLEND = 0.6
/** Gap (mm) between the bed and the nail's underside. */
const BED_GAP = 0.04
/** Radius (mm) the nail bed's edges are rounded to. */
const BED_ROUND = 0.35

/** Polynomial smooth minimum: a union of two distance fields with a soft fillet. */
function smin(a: number, b: number, k: number) {
  const h = THREE.MathUtils.clamp(0.5 + (0.5 * (b - a)) / k, 0, 1)
  return b + (a - b) * h - k * h * (1 - h)
}

interface Nearest {
  d: number
  qx: number
  qy: number
  qz: number
  /** Segment index and position along it (0..1). */
  i: number
  t: number
}

/** Nearest point on an open polyline, measured in the XZ plane (y is carried along). */
function nearestXZ(line: THREE.Vector3[], x: number, z: number): Nearest {
  const best: Nearest = { d: Infinity, qx: 0, qy: 0, qz: 0, i: 0, t: 0 }
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]
    const b = line[i + 1]
    const ex = b.x - a.x
    const ez = b.z - a.z
    const t = THREE.MathUtils.clamp(((x - a.x) * ex + (z - a.z) * ez) / Math.max(ex * ex + ez * ez, 1e-12), 0, 1)
    const qx = a.x + ex * t
    const qz = a.z + ez * t
    const d = Math.hypot(x - qx, z - qz)
    if (d < best.d) Object.assign(best, { d, qx, qz, qy: a.y + (b.y - a.y) * t, i, t })
  }
  return best
}

/** Signed distance in XZ to a closed polygon: negative inside. */
function polygonSd(poly: THREE.Vector3[], x: number, z: number) {
  const closed = [...poly, poly[0]]
  const d = nearestXZ(closed, x, z).d
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside
  }
  return inside ? -d : d
}

/** Height (world, scaled) of the nail's underside at world x/z, from the sampled grid. */
function undersideAt(u: Underside, scale: THREE.Vector3, x: number, z: number) {
  const bz = z / scale.z
  const bx = x / scale.x
  const rows = u.z.length
  const f = THREE.MathUtils.clamp(((bz - u.z[0]) / (u.z[rows - 1] - u.z[0])) * (rows - 1), 0, rows - 1)
  const r0 = Math.min(rows - 2, Math.floor(f))
  const rowY = (r: number) => {
    const s = u.halfWidth[r] > 0 ? THREE.MathUtils.clamp(bx / u.halfWidth[r], -1, 1) : 0
    const c = ((s + 1) / 2) * (BED_COLS - 1)
    const c0 = Math.min(BED_COLS - 2, Math.floor(c))
    return u.y[r][c0] + (u.y[r][c0 + 1] - u.y[r][c0]) * (c - c0)
  }
  return (rowY(r0) + (rowY(r0 + 1) - rowY(r0)) * (f - r0)) * scale.y
}

/**
 * Mesh the skin: a wall swept along `path` (a stadium in cross-section: a round top of
 * radius `r`, dropping `drop` below the rim) smoothly united with a rounded pad that
 * fills `bedOutline` under the nail.
 */
function buildSkin(
  path: THREE.Vector3[],
  bedOutline: THREE.Vector3[],
  u: Underside,
  scale: THREE.Vector3,
  r: number,
  drop: number,
): THREE.BufferGeometry {
  const margin = BLEND + 0.4
  const min = new THREE.Vector3(Infinity, Infinity, Infinity)
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity)
  for (const p of path) {
    min.min(new THREE.Vector3(p.x - r, p.y - drop - r, p.z - r))
    max.max(new THREE.Vector3(p.x + r, p.y + r, p.z + r))
  }
  for (const p of bedOutline) {
    min.x = Math.min(min.x, p.x)
    min.z = Math.min(min.z, p.z)
    max.x = Math.max(max.x, p.x)
  }
  min.y = Math.min(min.y, path.reduce((m, p) => Math.min(m, p.y), Infinity) - r - drop - BED_DEPTH)
  min.subScalar(margin)
  max.addScalar(margin)
  const centre = min.clone().add(max).multiplyScalar(0.5)
  const half = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) / 2
  const res = Math.min(MAX_RES, Math.ceil((2 * half) / VOXEL) + 4)
  const step = (2 * half) / res
  const coord = (i: number, c: number) => c + (i - res / 2) * step

  // Everything that depends only on x/z, worked out once per column.
  const cols = res * res
  const wallD = new Float32Array(cols)
  const wallY = new Float32Array(cols)
  const bedSd = new Float32Array(cols)
  const bedTop = new Float32Array(cols)
  for (let iz = 0; iz < res; iz++) {
    const z = coord(iz, centre.z)
    for (let ix = 0; ix < res; ix++) {
      const x = coord(ix, centre.x)
      const k = iz * res + ix
      const n = nearestXZ(path, x, z)
      wallD[k] = n.d
      wallY[k] = n.qy
      bedSd[k] = polygonSd(bedOutline, x, z)
      bedTop[k] = undersideAt(u, scale, x, z) - BED_GAP
    }
  }

  const mc = new MarchingCubes(res, new THREE.MeshBasicMaterial(), false, false, 200000)
  mc.isolation = 0
  for (let iz = 0; iz < res; iz++) {
    for (let iy = 0; iy < res; iy++) {
      const y = coord(iy, centre.y)
      for (let ix = 0; ix < res; ix++) {
        const k = iz * res + ix
        // Wall: distance to a vertical segment from the fold's top down `drop` mm.
        const dy = y - wallY[k]
        const dv = dy > 0 ? dy : dy < -drop ? -(dy + drop) : 0
        const wall = Math.hypot(wallD[k], dv) - r
        // Bed: its outline extruded between the nail's underside and BED_DEPTH below.
        const wx = bedSd[k] + BED_ROUND
        const wy = Math.max(y - bedTop[k], bedTop[k] - BED_DEPTH - y) + BED_ROUND
        const bed = Math.min(Math.max(wx, wy), 0) + Math.hypot(Math.max(wx, 0), Math.max(wy, 0)) - BED_ROUND
        mc.field[ix + iy * res + iz * res * res] = -smin(wall, bed, BLEND)
      }
    }
  }
  mc.update()

  const count = mc.count
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const n = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    positions[i * 3] = centre.x + mc.positionArray[i * 3] * half
    positions[i * 3 + 1] = centre.y + mc.positionArray[i * 3 + 1] * half
    positions[i * 3 + 2] = centre.z + mc.positionArray[i * 3 + 2] * half
    n.fromArray(mc.normalArray, i * 3).normalize()
    n.toArray(normals, i * 3)
  }
  mc.geometry.dispose()
  ;(mc.material as THREE.Material).dispose()

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  return g
}

// --- putting it together --------------------------------------------------------

const built = new WeakMap<NailBase, Map<string, Cuticle | null>>()

/** The skin for a nail at a given size. Cached per size; callers must not dispose it. */
export function buildCuticle(nail: NailBase, scale: THREE.Vector3): Cuticle | null {
  let bySize = built.get(nail)
  if (!bySize) built.set(nail, (bySize = new Map()))
  const key = scale.toArray().map((v) => v.toFixed(4)).join(',')
  if (!bySize.has(key)) bySize.set(key, makeCuticle(nail, scale))
  return bySize.get(key)!
}

function makeCuticle(nail: NailBase, scale: THREE.Vector3): Cuticle | null {
  const { rim, under } = sample(nail)
  if (rim.length < 4) return null
  const W = nail.width * scale.x
  const r = Math.min(0.6, W * 0.045)

  const outline = rim.map((p) => p.clone().multiply(scale))
  // The wall's top sits on the rim, nudged up and slightly outward so the skin laps over
  // the edge. The outline runs left side -> arch -> right side, so outward is the tangent
  // turned right and inward is the tangent turned left.
  const outward = (i: number) => {
    const t = outline[Math.min(i + 1, outline.length - 1)].clone().sub(outline[Math.max(i - 1, 0)])
    return new THREE.Vector3(-t.z, 0, t.x).normalize()
  }
  const path = outline.map((q, i) =>
    q.clone().addScaledVector(outward(i), r * 0.2).add(new THREE.Vector3(0, r * 0.4, 0)),
  )
  // The nail bed fills the walls' U and carries on under the nail as a rounded fingertip:
  // half an ellipse from the front end of one side wall to the other.
  const left = outline[0]
  const right = outline[outline.length - 1]
  const tipZ = (nail.geometry.boundingBox!.max.z - nail.length * FINGERTIP) * scale.z
  const halfW = (right.x - left.x) / 2
  const midX = (right.x + left.x) / 2
  const frontZ = (left.z + right.z) / 2
  const tip: THREE.Vector3[] = []
  for (let k = 1; k < 24; k++) {
    const a = (k / 24) * Math.PI // right end -> fingertip -> left end
    tip.push(new THREE.Vector3(midX + halfW * Math.cos(a), 0, frontZ - (frontZ - tipZ) * Math.sin(a)))
  }
  const bedOutline = [...outline, ...tip]
  const skin = buildSkin(path, bedOutline, under, scale, r, BED_DEPTH + r * 0.4)

  const constrain: Cuticle['constrain'] = (shape, hit, surfaceAt) => {
    const shapePts = charmShapePoints(shape.type)
    const charm: PlacedCharm = { id: '', ...shape, position: [...hit.position], normal: hit.normal, color: DEFAULT_RESIN }
    // Charm points in world space at the charm's current position.
    const corners = () => {
      const m = charmMatrix(charm, scale)
      return shapePts.map((v) => v.clone().applyMatrix4(m))
    }

    // Underneath: the nail bed and fingertip are there, so no part of the charm may overlap.
    if (hit.normal[1] < 0) {
      return corners().some((p) => polygonSd(bedOutline, p.x, p.z) < 0) ? 'blocked' : 'ok'
    }

    // On top: how far the charm reaches into the wall at `at`, and which way is out.
    const probe = (at: SurfaceHit) => {
      charm.position = [...at.position]
      charm.normal = at.normal
      let worst = 1e-4
      let dir: [number, number] | null = null
      for (const p of corners()) {
        const n = nearestXZ(path, p.x, p.z)
        const a = path[n.i]
        const b = path[n.i + 1]
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1
        const inX = (b.z - a.z) / len // the wall's inward side: tangent turned left
        const inZ = -(b.x - a.x) / len
        const atEnd = (n.i === 0 && n.t === 0) || (n.i === path.length - 2 && n.t === 1)
        // How far this point is from the wall's centre line, on the nail's side.
        let signed: number
        let d: [number, number]
        if (atEnd && n.d > 1e-6) {
          // Past the open end of a side wall: keep clear of its rounded tip.
          signed = n.d
          d = [(p.x - n.qx) / n.d, (p.z - n.qz) / n.d]
        } else {
          signed = (p.x - n.qx) * inX + (p.z - n.qz) * inZ
          d = [inX, inZ]
        }
        // The wall is a vertical face up to the fold's centre height, then a round top of
        // radius r. Above that, a point may lean in over the curve but never past the
        // wall's centre line. `pen` is how far it must step inward to just touch.
        const h = p.y - n.qy
        const pen =
          h <= 0 || signed < 0 ? r - signed : h >= r ? 0 : Math.sqrt(r * r - h * h) - signed
        if (pen > worst) {
          worst = pen
          dir = d
        }
      }
      return { worst, dir }
    }
    const xz = (at: SurfaceHit) => [at.position[0] * scale.x, at.position[2] * scale.z]

    let bad = hit
    let res = probe(hit)
    if (!res.dir) return 'ok'

    // Step out of the wall. Moving inward raises the charm on the arched nail, so a step
    // can overshoot; that's fine, the search below walks back. A step off one stretch of
    // wall can land against another (inside the cuticle arch), hence a few rounds.
    let good: SurfaceHit | null = null
    for (let round = 0; round < 8 && res.dir; round++) {
      const [x, z] = xz(bad)
      const next = surfaceAt(x + res.dir[0] * (res.worst + 1e-3), z + res.dir[1] * (res.worst + 1e-3))
      if (!next) return 'blocked'
      res = probe(next)
      if (res.dir) bad = next
      else good = next
    }
    if (!good) return 'blocked'

    // Binary search between the last spot in the wall and the first spot clear of it, so
    // the charm ends up just touching.
    for (let i = 0; i < 10; i++) {
      const [bx, bz] = xz(bad)
      const [gx, gz] = xz(good)
      const mid = surfaceAt((bx + gx) / 2, (bz + gz) / 2)
      if (!mid) break
      if (probe(mid).dir) bad = mid
      else good = mid
    }
    return good
  }

  return { skin, constrain }
}
