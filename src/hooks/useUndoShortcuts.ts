import { useEffect } from 'react'
import { batchOpen, useDesign } from '../store/designStore'
import { viewSnapshot } from '../three/viewRegistry'

/**
 * A two-finger swipe: both fingers travel at least SWIPE_MIN_PX the same way across the
 * screen, mostly sideways, within SWIPE_MS. Left undoes, right redoes.
 */
const SWIPE_MS = 700
const SWIPE_MIN_PX = 80

/**
 * Undo and redo from the keyboard (Ctrl/⌘+Z, Shift+Ctrl/⌘+Z, Ctrl+Y) and by touch: a
 * two-finger swipe left undoes, right redoes. `onDone` hears which one happened.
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

    // Touch: where every finger of the current touch went down, from the first down to the
    // last up. A swipe is judged by where each finger lifts, not by the moves in between:
    // while the 3D view holds the pointer, Safari can report moves at a wrong spot.
    const touches = new Map<number, { x: number; y: number }>()
    let most = 0
    let startedAt = 0
    /** The browser took the touch over (page zoom or scroll): not ours, whatever it looks like. */
    let cancelled = false
    /** How far each finger travelled, from where it landed to where it lifted. */
    let travel: { dx: number; dy: number }[] = []
    /** A click the browser fires at the end of a swipe mustn't also tap a nail. */
    let swallowUntil = 0

    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return
      if (touches.size === 0) {
        // Before the 3D view moves for these fingers: put back if they turn out to be a swipe.
        viewSnapshot.take?.()
        most = 0
        startedAt = e.timeStamp
        cancelled = false
        travel = []
      }
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      most = Math.max(most, touches.size)
    }
    const up = (e: PointerEvent) => {
      const at = touches.get(e.pointerId)
      if (!at) return
      touches.delete(e.pointerId)
      travel.push({ dx: e.clientX - at.x, dy: e.clientY - at.y })
      if (touches.size > 0) return
      // Two fingers swept together, mostly sideways: left undoes, right redoes.
      const swipe = !cancelled && most === 2 && travel.length === 2 && e.timeStamp - startedAt <= SWIPE_MS &&
        travel.every((t) => Math.abs(t.dx) >= SWIPE_MIN_PX && Math.abs(t.dx) > 1.5 * Math.abs(t.dy)) &&
        Math.sign(travel[0].dx) === Math.sign(travel[1].dx)
        ? (travel[0].dx < 0 ? 'undo' : 'redo')
        : null
      if (!swipe || document.querySelector('dialog[open]')) return
      swallowUntil = e.timeStamp + 400
      // The fingers may have moved the view (rotate view): put it back where it was.
      viewSnapshot.restore?.()
      run(swipe)
    }
    // The browser cancels the touch when it takes it over for a page zoom or scroll.
    const cancel = (e: PointerEvent) => {
      if (touches.delete(e.pointerId)) cancelled = true
    }
    const click = (e: MouseEvent) => {
      if (e.timeStamp > swallowUntil) return
      e.preventDefault()
      e.stopPropagation()
    }

    // Capture phase, so the swipe is seen before the 3D view handles the same fingers.
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('click', click, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('click', click, true)
    }
  }, [onDone])
}
