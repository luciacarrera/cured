import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { FINGERS } from '../data/fingers'
import { HAND_ART, HAND_OUTLINES, NAIL_SPOTS, type NailSpot } from '../data/handArt'
import { DEFAULT_RESIN, nailTint } from '../data/resinColors'
import { LockedNail } from './LockedNail'
import { ResinStripes, resinFill } from './ResinStripes'
import type { FingerId, Hand, PlacedCharm, ResinColor } from '../types'
import { scannedNail, type NailBase } from '../three/loadNail'
import type { MeasuredNail } from '../scanning/nailShell'

/**
 * Painted hands (backs of the hands, fingers up) with an invisible, focusable
 * click target over each nail. Hovered/focused nails get a blue ring, and
 * placed charms show as tiny dots on the nail.
 */

/** How far the click target reaches past the painted nail, in image pixels. */
const HIT_PAD_X = 10
const HIT_PAD_Y = 9

/**
 * Map a charm's base-nail position onto the nail ellipse, in nail-local
 * coordinates (y up the nail toward the free edge, x across it).
 */
export function previewPoint(c: PlacedCharm, s: NailSpot, nail: NailBase) {
  const v = (nail.length / 2 - c.position[2]) / nail.length // 0 at cuticle, 1 at free edge
  const u = c.position[0] / (nail.width / 2) // -1..1, same direction as the editor top view
  const y = s.ry * (1 - 2 * v) * 0.85
  const halfWidthHere = s.rx * Math.sqrt(Math.max(0, 1 - (y / s.ry) ** 2))
  return { x: u * halfWidthHere * 0.7, y }
}

interface Props {
  designs: Record<FingerId, PlacedCharm[]>
  /** Resin the nail bodies are printed in (white if not given). */
  nailColor?: ResinColor
  nail: NailBase | null
  /** Nails with their own shape (scanned, or given a tip): their charms are placed on that shape. */
  scans?: Partial<Record<FingerId, MeasuredNail>>
  onSelect: (id: FingerId) => void
  assignMode?: boolean
  /** Nails that can't be picked: greyed out and struck through. */
  disabledFingers?: string[]
  /** Lines of text drawn between the hands (hidden on small screens, where it would be tiny). */
  hint?: string[]
  /** Copy mode: the nail being copied (if picked yet) and the nails it will be copied onto. */
  copy?: { source: FingerId | null; targets: FingerId[] }
  /** Press and hold on a nail. */
  onLongPress?: (id: FingerId) => void
  /** Press and hold on a hand, away from its nails. */
  onHandLongPress?: (hand: Hand) => void
  /** When set, the hands themselves are tappable (outlined) and report which was tapped. */
  onHandSelect?: (hand: Hand) => void
}

/** How long a press must be held to count as a long-press, and how far it may wander. */
const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP = 8

// In the gap between the index fingers.
const HINT_X = HAND_ART.width / 2
const HINT_Y = 140
const HINT_LINE_HEIGHT = 24

const PAD = 12
/**
 * How far the hands sit below the top of the drawing, in image pixels. The
 * visible area keeps the artwork's height, so this much of the forearms runs
 * off the bottom edge.
 */
const DROP = 230

