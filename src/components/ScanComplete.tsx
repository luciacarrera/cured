import type { FingerInfo } from '../data/fingers'
import { HAND_ART } from '../data/handArt'
import { Paintbrush, RotateCcw } from 'lucide-react'

interface Props {
  /** The set's nails, in scan order: all ten, or just one. */
  fingers: FingerInfo[]
  onRedoLast: () => void
  onDone: () => void
}

/** Shown after the last scan, so a bad last photo can still be redone before designing. */
export function ScanComplete({ fingers, onRedoLast, onDone }: Props) {
  const last = fingers[fingers.length - 1]
  const title = fingers.length === 1 ? `${last.label} scanned` : `All ${fingers.length} nails scanned`
  return (
    <main className="flex min-h-full flex-col items-center justify-center px-6 py-8 text-center">
      <div className="y2k-glass w-full max-w-md overflow-hidden rounded-[2rem] px-6 pt-8 pb-6">
        <h2 className="font-display text-3xl font-bold tracking-wide">
          <span className="y2k-chrome-text" data-text={title}>
            {title}
          </span>
        </h2>
        <div className="mx-auto mt-4 flex max-w-xs gap-1" aria-hidden>
          {fingers.map((f) => (
            <span key={f.id} className="h-2.5 flex-1 rounded-[3px] bg-baby-400 shadow-[inset_0_1px_0_rgb(255_255_255/0.7)]" />
          ))}
        </div>
        <img src={HAND_ART.url} alt="" className="mx-auto mt-5 w-full max-w-xs opacity-90" />
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={onRedoLast}
            className="inline-flex items-center gap-2 rounded-full border border-chrome bg-white/60 px-5 py-3 font-display text-sm font-medium text-navy-500 transition hover:bg-white"
          >
            <RotateCcw aria-hidden className="size-4 shrink-0" />
            Redo {last.label.toLowerCase()}
          </button>
          <button
            type="button"
            autoFocus
            onClick={onDone}
            className="y2k-gloss inline-flex items-center gap-2 rounded-full px-7 py-3 font-display text-base font-semibold"
          >
            <Paintbrush aria-hidden className="size-5 shrink-0 text-steel" />
            <span className="y2k-chrome-label">Start designing</span>
          </button>
        </div>
      </div>
    </main>
  )
}
