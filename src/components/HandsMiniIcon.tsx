import { FINGERS } from '../data/fingers'
import type { FingerId } from '../types'

/**
 * Tiny two-hand glyph: ten rounded bars for the fingers, left hand on the left
 * with its thumb toward the centre, right hand mirrored. The active finger is
 * filled in; `done` fingers are shaded lighter.
 */

// x, top, height of each upright finger bar, left hand from pinky to index.
const LEFT_BARS: [FingerId, number, number, number][] = [
  ['L-pinky', 2, 12, 16],
  ['L-ring', 8, 6, 22],
  ['L-middle', 14, 3, 25],
  ['L-index', 20, 6, 22],
]
const RIGHT_BARS: [FingerId, number, number, number][] = [
  ['R-index', 32, 6, 22],
  ['R-middle', 38, 3, 25],
  ['R-ring', 44, 6, 22],
  ['R-pinky', 50, 12, 16],
]

interface Props {
  active: FingerId
  /** Fingers already finished, e.g. scanned. */
  done?: FingerId[]
  className?: string
  /** Hide from assistive tech when a surrounding control already names it. */
  decorative?: boolean
}

export function HandsMiniIcon({ active, done = [], className, decorative }: Props) {
  const label = FINGERS.find((f) => f.id === active)?.label ?? ''
  const fill = (id: FingerId) =>
    id === active ? 'fill-baby-500' : done.includes(id) ? 'fill-baby-200' : 'fill-navy-400/20'

  return (
    <svg
      viewBox="0 0 56 36"
      className={className}
      {...(decorative
        ? { 'aria-hidden': true, focusable: false }
        : { role: 'img', 'aria-label': label })}
    >
      {[...LEFT_BARS, ...RIGHT_BARS].map(([id, x, y, height]) => (
        <rect key={id} x={x} y={y} width={4} height={height} rx={2} className={fill(id)} />
      ))}
      <rect x={23} y={20} width={4} height={12} rx={2} transform="rotate(-35 25 26)" className={fill('L-thumb')} />
      <rect x={29} y={20} width={4} height={12} rx={2} transform="rotate(35 31 26)" className={fill('R-thumb')} />
    </svg>
  )
}
