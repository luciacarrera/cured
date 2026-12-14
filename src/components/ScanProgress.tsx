import { fingerInfo, type FingerInfo } from '../data/fingers'
import type { FingerId } from '../types'
import { HandsMiniIcon } from './HandsMiniIcon'

interface Props {
  finger: FingerId
  /** The set's nails, in scan order: all ten, or just one. */
  fingers: FingerInfo[]
  scanned: number
  /** Scan the previous nail again; offered once at least one nail is scanned. */
  onRedo: () => void
}

/** Which nail is being scanned, and how far through its nails the set is. */
export function ScanProgress({ finger, fingers, scanned, onRedo }: Props) {
  const current = scanned + 1
  const previous = scanned > 0 ? fingers[scanned - 1] : undefined
  return (
    <div className="mx-auto w-full max-w-xl px-5 pb-3">
      <div className="flex items-center gap-3">
        <HandsMiniIcon active={finger} decorative className="h-11 w-auto shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate font-display text-xl font-semibold text-navy-700">{fingerInfo(finger).label}</p>
            <p className="font-pixel text-lg leading-none text-navy-500 tabular-nums">
              Nail {current} of {fingers.length}
            </p>
          </div>
          <div
            role="progressbar"
            aria-label="Nails scanned"
            aria-valuemin={0}
            aria-valuemax={fingers.length}
            aria-valuenow={scanned}
            className="mt-1.5 flex gap-1"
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
      </div>
      {previous && (
        <button
          type="button"
          onClick={onRedo}
          className="mt-1 ml-14 text-sm text-navy-500 underline underline-offset-2 hover:text-navy-700"
        >
          Redo {previous.label.toLowerCase()}
        </button>
      )}
    </div>
  )
}
