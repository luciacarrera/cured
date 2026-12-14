import * as THREE from 'three'
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'
import type { CharmType, PlacedCharm } from '../types'
import { charmGeometry, isMissingCharm, wrapSpin } from './charms'
import { EMBED, charmMatrix, charmNormal } from './placement'

/*
 * Charms never pass through each other. Each charm stands on its own spot on the nail;
 * where another charm is in the way it is lifted along its normal until it rests on top.
 * Order decides who is on top: a charm later in the list sits on the ones before it.
 * Nothing about stacking is saved, so stacks settle by themselves when a charm below is
 * moved, resized or deleted.
 */

/** A charm's type and final world transform. */
export interface CharmPose {
  type: CharmType
  matrix: THREE.Matrix4
}

/** Most vertices of a charm used as contact probes (spread evenly over the shape). */
const MAX_SAMPLES = 300
/** Where probe rays start, well clear of any charm (mm). */
const FAR = 100

interface Prepared {
  geometry: THREE.BufferGeometry
  sphere: THREE.Sphere
  samples: THREE.Vector3[]
}

const prepared = new Map<CharmType, Prepared>()
function prepare(type: CharmType): Prepared {
  let p = prepared.get(type)
  if (p) return p
  const geometry = charmGeometry(type)
  geometry.boundsTree ??= new MeshBVH(geometry)
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  // Probe points: every vertex plus every edge midpoint, so edge-on-edge contacts between
  // low-poly shapes (gem facets, the moon's flat cap) are caught too.
  const pos = geometry.attributes.position
  const index = geometry.index
  const vertex = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(i) : i)
  const seen = new Set<string>()
  const unique: THREE.Vector3[] = []
  const add = (v: THREE.Vector3) => {
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`
    if (seen.has(key)) return
    seen.add(key)
    unique.push(v)
  }
  const count = index ? index.count : pos.count
  for (let t = 0; t + 2 < count; t += 3) {
    const [a, b, c] = [vertex(t), vertex(t + 1), vertex(t + 2)]
    add(a)
    add(b)
    add(c)
    add(a.clone().lerp(b, 0.5))
    add(b.clone().lerp(c, 0.5))
    add(c.clone().lerp(a, 0.5))
  }
  const step = Math.max(1, Math.ceil(unique.length / MAX_SAMPLES))
  p = { geometry, sphere: geometry.boundingSphere!, samples: unique.filter((_, i) => i % step === 0) }
  // The placeholder's probes would outlive it once the real mesh loads.
  if (!isMissingCharm(type)) prepared.set(type, p)
  return p
}

/** Drop a deleted uploaded charm's probe points and collision tree. */
export function forgetStacking(type: CharmType) {
  prepared.delete(type)
}

const PROBE_MATERIAL = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
function probeMesh(pose: CharmPose) {
  const mesh = new THREE.Mesh(prepare(pose.type).geometry, PROBE_MATERIAL)
  mesh.raycast = acceleratedRaycast
  mesh.matrixAutoUpdate = false
  mesh.matrix.copy(pose.matrix)
  mesh.matrixWorld.copy(pose.matrix)
  return mesh
}

const ray = new THREE.Raycaster()
ray.firstHitOnly = true

/**
 * How far (mm) a charm at `moving` must rise along `normal` to rest on the charms `below`
 * rather than overlap them, allowing the same EMBED overlap it has with the nail so the
 * pieces fuse when printed.
 */
export function liftOver(moving: CharmPose, normal: THREE.Vector3, below: CharmPose[]): number {
  const m = prepare(moving.type)
  const mSphere = m.sphere.clone().applyMatrix4(moving.matrix)
  // Only charms whose footprint (seen along the normal) can overlap this one matter.
  const near = below.filter((b) => {
    const s = prepare(b.type).sphere.clone().applyMatrix4(b.matrix)
    const d = s.center.sub(mSphere.center)
    d.addScaledVector(normal, -d.dot(normal))
    return d.length() < s.radius + mSphere.radius
  })
  if (!near.length) return 0

  let need = -Infinity
  const v = new THREE.Vector3()
  const start = new THREE.Vector3()

  // From above, down each of the moving charm's probe points onto the charms below.
  const down = normal.clone().negate()
  const nearMeshes = near.map(probeMesh)
  for (const local of m.samples) {
    v.copy(local).applyMatrix4(moving.matrix)
    ray.set(start.copy(v).addScaledVector(normal, FAR), down)
    const hit = ray.intersectObjects(nearMeshes, false)[0]
    if (hit) need = Math.max(need, hit.point.sub(v).dot(normal))
  }

  // From below, up each of the lower charms' probe points onto the moving charm (catches a
  // peak poking up between the moving charm's probe points, e.g. a pearl under a star).
  const movingMesh = probeMesh(moving)
  for (const b of near) {
    for (const local of prepare(b.type).samples) {
      v.copy(local).applyMatrix4(b.matrix)
      ray.set(start.copy(v).addScaledVector(normal, -FAR), normal)
      const hit = ray.intersectObject(movingMesh, false)[0]
      if (hit) need = Math.max(need, v.clone().sub(hit.point).dot(normal))
    }
  }

  return Math.max(0, need - EMBED)
}

/** World transform of `charm` once lifted onto the charms `below` (if any are in the way). */
export function stackedMatrix(charm: PlacedCharm, nailScale: THREE.Vector3, below: CharmPose[]): THREE.Matrix4 {
  const base = charmMatrix(charm, nailScale)
  const normal = charmNormal(charm, nailScale)
  const lift = liftOver({ type: charm.type, matrix: base }, normal, below)
  if (lift === 0) return base
  return new THREE.Matrix4().makeTranslation(normal.multiplyScalar(lift)).multiply(base)
}

/**
 * How far each charm from `from` onward is lifted off its spot on the nail, given the
 * already-stacked charms `below` (the ones before `from`).
 */
function liftsFrom(charms: PlacedCharm[], from: number, nailScale: THREE.Vector3, below: CharmPose[]): number[] {
  const placed = [...below]
  const lifts: number[] = []
  for (let i = from; i < charms.length; i++) {
    const c = charms[i]
    const base = charmMatrix(c, nailScale)
    const normal = charmNormal(c, nailScale)
    const lift = liftOver({ type: c.type, matrix: base }, normal, placed)
    lifts.push(lift)
    placed.push({
      type: c.type,
      matrix: lift ? new THREE.Matrix4().makeTranslation(normal.multiplyScalar(lift)).multiply(base) : base,
    })
  }
  return lifts
}

/** How closely (mm) lifts must match for a change to count as moving nothing. */
const SAME_LIFT = 0.005
/** Most steps walked along a change before narrowing in on where it gets blocked. */
const MAX_WALK_STEPS = 24
/** Halving steps when narrowing in on the exact limit. */
const SEARCH_STEPS = 6
/** Walk step sizes: a size step and a rotation step (degrees) small enough not to skip past a charm. */
const SCALE_STEP = 0.05
const SPIN_STEP = 3

/**
 * How far along a change to charm `id` it can go without moving any charm: no charm,
 * itself included, may end up lifted differently than it is now. `change(c, t)` gives the
 * charm at fraction t of the way (0 = as it is, 1 = as requested). The change is walked in
 * `steps` so it can't jump past a charm in the way, then the first blocked step is narrowed
 * down. `allowed` can rule out more (the cuticle wall). Returns the fraction reached (1 when
 * nothing is in the way).
 */
function furthestWithoutMoving(
  charms: PlacedCharm[],
  id: string,
  nailScale: THREE.Vector3,
  change: (c: PlacedCharm, t: number) => PlacedCharm,
  steps: number,
  allowed: (c: PlacedCharm) => boolean,
): number {
  const i = charms.findIndex((c) => c.id === id)
  if (i === -1) return 1

  // Charms before this one can't be affected by changing it; stack them once.
  const below: CharmPose[] = []
  for (const [k, matrix] of resolveCharmMatrices(charms.slice(0, i), nailScale).entries()) {
    below.push({ type: charms[k].type, matrix })
  }
  const now = liftsFrom(charms, i, nailScale, below)
  const fits = (t: number) => {
    const trial = charms.slice()
    trial[i] = change(charms[i], t)
    if (!allowed(trial[i])) return false
    return liftsFrom(trial, i, nailScale, below).every((lift, k) => Math.abs(lift - now[k]) < SAME_LIFT)
  }

  const n = Math.min(MAX_WALK_STEPS, Math.max(1, Math.ceil(steps)))
  let ok = 0
  for (let s = 1; s <= n; s++) {
    const t = s / n
    if (fits(t)) {
      ok = t
      continue
    }
    let blocked = t
    for (let k = 0; k < SEARCH_STEPS; k++) {
      const mid = (ok + blocked) / 2
      if (fits(mid)) ok = mid
      else blocked = mid
    }
    return ok
  }
  return 1
}

/**
 * The size closest to `requested` that charm `id` can take without moving any charm (so a
 * charm resting on another can't grow if it would have to rise). Shrinking is always
 * allowed; growing stops where the charm would bump into a neighbour or anything `allowed`
 * rules out (the cuticle wall).
 */
export function largestScaleWithoutMoving(
  charms: PlacedCharm[],
  id: string,
  requested: number,
  nailScale: THREE.Vector3,
  allowed: (c: PlacedCharm) => boolean = () => true,
): number {
  const current = charms.find((c) => c.id === id)?.scale
  if (current === undefined || requested <= current) return requested
  const span = requested - current
  const t = furthestWithoutMoving(
    charms,
    id,
    nailScale,
    (c, t) => ({ ...c, scale: current + span * t }),
    span / SCALE_STEP,
    allowed,
  )
  return current + span * t
}

/**
 * The rotation closest to `requested` (degrees) that charm `id` can turn to without moving
 * any charm; turning stops where it would bump into a neighbour (or push one resting on it)
 * or anything `allowed` rules out (the cuticle wall). `shortest` turns the short way round
 * (a twist); otherwise it turns straight from the current angle to the requested one, as
 * the Rotate slider does.
 */
export function closestSpinWithoutMoving(
  charms: PlacedCharm[],
  id: string,
  requested: number,
  nailScale: THREE.Vector3,
  shortest: boolean,
  allowed: (c: PlacedCharm) => boolean = () => true,
): number {
  const current = charms.find((c) => c.id === id)?.spin
  if (current === undefined) return requested
  const turn = shortest ? ((((requested - current) % 360) + 540) % 360) - 180 : requested - current
  if (turn === 0) return requested
  const t = furthestWithoutMoving(
    charms,
    id,
    nailScale,
    (c, t) => ({ ...c, spin: wrapSpin(current + turn * t) }),
    Math.abs(turn) / SPIN_STEP,
    allowed,
  )
  return t === 1 ? requested : wrapSpin(current + turn * t)
}

/** Final world transforms of a nail's charms, in order, each resting on the ones before it. */
export function resolveCharmMatrices(charms: PlacedCharm[], nailScale: THREE.Vector3): THREE.Matrix4[] {
  return createStackResolver()(charms, nailScale)
}

/**
 * A resolveCharmMatrices that remembers its last answer. Charms are immutable objects, so
 * when a leading run of the list is the very same objects (and the nail size is unchanged)
 * their transforms are reused and only the charms after it are worked out again: while a
 * charm is dragged it is last in the list, so each move re-stacks just that one charm.
 */
export function createStackResolver() {
  let lastCharms: PlacedCharm[] = []
  let lastScale: THREE.Vector3 | null = null
  let lastMatrices: THREE.Matrix4[] = []
  return (charms: PlacedCharm[], nailScale: THREE.Vector3): THREE.Matrix4[] => {
    let keep = 0
    if (lastScale?.equals(nailScale)) {
      while (keep < charms.length && keep < lastCharms.length && charms[keep] === lastCharms[keep]) keep++
    }
    const matrices = lastMatrices.slice(0, keep)
    const placed: CharmPose[] = matrices.map((matrix, i) => ({ type: charms[i].type, matrix }))
    for (let i = keep; i < charms.length; i++) {
      const matrix = stackedMatrix(charms[i], nailScale, placed)
      matrices.push(matrix)
      placed.push({ type: charms[i].type, matrix })
    }
    lastCharms = charms
    lastScale = nailScale.clone()
    lastMatrices = matrices
    return matrices
  }
}
