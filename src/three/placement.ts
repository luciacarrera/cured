import * as THREE from 'three'
import type { PlacedCharm, Vec3 } from '../types'
import { charmDef } from './charms'

const UP = new THREE.Vector3(0, 1, 0)
/** How far (mm) charms sink into the nail so they fuse when printed. */
export const EMBED = 0.15

/** World-space direction a charm stands in (the nail's surface normal where it sits). */
export function charmNormal(charm: PlacedCharm, nailScale: THREE.Vector3): THREE.Vector3 {
  // Normals transform with the inverse scale.
  return new THREE.Vector3(...charm.normal).divide(nailScale).normalize()
}

/** World-space transform of a charm on a nail scaled by `nailScale` (ignoring other charms). */
export function charmMatrix(charm: PlacedCharm, nailScale: THREE.Vector3): THREE.Matrix4 {
  const p = new THREE.Vector3(...charm.position).multiply(nailScale)
  const n = charmNormal(charm, nailScale)
  const q = new THREE.Quaternion().setFromUnitVectors(UP, n)
  const spin = new THREE.Quaternion().setFromAxisAngle(UP, THREE.MathUtils.degToRad(charm.spin))
  q.multiply(spin)
  p.addScaledVector(n, -EMBED)
  return new THREE.Matrix4().compose(p, q, new THREE.Vector3().setScalar(charm.scale))
}

export interface SurfaceHit {
  /** Base-nail local position and normal (what we store). */
  position: Vec3
  normal: Vec3
}

/**
 * Convert a raycast hit into base-nail local coordinates. Works for a hit on any mesh
 * (the normal goes through that mesh's own transform); placement only casts at the nail,
 * and charms in the way are handled by stacking.ts.
 */
export function hitToLocal(hit: THREE.Intersection, ray: THREE.Ray, nail: THREE.Object3D): SurfaceHit | null {
  if (!hit.face) return null
  const position = nail.worldToLocal(hit.point.clone())
  const worldN = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld))
  // Make sure the normal faces the viewer regardless of the mesh's winding.
  if (worldN.dot(ray.direction) > 0) worldN.negate()
  // Back from world to the nail's local space (the inverse of the nail's normal matrix).
  const normal = worldN.applyMatrix3(new THREE.Matrix3().getNormalMatrix(nail.matrixWorld).invert()).normalize()
  return { position: position.toArray() as Vec3, normal: normal.toArray() as Vec3 }
}

/**
 * The same charm on the other side of the nail, as a mirror image (x -> -x).
 * The nail is symmetric left-right, so the mirrored position still sits on its
 * surface. Mirroring reverses the spin; charms symmetric tip-to-cuticle also
 * need a half turn so the copy faces the mirrored way (e.g. a moon's opening).
 */
export function mirrorCharm(charm: PlacedCharm, id: string): PlacedCharm {
  const [px, py, pz] = charm.position
  const [nx, ny, nz] = charm.normal
  const spin = charmDef(charm.type).symmetry === 'x' ? -charm.spin : 180 - charm.spin
  return {
    ...charm,
    id,
    position: [-px, py, pz],
    normal: [-nx, ny, nz],
    spin: ((spin % 360) + 360) % 360,
  }
}
