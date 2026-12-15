import * as THREE from 'three'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { customCharm } from '../store/customCharms'
import type { BuiltinCharmType, CharmType } from '../types'

/**
 * Procedural charm library. Every geometry is in mm, sits on y = 0 and grows
 * toward +Y (the nail surface normal), centered on the origin in X/Z.
 * To add a charm: add its type to CharmType, then add an entry here.
 */
export interface CharmDef {
  type: BuiltinCharmType
  label: string
  /** Display-only colour (STL has no colour). */
  color: string
  metalness: number
  roughness: number
  flatShading?: boolean
  /**
   * A line the charm is mirror-symmetric across, as built (spin 0): 'x' if
   * flipping it left-right (x -> -x) leaves it unchanged, 'z' if flipping it
   * tip-to-cuticle does. Mirroring a design uses this to pick the spin that
   * makes the copy a true mirror image.
   */
  symmetry: 'x' | 'z'
  build: () => THREE.BufferGeometry
}

const EXTRUDE: THREE.ExtrudeGeometryOptions = {
  depth: 0.5,
  bevelEnabled: true,
  bevelThickness: 0.25,
  bevelSize: 0.18,
  bevelSegments: 3,
  curveSegments: 16,
}

/** Extrude a 2D shape (drawn in the XY plane) so it lies flat on the nail. */
function flat(shape: THREE.Shape, opts: Partial<THREE.ExtrudeGeometryOptions> = {}) {
  const g = new THREE.ExtrudeGeometry(shape, { ...EXTRUDE, ...opts })
  g.rotateX(-Math.PI / 2) // extrusion now points +Y, shape lies in XZ
  g.translate(0, 0.1, 0)
  return g
}

function polarShape(r: (t: number) => number, steps = 120) {
  const s = new THREE.Shape()
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2
    const x = Math.cos(t) * r(t)
    const y = Math.sin(t) * r(t)
    if (i === 0) s.moveTo(x, y)
    else s.lineTo(x, y)
  }
  return s
}

function heart() {
  const s = new THREE.Shape()
  s.moveTo(0, -1.4)
  s.bezierCurveTo(-0.6, -0.8, -1.6, -0.3, -1.6, 0.45)
  s.bezierCurveTo(-1.6, 1.25, -0.6, 1.5, 0, 0.8)
  s.bezierCurveTo(0.6, 1.5, 1.6, 1.25, 1.6, 0.45)
  s.bezierCurveTo(1.6, -0.3, 0.6, -0.8, 0, -1.4)
  // flat() maps the shape's -Y to +Z, so the tip already points at the cuticle (upright).
  return flat(s)
}

function star() {
  const s = new THREE.Shape()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 1.6 : 0.7
    const t = (i / 10) * Math.PI * 2 + Math.PI / 2
    if (i === 0) s.moveTo(Math.cos(t) * r, Math.sin(t) * r)
    else s.lineTo(Math.cos(t) * r, Math.sin(t) * r)
  }
  s.closePath()
  return flat(s, { bevelSize: 0.12 })
}

function bow() {
  const s = new THREE.Shape()
  s.moveTo(0, 0)
  s.bezierCurveTo(-0.6, 0.9, -1.9, 1.3, -1.9, 0.2)
  s.bezierCurveTo(-1.9, -0.9, -0.7, -0.6, 0, 0)
  s.bezierCurveTo(0.7, -0.6, 1.9, -0.9, 1.9, 0.2)
  s.bezierCurveTo(1.9, 1.3, 0.6, 0.9, 0, 0)
  const wings = flat(s)
  const knot = new THREE.SphereGeometry(0.45, 20, 14)
  knot.scale(1, 0.8, 1)
  knot.translate(0, 0.6, 0)
  return merge([wings, knot])
}

