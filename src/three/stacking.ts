import * as THREE from 'three'
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'
import type { CharmType, PlacedCharm } from '../types'
import { charmGeometry } from './charms'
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
  prepared.set(type, p)
  return p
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
