import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RESIN_COLORS, resin, swatchBackground, type ResinPreset } from '../data/resinColors'
import type { ResinColor } from '../types'
import { ChevronDown } from 'lucide-react'

/** A round resin swatch. */
export function ResinSwatch({ color, className = 'size-8' }: { color: ResinPreset; className?: string }) {
  return (
    <span
      aria-hidden
      className={`${className} shrink-0 rounded-full border border-navy-400/40 shadow-[inset_0_1px_2px_rgb(255_255_255/0.6)]`}
      style={{ background: swatchBackground(color) }}
    />
  )
}

/** Three resin swatches (white / black / clear), one of them picked. */
export function ResinPicker({
  value,
  onChange,
  label,
}: {
  value: ResinColor
  onChange: (c: ResinColor) => void
  /** Accessible name for the group. */
  label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-2">
      {RESIN_COLORS.map((c) => {
        const on = c.id === value
        return (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(c.id)}
            className={`flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-sm transition ${
              on
                ? 'border-baby-400 bg-baby-50 shadow-[0_0_0_3px_rgb(167_216_255/0.5)]'
                : 'border-chrome bg-white/60 hover:bg-white'
            }`}
          >
            <ResinSwatch color={c} />
            <span className="font-display font-semibold text-navy-700">{c.label}</span>
          </button>
        )
      })}
    </div>
  )
}

const MENU_GAP = 6
/** Closest the menu may come to the edge of the screen. */
const EDGE_MARGIN = 8

/**
 * A pill showing the current resin. Tapping it opens a small menu to pick
 * another. The menu is portalled to <body> so a scrolling panel can't clip it.
 * It lines up with the pill's right edge (the pill sits at the right of the
 * editor panel), stays on screen, and opens above when there isn't room below.
 */
export function ResinMenu({
  value,
  onChange,
  label,
}: {
  value: ResinColor
  onChange: (c: ResinColor) => void
  /** Accessible name, e.g. "Charm colour". */
  label: string
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const current = resin(value)

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const b = buttonRef.current?.getBoundingClientRect()
      const h = menuRef.current?.offsetHeight ?? 0
      const w = menuRef.current?.offsetWidth ?? 0
      if (!b) return
      const left = Math.max(EDGE_MARGIN, Math.min(b.right - w, window.innerWidth - w - EDGE_MARGIN))
      const below = window.innerHeight - b.bottom
      setPos(
        below >= h + MENU_GAP || below >= b.top
          ? { left, top: b.bottom + MENU_GAP }
          : { left, bottom: window.innerHeight - b.top + MENU_GAP },
      )
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
    // Close on a tap outside, or when keyboard focus moves somewhere else.
    const close = (e: Event) => {
      const t = e.target as Node
      if (!menuRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
    }
  }, [open])

  const shut = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`${label}: ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded-full border border-chrome bg-white/70 py-1 pr-3 pl-1 text-sm transition hover:bg-white aria-expanded:border-baby-400 aria-expanded:shadow-[0_0_0_3px_rgb(167_216_255/0.5)]"
      >
        <ResinSwatch color={current} className="size-6" />
        <span className="font-display font-semibold text-navy-700">{current.label}</span>
        <ChevronDown aria-hidden className="size-3.5 text-navy-500" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            // Escape closes the menu only, not the charm selection behind it.
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                shut()
              }
              // The menu lives at the end of <body>, so a real Tab would leave the editor.
              if (e.key === 'Tab') {
                e.preventDefault()
                shut()
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])]
                const i = items.indexOf(document.activeElement as HTMLButtonElement)
                const n = items.length
                const next = e.key === 'ArrowDown' ? (i + 1) % n : i < 0 ? n - 1 : (i - 1 + n) % n
                items[next]?.focus()
              }
            }}
            style={pos ?? { left: -9999, top: 0 }}
            className="y2k-glass fixed z-50 w-40 rounded-2xl p-1.5 shadow-xl"
          >
            {RESIN_COLORS.map((c) => {
              const on = c.id === value
              return (
                <button
                  key={c.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  onClick={() => {
                    onChange(c.id)
                    shut()
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-sm transition ${
                    on ? 'bg-baby-50' : 'hover:bg-baby-50'
                  }`}
                >
                  <ResinSwatch color={c} className="size-6" />
                  <span className="flex-1 font-display font-semibold text-navy-700">{c.label}</span>
                  {on && (
                    <span aria-hidden className="text-baby-500">
                      ✓
                    </span>
                  )}
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}
