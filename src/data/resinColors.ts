import type { NailSet, ResinColor } from '../types'

export interface ResinPreset {
  id: ResinColor
  label: string
  /** Base colour for swatches, the 2D previews and the 3D material. */
  swatch: string
  roughness: number
  /**
   * Diagonal stripes drawn over the base colour. Clear resin is shown as white
   * with blue stripes: an opaque stand-in that still reads as "clear".
   */
  stripe?: string
}

export const RESIN_COLORS: ResinPreset[] = [
  { id: 'white', label: 'White', swatch: '#f7f5f2', roughness: 0.25 },
  { id: 'black', label: 'Black', swatch: '#1f1d24', roughness: 0.2 },
  { id: 'clear', label: 'Clear', swatch: '#ffffff', roughness: 0.15, stripe: '#6fbfee' },
]

export const DEFAULT_RESIN: ResinColor = 'white'

export const resin = (id: ResinColor) => RESIN_COLORS.find((c) => c.id === id) ?? RESIN_COLORS[0]

/** A preset id for any stored value: unknown or missing colours become white. */
export const toResin = (value: unknown): ResinColor =>
  RESIN_COLORS.find((c) => c.id === value)?.id ?? DEFAULT_RESIN

/**
 * Fill for the painted nail in the 2D previews. White sets keep the painted
 * nail as it is, so only darker or see-through resins get a tint.
 */
export function nailTint(id: ResinColor, stripeFill: string) {
  if (id === 'white') return null
  const c = resin(id)
  return { fill: c.stripe ? stripeFill : c.swatch, fillOpacity: 0.85 }
}

/** CSS background for a resin swatch. */
export function swatchBackground(c: ResinPreset) {
  return c.stripe
    ? `repeating-linear-gradient(135deg, ${c.swatch} 0 3px, ${c.stripe} 3px 5px)`
    : c.swatch
}

/** Every resin a set uses, nail colour first, then in preset order. */
export function setColors(set: Pick<NailSet, 'color' | 'designs'>): ResinColor[] {
  const nail = toResin(set.color)
  const used = new Set<ResinColor>([nail])
  for (const charms of Object.values(set.designs)) for (const c of charms) used.add(toResin(c.color))
  return [nail, ...RESIN_COLORS.map((c) => c.id).filter((id) => id !== nail && used.has(id))]
}

export const isMultiColor = (set: Pick<NailSet, 'color' | 'designs'>) => setColors(set).length > 1
