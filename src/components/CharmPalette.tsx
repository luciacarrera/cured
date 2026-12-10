import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { CHARMS } from '../three/charms'
import type { CharmType } from '../types'
import { CharmIcon } from './CharmIcon'

export const CHARM_MIME = 'application/x-cured-charm'

/** How far a finger must move before a press becomes a drag (px). */
const DRAG_THRESHOLD = 8

interface Props {
  /** Tap / click to add at the centre of the nail. */
  onTapAdd: (type: CharmType) => void
  /** A touch / pen drag ended at this screen point. */
  onDropAt: (type: CharmType, clientX: number, clientY: number) => void
}

interface TouchDrag {
  type: CharmType
  pointerId: number
  startX: number
  startY: number
  dragging: boolean
}

/**
 * Mouse: native HTML5 drag-and-drop (as before). Touch and pen (iPad): a pointer-based
 * drag with a floating charm under the finger, since HTML5 drag is unreliable on touch.
 */
export function CharmPalette({ onTapAdd, onDropAt }: Props) {
  const touch = useRef<TouchDrag | null>(null)
  /** Set right after a touch drag so the click that follows doesn't also add a charm. */
  const suppressClick = useRef(false)
  const [ghost, setGhost] = useState<{ type: CharmType; x: number; y: number } | null>(null)

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, type: CharmType) => {
    if (e.pointerType === 'mouse') return
    touch.current = { type, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, dragging: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const t = touch.current
    if (!t || t.pointerId !== e.pointerId) return
    if (!t.dragging && Math.hypot(e.clientX - t.startX, e.clientY - t.startY) < DRAG_THRESHOLD) return
    t.dragging = true
    setGhost({ type: t.type, x: e.clientX, y: e.clientY })
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const t = touch.current
    if (!t || t.pointerId !== e.pointerId) return
    touch.current = null
    setGhost(null)
    if (t.dragging) {
      suppressClick.current = true
      onDropAt(t.type, e.clientX, e.clientY)
    }
  }

  const onPointerCancel = () => {
    touch.current = null
    setGhost(null)
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        {CHARMS.map((c) => (
          <button
            key={c.type}
            type="button"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(CHARM_MIME, c.type)
              e.dataTransfer.effectAllowed = 'copy'
            }}
            onPointerDown={(e) => onPointerDown(e, c.type)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onClick={() => {
              if (suppressClick.current) {
                suppressClick.current = false
                return
              }
              onTapAdd(c.type)
            }}
            className="group no-touch-callout flex cursor-grab touch-none flex-col items-center gap-1 y2k-glass rounded-2xl px-2 py-2 text-xs font-semibold text-navy-600 transition hover:-translate-y-0.5 hover:border-baby-400 hover:shadow-[0_0_0_3px_rgb(167_216_255_/_0.6)] active:cursor-grabbing"
            title={`Drag ${c.label} onto the nail (or tap to add)`}
            aria-label={`Add ${c.label} to the nail`}
          >
            <CharmIcon type={c.type} className="pointer-events-none h-9 w-9 transition motion-safe:group-hover:scale-110" />
            {c.label}
          </button>
        ))}
      </div>
      {/* Portalled: the glass panel's backdrop-filter would otherwise offset `fixed`. */}
      {ghost &&
        createPortal(
        <div
          aria-hidden
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_6px_12px_rgb(27_42_74/0.35)]"
          style={{ left: ghost.x, top: ghost.y }}
        >
          <CharmIcon type={ghost.type} className="h-14 w-14" />
        </div>,
          document.body,
        )}
    </>
  )
}