export function HandsIllustration({
  designs,
  nailColor = DEFAULT_RESIN,
  nail,
  scans,
  onSelect,
  assignMode = false,
  disabledFingers = [],
  hint,
  copy,
  onLongPress,
  onHandLongPress,
  onHandSelect,
}: Props) {
  const stripes = `${useId()}-stripes`
  const tint = nailTint(nailColor, `url(#${stripes})`)
  const [active, setActive] = useState<FingerId | null>(null)
  const [activeHand, setActiveHand] = useState<Hand | null>(null)
  const clear = (id: FingerId) => setActive((a) => (a === id ? null : a))

  // Long-press: a timer started on pointerdown, cancelled if the press ends or moves away.
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)
  /** Set when a long-press fired, so the click that follows the release is ignored. */
  const swallowClick = useRef(false)
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }
  const startPress = (e: PointerEvent, fire: () => void) => {
    cancelPress()
    const timer = window.setTimeout(() => {
      press.current = null
      swallowClick.current = true
      fire()
    }, LONG_PRESS_MS)
    press.current = { timer, x: e.clientX, y: e.clientY }
  }
  const movePress = (e: PointerEvent) => {
    const p = press.current
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > LONG_PRESS_SLOP) cancelPress()
  }

  const ariaLabel = (id: FingerId, label: string) => {
    const name = label.toLowerCase()
    if (!assignMode && disabledFingers.includes(id)) return `${label} nail, not in this set`
    if (assignMode) return `Assign scan to ${name}`
    if (!copy) return `Design ${name} nail`
    if (!copy.source) return `Copy from ${name} nail`
    if (id === copy.source) return `${label} nail, being copied`
    return `Copy onto ${name} nail`
  }

  return (
    <svg
      viewBox={`${-PAD} ${-PAD - DROP} ${HAND_ART.width + 2 * PAD} ${HAND_ART.height + PAD}`}
      className="h-full w-full select-none"
      // Stop iPad's press-and-hold callout from covering the long-press.
      style={{ WebkitTouchCallout: 'none' }}
      preserveAspectRatio="xMidYMax meet"
    >
      <defs>
        <ResinStripes id={stripes} period={2.5} />
        <filter id="hand-shadow" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#3a9ad9" floodOpacity="0.22" />
        </filter>
      </defs>
      <image
        href={HAND_ART.url}
        width={HAND_ART.width}
        height={HAND_ART.height}
        filter="url(#hand-shadow)"
        aria-hidden
      />
      {(['left', 'right'] as Hand[]).map((hand) => {
        const tappable = !!onHandSelect
        const lit = tappable && activeHand === hand
        return (
          <path
            key={hand}
            d={HAND_OUTLINES[hand]}
            fill="white"
            fillOpacity={lit ? 0.12 : 0}
            stroke="white"
            strokeOpacity={lit ? 1 : 0}
            strokeWidth={4}
            strokeLinejoin="round"
            style={{ transition: 'stroke-opacity 150ms, fill-opacity 150ms' }}
            className={tappable ? 'cursor-pointer outline-none' : undefined}
            {...(tappable
              ? {
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': `Copy ${hand} hand`,
                  onFocus: () => setActiveHand(hand),
                  onBlur: () => setActiveHand(null),
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onHandSelect(hand)
                    }
                  },
                }
              : { 'aria-hidden': true })}
            onPointerEnter={() => setActiveHand(hand)}
            onPointerLeave={() => {
              setActiveHand(null)
              cancelPress()
            }}
            onPointerDown={(e) => {
              if (onHandLongPress) startPress(e, () => onHandLongPress(hand))
            }}
            onPointerMove={movePress}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
            onContextMenu={(e) => {
              if (onHandLongPress) e.preventDefault()
            }}
            onClick={() => {
              if (swallowClick.current) {
                swallowClick.current = false
                return
              }
              onHandSelect?.(hand)
            }}
          />
        )
      })}
      {FINGERS.map(({ id, label }) => {
        const s = NAIL_SPOTS[id]
        const charms = designs[id] ?? []
        const scan = scans?.[id]
        const fingerNail = scan ? scannedNail(scan) : nail
        const disabled = disabledFingers.includes(id)
        const on = active === id && !disabled
        const isSource = copy?.source === id
        const isTarget = copy?.targets.includes(id) ?? false
        return (
          <g
            key={id}
            transform={`translate(${s.cx} ${s.cy}) rotate(${s.angle})`}
            className={`outline-none ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled || undefined}
            aria-label={ariaLabel(id, label)}
            aria-pressed={copy?.source ? (isSource ? undefined : isTarget) : undefined}
            onPointerEnter={() => setActive(id)}
            onPointerLeave={() => {
              clear(id)
              cancelPress()
            }}
            onPointerDown={(e) => {
              if (onLongPress && !disabled) startPress(e, () => onLongPress(id))
            }}
            onPointerMove={movePress}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
            onContextMenu={(e) => {
              // A long-press on touch screens also opens the context menu; it's ours instead.
              if (onLongPress) e.preventDefault()
            }}
            onFocus={() => setActive(id)}
            onBlur={() => clear(id)}
            onClick={() => {
              if (swallowClick.current) {
                swallowClick.current = false
                return
              }
              if (!disabled) onSelect(id)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                if (!disabled) onSelect(id)
              }
            }}
          >
            {/* generous, invisible hit area */}
            <ellipse rx={s.rx + HIT_PAD_X} ry={s.ry + HIT_PAD_Y} fill="transparent" />
            {tint && <ellipse rx={s.rx} ry={s.ry} {...tint} />}
            {disabled && <LockedNail rx={s.rx} ry={s.ry} />}
            <ellipse
              rx={s.rx + 2}
              ry={s.ry + 2}
              fill="white"
              fillOpacity={on ? 0.25 : 0}
              stroke="white"
              strokeOpacity={on ? 1 : 0}
              strokeWidth={2.5}
              style={{ transition: 'stroke-opacity 150ms, fill-opacity 150ms' }}
            />
            {(isSource || isTarget) && (
              <ellipse
                rx={s.rx + 3}
                ry={s.ry + 3}
                fill="#5fb8ec"
                fillOpacity={isSource ? 0.35 : 0.15}
                stroke={isSource ? '#2b4270' : '#3a9ad9'}
                strokeWidth={isSource ? 3.5 : 3}
                strokeDasharray={isSource ? undefined : '6 4'}
                pointerEvents="none"
              />
            )}
            {fingerNail &&
              charms.map((c) => {
                const p = previewPoint(c, s, fingerNail)
                return (
                  <circle
                    key={c.id}
                    cx={p.x}
                    cy={p.y}
                    r={2.4 * c.scale}
                    fill={resinFill(c.color, stripes)}
                    stroke="#8a5a4a"
                    strokeOpacity={0.4}
                    strokeWidth={0.5}
                  />
                )
              })}
            {isTarget && (
              <g transform={`translate(0 ${-s.ry - 14})`} pointerEvents="none">
                <circle r={9} fill="#3a9ad9" stroke="white" strokeWidth={2} />
                <path d="M -4 0 L -1 3 L 4.5 -3" fill="none" stroke="white" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
              </g>
            )}
          </g>
        )
      })}
      {hint && (
        <text
          textAnchor="middle"
          fontSize={20}
          className="pointer-events-none fill-navy-500 font-pixel max-sm:hidden"
        >
          {hint.map((line, i) => (
            <tspan key={i} x={HINT_X} y={HINT_Y + i * HINT_LINE_HEIGHT}>
              {line}
            </tspan>
          ))}
        </text>
      )}
      {assignMode && active && (
        <text x={HINT_X} y={-DROP + 42} textAnchor="middle" fill="#1b2a4a"
          fontSize={32} fontWeight={700} className="capitalize" pointerEvents="none">
          {FINGERS.find(({ id }) => id === active)?.label}
          {disabledFingers.includes(active) ? ' · has charms' : ''}
        </text>
      )}
    </svg>
  )
}
