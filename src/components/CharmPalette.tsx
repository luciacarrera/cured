import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { CHARMS } from '../three/charms'
import type { CharmType } from '../types'
import { CharmIcon } from './CharmIcon'

/** How far the pointer must move before a press becomes a drag (px). */
const DRAG_THRESHOLD = 8

interface Props {
  /** Tap / click to add at the centre of the nail. */
  onTapAdd: (type: CharmType) => void
  /** A charm is being dragged and the pointer is at this screen point. */
  onDragMove: (type: CharmType, clientX: number, clientY: number) => void
  /** The drag ended (let go) at this screen point. */
  onDrop: (type: CharmType, clientX: number, clientY: number) => void
  /** The drag was interrupted (e.g. by the system) without a drop. */
  onDragCancel: () => void
}

interface Drag {
  type: CharmType
  pointerId: number
  startX: number
  startY: number
  dragging: boolean
}

/**
 * Charms are dragged with pointer events for mouse, touch and pen alike, so the editor can
 * show the real 3D charm under the pointer (HTML5 drag-and-drop only allows a static image).
 */
export function CharmPalette({ onTapAdd, onDragMove, onDrop, onDragCancel }: Props) {
  const drag = useRef<Drag | null>(null)
  /**
   * Set right after a drag so the click that follows doesn't also add a charm. Cleared at the
   * next press too: iOS sends no click after a touch that moved, so it can't wait for one.
   */
  const suppressClick = useRef(false)

  // If the palette goes away mid-drag (e.g. Escape closes the panel), no pointerup reaches
  // it, so end the drag here or the floating charm and preview would stay on screen.
  const cancelRef = useRef(onDragCancel)
  cancelRef.current = onDragCancel
  useEffect(
    () => () => {
      if (drag.current?.dragging) cancelRef.current()
    },
    [],
  )

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, type: CharmType) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    suppressClick.current = false
    drag.current = { type, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, dragging: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    if (!d.dragging && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD) return
    d.dragging = true
    onDragMove(d.type, e.clientX, e.clientY)
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    if (d.dragging) {
      suppressClick.current = true
      onDrop(d.type, e.clientX, e.clientY)
    }
  }

  const onPointerCancel = () => {
    if (drag.current?.dragging) onDragCancel()
    drag.current = null
  }

  return (
    <div className="grid grid-cols-2 gap-2">
      {CHARMS.map((c) => (
        <button
          key={c.type}
          type="button"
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
          className="group no-touch-callout flex cursor-grab touch-none select-none flex-col items-center gap-1 y2k-glass rounded-2xl px-2 py-2 text-xs font-semibold text-navy-600 transition hover:-translate-y-0.5 hover:border-baby-400 hover:shadow-[0_0_0_3px_rgb(167_216_255_/_0.6)] active:cursor-grabbing"
          title={`Drag ${c.label} onto the nail (or tap to add)`}
          aria-label={`Add ${c.label} to the nail`}
        >
          <CharmIcon type={c.type} className="pointer-events-none h-9 w-9 transition motion-safe:group-hover:scale-110" />
          {c.label}
        </button>
      ))}
    </div>
  )
}
