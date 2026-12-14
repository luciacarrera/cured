import { useEffect } from 'react'
import { batchOpen, useDesign } from '../store/designStore'

/** A multi-finger tap: every finger down and up within this long, none moving further than TAP_SLOP_PX. */
const TAP_MS = 300
const TAP_SLOP_PX = 10

/**
 * Undo and redo from the keyboard (Ctrl/⌘+Z, Shift+Ctrl/⌘+Z, Ctrl+Y) and by touch
 * (two-finger tap undoes, three-finger tap redoes). `onDone` hears which one happened.
 */
export function useUndoShortcuts(onDone?: (what: 'undo' | 'redo') => void) {
  useEffect(() => {
    const run = (what: 'undo' | 'redo') => {
      const { past, future, undo, redo } = useDesign.getState()
      if (what === 'undo' ? past.length === 0 && !batchOpen() : future.length === 0 && !batchOpen()) return
      if (what === 'undo') undo()
      else redo()
      onDone?.(what)
    }

    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      const what = key === 'z' ? (e.shiftKey ? 'redo' : 'undo') : key === 'y' && !e.shiftKey ? 'redo' : null
      if (!what) return
      const t = e.target
      // Text fields keep their own undo; a modal dialog owns the keyboard while it's open.
      if (t instanceof HTMLElement && (t.isContentEditable || (t instanceof HTMLInputElement && t.type !== 'range') || t instanceof HTMLTextAreaElement)) return
      if (document.querySelector('dialog[open]')) return
      e.preventDefault()
      // Not halfway through a drag: the rest of the drag would land after the undo.
      if (batchOpen()) return
      run(what)
    }

    // Touch: remember every finger of the current touch, from the first down to the last up.
    const touches = new Map<number, { x: number; y: number }>()
    let most = 0
    let startedAt = 0
    let moved = false
    /** Clicks the browser fires at the end of a multi-finger tap mustn't also tap a nail. */
    let swallowUntil = 0

    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return
      if (touches.size === 0) {
        most = 0
        startedAt = e.timeStamp
        moved = false
      }
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      most = Math.max(most, touches.size)
    }
    const move = (e: PointerEvent) => {
      const at = touches.get(e.pointerId)
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > TAP_SLOP_PX) moved = true
    }
    const up = (e: PointerEvent) => {
      if (!touches.delete(e.pointerId) || touches.size > 0) return
      if (moved || most < 2 || most > 3 || e.timeStamp - startedAt > TAP_MS) return
      if (document.querySelector('dialog[open]')) return
      swallowUntil = e.timeStamp + 400
      run(most === 2 ? 'undo' : 'redo')
    }
    // The browser cancels the touch when it takes it over for a page zoom or scroll: that
    // was never a tap, even if it was quick and barely moved.
    const cancel = (e: PointerEvent) => {
      if (touches.delete(e.pointerId)) moved = true
    }
    const click = (e: MouseEvent) => {
      if (e.timeStamp > swallowUntil) return
      e.preventDefault()
      e.stopPropagation()
    }

    // Capture phase, so the tap is seen before the 3D view ends its pinch for the same fingers.
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('click', click, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('click', click, true)
    }
  }, [onDone])
}
