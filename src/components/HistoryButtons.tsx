import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Redo2, Undo2 } from 'lucide-react'
import { useUndoShortcuts } from '../hooks/useUndoShortcuts'
import { useDesign } from '../store/designStore'

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = IS_MAC ? '⌘' : 'Ctrl+'

const button =
  'grid min-h-11 min-w-11 place-items-center rounded-full text-navy-500 transition hover:bg-white/70 disabled:opacity-35 disabled:hover:bg-transparent'

/**
 * Undo and redo for the open set, shared by the hands screen and the editor. Also listens
 * for the keyboard shortcuts and the two-finger swipes, and briefly says what a
 * shortcut did, since nothing on screen was pressed.
 */
export function HistoryButtons() {
  const canUndo = useDesign((s) => s.past.length > 0)
  const canRedo = useDesign((s) => s.future.length > 0)
  const undo = useDesign((s) => s.undo)
  const redo = useDesign((s) => s.redo)

  const [toast, setToast] = useState<{ text: string; key: number } | null>(null)
  const onShortcut = useCallback(
    (what: 'undo' | 'redo') => setToast({ text: what === 'undo' ? 'Undone' : 'Redone', key: Date.now() }),
    [],
  )
  useUndoShortcuts(onShortcut)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 1200)
    return () => clearTimeout(t)
  }, [toast])

  return (
    <div className="flex items-center">
      <button type="button" onClick={undo} disabled={!canUndo} className={button}
        aria-label="Undo" title={`Undo (${MOD}Z)`}>
        <Undo2 aria-hidden className="size-5" strokeWidth={2.2} />
      </button>
      <button type="button" onClick={redo} disabled={!canRedo} className={button}
        aria-label="Redo" title={`Redo (${IS_MAC ? '⇧⌘Z' : 'Ctrl+Y'})`}>
        <Redo2 aria-hidden className="size-5" strokeWidth={2.2} />
      </button>
      {/* Portalled to the body: inside a blurred glass dock (backdrop-filter), `fixed`
          would be measured from the dock instead of the screen. */}
      {createPortal(
        <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-6 z-40 flex justify-center">
          {toast && (
            <div key={toast.key} className="rounded-full bg-navy-700/90 px-4 py-2 text-sm text-white">
              {toast.text}
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  )
}
