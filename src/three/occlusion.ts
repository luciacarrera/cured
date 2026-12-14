import * as THREE from 'three'
import { charmGeometry } from './charms'
import type { CharmType } from '../types'

const raycaster = new THREE.Raycaster()
const center = new THREE.Vector3()
const point = new THREE.Vector3()
const ndc = new THREE.Vector2()
const right = new THREE.Vector3()
const up = new THREE.Vector3()
const hits: THREE.Intersection[] = []

/** Where on the charm's bounding sphere to look from, in screen right/up units of its radius. */
const SAMPLES: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.6, 0],
  [-0.6, 0],
  [0, 0.6],
  [0, -0.6],
]

/**
 * Distance along `ray` to the nearest of `blockers` (the nail and the skin round it), or
 * Infinity. Uses each mesh's own geometry even when its `raycast` is switched off for
 * pointer events, as the skin's is.
 */
export function nearestBlocker(blockers: readonly THREE.Mesh[], ray: THREE.Ray): number {
  raycaster.ray.copy(ray)
  let nearest = Infinity
  for (const mesh of blockers) {
    hits.length = 0
    THREE.Mesh.prototype.raycast.call(mesh, raycaster, hits)
    for (const h of hits) nearest = Math.min(nearest, h.distance)
  }
  return nearest
}

/**
 * Whether the nail and skin (`blockers`) hide a charm completely from `camera` (as in the
 * bottom view, where the charms are on the far side of the nail). A charm with any of its
 * sample points showing counts as visible.
 */
export function hiddenFromCamera(
  blockers: readonly THREE.Mesh[],
  camera: THREE.Camera,
  type: CharmType,
  matrix: THREE.Matrix4,
): boolean {
  if (blockers.length === 0) return false
  const geom = charmGeometry(type)
  if (!geom.boundingSphere) geom.computeBoundingSphere()
  const sphere = geom.boundingSphere!
  const radius = sphere.radius * matrix.getMaxScaleOnAxis()
  center.copy(sphere.center).applyMatrix4(matrix)
  right.setFromMatrixColumn(camera.matrixWorld, 0).normalize()
  up.setFromMatrixColumn(camera.matrixWorld, 1).normalize()
  for (const [sx, sy] of SAMPLES) {
    point.copy(center).addScaledVector(right, sx * radius).addScaledVector(up, sy * radius)
    const p = point.clone().project(camera)
    raycaster.setFromCamera(ndc.set(p.x, p.y), camera)
    const reach = raycaster.ray.origin.distanceTo(point)
    // Charms rest on the nail, so allow a sliver for points right at its surface.
    if (nearestBlocker(blockers, raycaster.ray) > reach - radius * 0.05) return false
  }
  return true
}