function crescent() {
  // A disc (radius R) with an overlapping disc (radius r, shifted right by d) cut out,
  // leaving a slim moon that bulges left with pointed horns top and bottom. Drawn bulging
  // right and mirrored (x → -x); ExtrudeGeometry fixes the reversed winding itself.
  const R = 1.5
  const r = 1.35
  const d = 0.7
  const hx = (r * r - R * R - d * d) / (2 * d) // where the two circles cross
  const hy = Math.sqrt(R * R - hx * hx)
  const outer = Math.atan2(hy, hx)
  const inner = Math.atan2(hy, hx + d)
  const steps = 64
  const s = new THREE.Shape()
  for (let i = 0; i <= steps; i++) {
    const t = outer - (i / steps) * 2 * outer // top horn, round the right, to the bottom horn
    if (i === 0) s.moveTo(-R * Math.cos(t), R * Math.sin(t))
    else s.lineTo(-R * Math.cos(t), R * Math.sin(t))
  }
  for (let i = 1; i < steps; i++) {
    const t = -inner + (i / steps) * 2 * inner // back up along the inner edge
    s.lineTo(d - r * Math.cos(t), r * Math.sin(t))
  }
  s.closePath()
  const g = flat(s, { bevelSize: 0.1 })
  g.translate((hx + R) / 2, 0, 0) // centre the moon's width on the drop point
  return g
}

function flower() {
  const petals = flat(polarShape((t) => 0.75 + 0.85 * Math.abs(Math.cos(2.5 * t))), {
    bevelSize: 0.15,
  })
  const center = new THREE.SphereGeometry(0.5, 20, 14)
  center.scale(1, 0.7, 1)
  center.translate(0, 0.85, 0)
  return merge([petals, center])
}

function gem() {
  // Brilliant-ish cut: lathe with few segments + flat shading gives facets.
  const pts = [
    new THREE.Vector2(0, -0.2),
    new THREE.Vector2(1.35, 0.55),
    new THREE.Vector2(0.95, 1.15),
    new THREE.Vector2(0, 1.15),
  ]
  return new THREE.LatheGeometry(pts, 8)
}

function pearl() {
  const g = new THREE.SphereGeometry(1.1, 32, 20)
  g.translate(0, 0.9, 0)
  return g
}

function stud() {
  const g = new THREE.SphereGeometry(0.9, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2)
  g.scale(1, 0.75, 1)
  const base = new THREE.CircleGeometry(0.9, 28)
  base.rotateX(Math.PI / 2)
  return merge([g, base])
}

/** Merge geometries after reducing them to a plain, non-indexed position+normal layout. */
export function merge(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = geoms.map((g) => {
    const n = g.index ? g.toNonIndexed() : g.clone()
    for (const key of Object.keys(n.attributes)) if (key !== 'position') n.deleteAttribute(key)
    n.clearGroups()
    return n
  })
  const total = parts.reduce((sum, p) => sum + p.attributes.position.count, 0)
  const pos = new Float32Array(total * 3)
  let off = 0
  for (const p of parts) {
    pos.set(p.attributes.position.array as Float32Array, off)
    off += p.attributes.position.count * 3
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  out.computeVertexNormals()
  return out
}

/** Every charm shares one pink; only the finish (metal, gloss, facets) differs. */
export const CHARM_PINK = '#f4a3c0'

export const CHARMS: CharmDef[] = [
  { type: 'pearl', label: 'Pearl', color: CHARM_PINK, metalness: 0.1, roughness: 0.25, symmetry: 'x', build: pearl },
  { type: 'stud', label: 'Stud', color: CHARM_PINK, metalness: 0.9, roughness: 0.25, symmetry: 'x', build: stud },
  { type: 'gem', label: 'Gem', color: CHARM_PINK, metalness: 0.2, roughness: 0.05, flatShading: true, symmetry: 'x', build: gem },
  { type: 'heart', label: 'Heart', color: CHARM_PINK, metalness: 0.3, roughness: 0.3, symmetry: 'x', build: heart },
  { type: 'star', label: 'Star', color: CHARM_PINK, metalness: 0.9, roughness: 0.25, symmetry: 'x', build: star },
  { type: 'bow', label: 'Bow', color: CHARM_PINK, metalness: 0.1, roughness: 0.4, symmetry: 'x', build: bow },
  { type: 'crescent', label: 'Moon', color: CHARM_PINK, metalness: 0.9, roughness: 0.2, symmetry: 'z', build: crescent },
  { type: 'flower', label: 'Flower', color: CHARM_PINK, metalness: 0.05, roughness: 0.5, symmetry: 'z', build: flower },
]

/** Allowed range for a placed charm's uniform scale (slider and pinch). */
export const CHARM_SCALE_MIN = 0.4
export const CHARM_SCALE_MAX = 2.5
export const clampCharmScale = (s: number) => Math.min(CHARM_SCALE_MAX, Math.max(CHARM_SCALE_MIN, s))
/** Wrap a spin angle into [0, 360). */
export const wrapSpin = (deg: number) => ((deg % 360) + 360) % 360

export const isCustomCharm = (type: CharmType) => type.startsWith('custom:')

/** What a charm is called and how it looks, for built-in and uploaded charms alike. */
export interface CharmInfo {
  label: string
  color: string
  metalness: number
  roughness: number
  flatShading?: boolean
  symmetry: 'x' | 'z'
}

export function charmDef(type: CharmType): CharmInfo {
  if (!isCustomCharm(type)) return CHARMS.find((c) => c.type === type)!
  // Uploaded charms: mirrored left-right like most built-ins, with a plain finish.
  const label = customCharm(type)?.name ?? 'Missing charm'
  return { label, color: CHARM_PINK, metalness: 0.1, roughness: 0.35, symmetry: 'x' }
}

/** Below this angle between faces an uploaded charm is shaded smooth, above it as an edge. */
const CREASE_ANGLE = Math.PI / 6

/** An uploaded charm's mesh, or a small pearl if it's gone (deleted, or the browser cleared it). */
function customGeometry(type: CharmType): THREE.BufferGeometry | null {
  const charm = customCharm(type)
  if (!charm) return null
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(charm.positions.slice(), 3))
  return toCreasedNormals(g, CREASE_ANGLE)
}

