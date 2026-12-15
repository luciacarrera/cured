import type { FingerInfo } from '../data/fingers'
import { RotateCcw } from 'lucide-react'

interface Props {
  /** The set's nails, in scan order: all ten, or just one. */
  fingers: FingerInfo[]
  scanned: number
  /** Scan the previous nail again; offered once at least one nail is scanned. */
  onRedo: () => void
  className?: string
}

/** How far through its nails the set is, for the scanner's header. */
export function ScanProgress({ fingers, scanned, onRedo, className = 'w-64' }: Props) {
  const current = Math.min(scanned + 1, fingers.length)
  return (
    <div className={`flex shrink-0 flex-col gap-1.5 ${className}`}>
      <div className="flex items-baseline justify-between gap-3">
        {scanned > 0 ? (
          <button
            type="button"
            onClick={onRedo}
            className="inline-flex items-center gap-1.5 text-sm text-navy-500 underline underline-offset-2 hover:text-navy-700"
          >
            <RotateCcw aria-hidden className="size-4 shrink-0" />
            Redo previous finger
          </button>
        ) : <span />}
        <p className="font-pixel text-xl leading-none text-navy-500 tabular-nums">
          {current}/{fingers.length} {fingers.length === 1 ? 'nail' : 'nails'}
        </p>
      </div>
      <div
        role="progressbar"
        aria-label="Nails scanned"
        aria-valuemin={0}
        aria-valuemax={fingers.length}
        aria-valuenow={scanned}
        className="flex gap-1"
      >
        {fingers.map((f, i) => (
          <span
            key={f.id}
            className={`h-2.5 flex-1 rounded-[3px] transition-colors ${
              i < scanned
                ? 'bg-baby-400 shadow-[inset_0_1px_0_rgb(255_255_255/0.7)]'
                : i === scanned
                  ? 'bg-baby-200 ring-2 ring-baby-400/70'
                  : 'bg-navy-400/15'
            }`}
          />
        ))}
      </div>
    </div>
  )
}
