import type { BuiltinCharmType, CharmType } from '../types'
import { charmDef, isCustomCharm } from '../three/charms'
import { useCustomCharms } from '../store/customCharms'

/*
 * Flat icons for the palette (24×24 viewBox), drawn as each charm looks from the top
 * view: the outlines are the 2D shapes in src/three/charms.ts, mapped with
 * svgX = 12 + 5·x, svgY = 12 − 5·y (5 units per mm, free edge up). Keep them in step
 * when a charm's shape changes.
 */

/** Flower outline: the same polar curve as flower() in charms.ts. */
const FLOWER_PATH = (() => {
  const steps = 120
  let d = ''
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2
    const r = 5 * (0.75 + 0.85 * Math.abs(Math.cos(2.5 * t)))
    d += `${i === 0 ? 'M' : 'L'}${(12 + Math.cos(t) * r).toFixed(2)} ${(12 - Math.sin(t) * r).toFixed(2)}`
  }
  return d + 'Z'
})()

/** Gem seen from above: an 8-sided crown with its table, vertices on the axes. */
const GEM_OUTER = '12,18.75 16.77,16.77 18.75,12 16.77,7.23 12,5.25 7.23,7.23 5.25,12 7.23,16.77'
const GEM_TABLE = '12,16.75 15.36,15.36 16.75,12 15.36,8.64 12,7.25 8.64,8.64 7.25,12 8.64,15.36'
const GEM_FACETS = GEM_OUTER.split(' ')
  .map((p, i) => `M${p.replace(',', ' ')}L${GEM_TABLE.split(' ')[i].replace(',', ' ')}`)
  .join('')

/** Outline for every icon: a deeper shade of the shared charm pink. */
const OUTLINE = '#c4688c'

const ICONS: Record<BuiltinCharmType, (c: string) => React.ReactNode> = {
  // Full sphere, 1.1 mm radius.
  pearl: (c) => (
    <>
      <circle cx="12" cy="12" r="5.5" fill={c} stroke={OUTLINE} />
      <circle cx="10.2" cy="10.2" r="1.6" fill="white" opacity="0.8" />
    </>
  ),
  // Flat-backed metal dome, 0.9 mm radius.
  stud: (c) => (
    <>
      <circle cx="12" cy="12" r="4.5" fill={c} stroke={OUTLINE} />
      <circle cx="10.8" cy="10.8" r="1.1" fill="white" opacity="0.7" />
    </>
  ),
  gem: (c) => (
    <>
      <polygon points={GEM_OUTER} fill={c} stroke={OUTLINE} strokeLinejoin="round" />
      <path d={GEM_FACETS} fill="none" stroke={OUTLINE} />
      <polygon points={GEM_TABLE} fill="white" fillOpacity="0.25" stroke={OUTLINE} strokeLinejoin="round" />
    </>
  ),
  // Tip toward the cuticle (bottom of the screen).
  heart: (c) => (
    <path
      d="M12 19 C9 16 4 13.5 4 9.75 C4 5.75 9 4.5 12 8 C15 4.5 20 5.75 20 9.75 C20 13.5 15 16 12 19 Z"
      fill={c}
      stroke={OUTLINE}
    />
  ),
  // Five points, inner radius 0.7 / outer 1.6, one point toward the free edge.
  star: (c) => (
    <path
      d="M12 4 L14.06 9.17 L19.61 9.53 L15.33 13.08 L16.7 18.47 L12 15.5 L7.3 18.47 L8.67 13.08 L4.39 9.53 L9.94 9.17 Z"
      fill={c}
      stroke={OUTLINE}
      strokeLinejoin="round"
    />
  ),
  // Two wings with a round knot in the middle.
  bow: (c) => (
    <>
      <path
        d="M12 12.75 C9 8.25 2.5 6.25 2.5 11.75 C2.5 17.25 8.5 15.75 12 12.75 C15.5 15.75 21.5 17.25 21.5 11.75 C21.5 6.25 15 8.25 12 12.75 Z"
        fill={c}
        stroke={OUTLINE}
      />
      <circle cx="12" cy="12.75" r="2.25" fill={c} stroke={OUTLINE} />
    </>
  ),
  // Slim crescent bulging left: outer circle minus an overlapping circle to its right.
  crescent: (c) => (
    <path d="M17.39 5.25 A7.5 7.5 0 1 0 17.39 18.75 A6.75 6.75 0 0 1 17.39 5.25 Z" fill={c} stroke={OUTLINE} />
  ),
  // Five rounded petals with a domed centre, all one colour like the printed charm.
  flower: (c) => (
    <>
      <path d={FLOWER_PATH} fill={c} stroke={OUTLINE} strokeLinejoin="round" />
      <circle cx="12" cy="12" r="2.5" fill={c} stroke={OUTLINE} />
      <circle cx="11.2" cy="11.2" r="0.8" fill="white" opacity="0.7" />
    </>
  ),
}

export function CharmIcon({ type, className }: { type: CharmType; className?: string }) {
  const thumbnail = useCustomCharms((s) => s.charms.find((c) => c.type === type)?.thumbnail)
  if (isCustomCharm(type)) {
    // Uploaded charms show a top-view picture made from the mesh when it was added.
    return thumbnail ? (
      <img src={thumbnail} alt="" draggable={false} className={`object-contain ${className ?? ''}`} />
    ) : (
      <svg viewBox="0 0 24 24" className={className} strokeWidth={0.8} aria-hidden>
        {ICONS.pearl(charmDef(type).color)}
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" className={className} strokeWidth={0.8} aria-hidden>
      {ICONS[type as BuiltinCharmType](charmDef(type).color)}
    </svg>
  )
}
