import { resin, RESIN_COLORS } from '../data/resinColors'
import type { ResinColor } from '../types'

const STRIPED = RESIN_COLORS.find((c) => c.stripe)!

/**
 * SVG pattern for striped resin (clear). Put it in the SVG's <defs>, then fill
 * with `resinFill(color, id)`. `period` is the stripe repeat in the SVG's units.
 */
export function ResinStripes({ id, period }: { id: string; period: number }) {
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width={period} height={period} patternTransform="rotate(45)">
      <rect width={period} height={period} fill={STRIPED.swatch} />
      <rect width={period * 0.35} height={period} fill={STRIPED.stripe} />
    </pattern>
  )
}

/** SVG fill for a resin: its swatch, or the stripe pattern for clear. */
export const resinFill = (id: ResinColor, patternId: string) =>
  resin(id).stripe ? `url(#${patternId})` : resin(id).swatch
