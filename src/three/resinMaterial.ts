import * as THREE from 'three'
import { resin } from '../data/resinColors'
import type { ResinColor } from '../types'

/** Stripe repeat, in mm of the mesh's own (unscaled) geometry. */
const STRIPE_PERIOD = 1.4
/** Fraction of each repeat that is the stripe colour. */
const STRIPE_WIDTH = 0.35

const glsl = (c: THREE.Color) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`

/**
 * Paint diagonal stripes over a material, computed from the mesh's own vertex
 * positions so the meshes need no UVs (the nail STL and charm geometry have
 * none), and the stripes stay put on a charm as it's dragged or spun.
 */
function addStripes(material: THREE.MeshPhysicalMaterial, stripe: string) {
  const color = glsl(new THREE.Color(stripe))
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStripePos;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvStripePos = transformed;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStripePos;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float stripe = step(${(1 - STRIPE_WIDTH).toFixed(3)}, fract((vStripePos.x + vStripePos.z) / ${STRIPE_PERIOD.toFixed(3)}));
        diffuseColor.rgb = mix(diffuseColor.rgb, ${color}, stripe);`,
      )
  }
  material.customProgramCacheKey = () => `stripes-${stripe}`
}

const cache = new Map<string, THREE.MeshPhysicalMaterial>()

/**
 * Glossy resin material, shared between meshes. Charms pass `flatShading` (for
 * faceted gems) and `selected` (a blue glow).
 */
export function resinMaterial(
  id: ResinColor,
  { kind = 'nail', flatShading = false, selected = false }: { kind?: 'nail' | 'charm'; flatShading?: boolean; selected?: boolean } = {},
) {
  const key = `${id}|${kind}|${flatShading}|${selected}`
  let m = cache.get(key)
  if (!m) {
    const c = resin(id)
    m = new THREE.MeshPhysicalMaterial({
      color: c.swatch,
      roughness: c.roughness,
      clearcoat: kind === 'nail' ? 1 : 0.6,
      clearcoatRoughness: 0.08,
      flatShading,
      emissive: selected ? '#5fb8ec' : '#000000',
      emissiveIntensity: selected ? 0.35 : 0,
      side: THREE.DoubleSide,
    })
    if (c.stripe) addStripes(m, c.stripe)
    cache.set(key, m)
  }
  return m
}