/** An uploaded charm whose mesh isn't in memory (deleted, not loaded yet, or cleared by the browser). */
export const isMissingCharm = (type: CharmType) => isCustomCharm(type) && !customCharm(type)

let missing: THREE.BufferGeometry | null = null
const geomCache = new Map<CharmType, THREE.BufferGeometry>()
export function charmGeometry(type: CharmType): THREE.BufferGeometry {
  let g = geomCache.get(type)
  if (g) return g
  if (isCustomCharm(type)) {
    const custom = customGeometry(type)
    // Not cached when missing, so it shows up as soon as it's there.
    if (!custom) return (missing ??= pearl())
    g = custom
  } else {
    g = CHARMS.find((c) => c.type === type)!.build()
    g.computeVertexNormals()
  }
  geomCache.set(type, g)
  return g
}

const shapeCache = new Map<CharmType, THREE.Vector3[]>()

/**
 * A few dozen points on a charm's outer surface (mm, spin 0, scale 1): the vertices that
 * reach furthest in each of 24 directions round it, in four height bands. Enough to tell
 * where any part of the charm (not only its base) would touch something beside it.
 */
export function charmShapePoints(type: CharmType): THREE.Vector3[] {
  let pts = shapeCache.get(type)
  if (!pts) {
    const pos = charmGeometry(type).getAttribute('position')
    const verts: THREE.Vector3[] = []
    for (let i = 0; i < pos.count; i++) verts.push(new THREE.Vector3().fromBufferAttribute(pos, i))
    const minY = Math.min(...verts.map((v) => v.y))
    const maxY = Math.max(...verts.map((v) => v.y))
    const bands = 4
    const dirs = 24
    const picked = new Set<THREE.Vector3>()
    for (let b = 0; b < bands; b++) {
      const lo = minY + ((maxY - minY) * b) / bands
      const hi = minY + ((maxY - minY) * (b + 1)) / bands
      const band = verts.filter((v) => v.y >= lo && v.y <= hi)
      for (let d = 0; d < dirs; d++) {
        const a = (d / dirs) * Math.PI * 2
        const cx = Math.cos(a)
        const cz = Math.sin(a)
        let best: THREE.Vector3 | null = null
        for (const v of band) if (!best || v.x * cx + v.z * cz > best.x * cx + best.z * cz) best = v
        if (best) picked.add(best)
      }
    }
    pts = [...picked]
    // The placeholder's points would outlive it once the real mesh loads.
    if (!isMissingCharm(type)) shapeCache.set(type, pts)
  }
  return pts
}

/** Drop a deleted uploaded charm's cached mesh and outline, freeing its GPU buffers. */
export function forgetCharm(type: CharmType) {
  geomCache.get(type)?.dispose()
  geomCache.delete(type)
  shapeCache.delete(type)
}
