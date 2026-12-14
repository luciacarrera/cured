import { useEffect, useState } from 'react'
import { FINGERS, otherHandFinger } from '../data/fingers'
import { useDesign } from '../store/designStore'
import { exportStl, stlFileName } from '../three/exportStl'
import type { NailBase } from '../three/loadNail'
import type { SaveResult } from '../platform'
import type { FingerId, Hand } from '../types'
import { ConfirmDialog } from './ConfirmDialog'
import { HistoryButtons } from './HistoryButtons'
import { FlipToggle } from './FlipToggle'
import { HandsIllustration } from './HandsIllustration'

/** Copy mode: the nail being copied (once picked) and the nails picked to receive it. */
interface CopyPick {
  source: FingerId | null
  targets: FingerId[]
}

const other = (hand: Hand): Hand => (hand === 'left' ? 'right' : 'left')
const nailCount = (n: number) => (n === 1 ? '1 nail' : `${n} nails`)

export function HandsScreen({ nail }: { nail: NailBase | null }) {
  const designs = useDesign((s) => s.designs)
  const scans = useDesign((s) => s.activeSetId ? s.sets[s.activeSetId]?.scans : undefined)
  const sizes = useDesign((s) => s.sizes)
  const openFinger = useDesign((s) => s.openFinger)
  const clearAll = useDesign((s) => s.clearAll)
  const copyDesign = useDesign((s) => s.copyDesign)
  const beginBatch = useDesign((s) => s.beginBatch)
  const endBatch = useDesign((s) => s.endBatch)
  const backToSets = useDesign((s) => s.backToSets)
  const setName = useDesign((s) => (s.activeSetId ? s.sets[s.activeSetId]?.name : undefined) ?? 'Untitled set')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  /** iPad only: the file is ready but Safari wants a fresh tap to open the share sheet. */
  const [pendingSave, setPendingSave] = useState<(() => Promise<SaveResult>) | null>(null)

  const [copy, setCopy] = useState<CopyPick | null>(null)
  const [confirmCopy, setConfirmCopy] = useState(false)
  const [flipCopy, setFlipCopy] = useState(false)
  /** The hand being copied onto the other one, while that confirmation is open. */
  const [handFrom, setHandFrom] = useState<Hand | null>(null)
  const [flipHand, setFlipHand] = useState(true)

  const decorated = Object.values(designs).filter((d) => d.length > 0).length
  const totalCharms = Object.values(designs).reduce((n, d) => n + d.length, 0)
  const has = (id: FingerId) => designs[id].length > 0
  const handCharms = (hand: Hand) =>
    FINGERS.filter((f) => f.hand === hand).reduce((n, f) => n + designs[f.id].length, 0)

  // Escape leaves copy mode (dialogs handle their own Escape).
  useEffect(() => {
    if (!copy) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setCopy(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [copy])

  const onExport = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = pendingSave ? await pendingSave() : await exportStl(designs, sizes, stlFileName(setName), scans)
      setPendingSave(result.status === 'needs-tap' ? () => result.retry : null)
    } catch (e) {
      setPendingSave(null)
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // --- Copy a nail -----------------------------------------------------------

  const startCopy = (source: FingerId | null) => setCopy({ source, targets: [] })

  const onNailTap = (id: FingerId) => {
    if (!copy) return openFinger(id)
    if (!copy.source) {
      if (has(id)) startCopy(id)
      return
    }
    // Tapping the source again goes back to choosing which nail to copy.
    if (id === copy.source) return startCopy(null)
    setCopy({
      ...copy,
      targets: copy.targets.includes(id) ? copy.targets.filter((t) => t !== id) : [...copy.targets, id],
    })
  }

  const onLongPress = (id: FingerId) => {
    if (has(id)) startCopy(id)
  }

  const openCopyConfirm = () => {
    setFlipCopy(false)
    setConfirmCopy(true)
  }

  /** Copy mode, step 1: a hand was tapped instead of a nail. */
  const onHandTap = (hand: Hand) => {
    if (handCharms(hand) > 0) openHandCopy(hand)
  }

  const finishCopy = (mode: 'replace' | 'add') => {
    if (copy?.source) copyDesign(copy.source, copy.targets, { flip: flipCopy, mode })
    setConfirmCopy(false)
    setCopy(null)
  }

  const copyStep = copy?.source ? 'Tap nails to copy onto' : 'Tap a nail or hand to copy'
  const occupied = copy?.targets.filter(has).length ?? 0

  // --- Copy a whole hand onto the other --------------------------------------

  /** Fingers that will change: those with charms on the source hand. */
  const handFingers = (from: Hand) => FINGERS.filter((f) => f.hand === from && has(f.id))
  const handOverwrites = (from: Hand) =>
    handFingers(from).filter((f) => has(otherHandFinger(f.id))).length

  const openHandCopy = (from: Hand) => {
    setFlipHand(true)
    setHandFrom(from)
  }

  /** Long-press on a hand: shortcut to copying it. */
  const onHandLongPress = (hand: Hand) => {
    if (handCharms(hand) > 0) openHandCopy(hand)
  }

  const finishHandCopy = () => {
    if (handFrom) {
      // One undo step for the whole hand.
      beginBatch('hand-copy')
      for (const f of handFingers(handFrom)) {
        copyDesign(f.id, [otherHandFinger(f.id)], { flip: flipHand, mode: 'replace' })
      }
      endBatch('hand-copy')
    }
    setHandFrom(null)
    setCopy(null)
  }

  const handMessage = (from: Hand) => {
    const n = handOverwrites(from)
    return `Onto the ${other(from)} hand.` + (n > 0 ? ` Replaces ${n === 1 ? '1 nail' : `${n} nails`}.` : '')
  }

  // ---------------------------------------------------------------------------

  const quietButton = 'rounded-full px-3 py-2.5 text-sm text-navy-500 transition hover:bg-white/70 sm:px-4 sm:py-3'

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-start justify-between gap-4 px-4 pt-5 sm:px-6 sm:pt-6">
        <div className="min-w-0">
          <button
            type="button"
            onClick={backToSets}
            className="-ml-2 mb-1 rounded-full px-2 py-1 font-pixel text-xl leading-none text-navy-500 transition hover:bg-white/70"
          >
            ‹ Your sets
          </button>
          <h1 className="flex min-w-0 items-center gap-2 font-display text-2xl leading-tight font-bold tracking-wide sm:text-5xl sm:leading-none">
            <span className="y2k-chrome-text" data-text={setName}>
              {setName}
            </span>
            <span className="sparkle text-xl" aria-hidden>
              ✦
            </span>
          </h1>
          <p className="mt-1.5 font-pixel text-xl text-navy-500 tabular-nums">{decorated}/10 nails done</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {copy ? (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setCopy(null)} className={quietButton}>
                Cancel
              </button>
              <button
                type="button"
                onClick={openCopyConfirm}
                disabled={!copy.source || copy.targets.length === 0}
                className="y2k-gloss rounded-full px-4 py-2.5 font-display text-sm font-semibold whitespace-nowrap disabled:opacity-50 sm:px-6 sm:py-3 sm:text-base"
              >
                <span className="y2k-chrome-label">
                  {copy.targets.length > 0 ? `Copy to ${nailCount(copy.targets.length)}` : 'Copy'}
                </span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-1">
              <HistoryButtons />
              {totalCharms > 0 && (
                <>
                  <button type="button" onClick={() => setConfirmReset(true)} className={quietButton}>
                    Reset
                  </button>
                  <button type="button" onClick={() => startCopy(null)} className={quietButton}>
                    Copy design
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onExport}
                disabled={busy || !nail}
                className="y2k-gloss rounded-full px-4 py-2.5 font-display text-sm font-semibold whitespace-nowrap disabled:opacity-50 sm:px-6 sm:py-3 sm:text-base"
              >
                <span className="y2k-chrome-label">{busy ? 'Preparing…' : pendingSave ? 'Save file' : 'Download set'}</span>
              </button>
            </div>
          )}
          {error && <p className="max-w-xs text-right text-sm text-rose-600">{error}</p>}
        </div>
      </header>

      {copy ? (
        <p role="status" className="mt-6 text-center font-pixel text-xl text-navy-600">
          {copyStep}
        </p>
      ) : (
        // On phones the in-drawing hint would be too small, so show it as text instead.
        <p className="mt-6 text-center font-pixel text-xl text-navy-500 sm:hidden">Tap a nail to design</p>
      )}

      <div className="min-h-[320px] w-full flex-1">
        <HandsIllustration
          designs={designs}
          nail={nail}
          onSelect={onNailTap}
          onLongPress={onLongPress}
          onHandLongPress={onHandLongPress}
          onHandSelect={copy && !copy.source ? onHandTap : undefined}
          copy={copy ?? undefined}
          hint={copy ? undefined : ['Tap a nail', 'to design']}
        />
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Reset all nails?"
        message={`This removes ${totalCharms === 1 ? 'the 1 charm' : `all ${totalCharms} charms`} from all ten nails.`}
        confirmLabel="Reset"
        onConfirm={() => {
          clearAll()
          setConfirmReset(false)
        }}
        onCancel={() => setConfirmReset(false)}
      />

      <ConfirmDialog
        open={confirmCopy}
        title="Copy design"
        message={occupied > 0 ? `${occupied === 1 ? '1 nail already has' : `${occupied} nails already have`} charms.` : undefined}
        tone={occupied > 0 ? 'danger' : 'default'}
        confirmLabel={occupied > 0 ? 'Replace' : 'Copy'}
        secondaryLabel={occupied > 0 ? 'Add' : undefined}
        onSecondary={() => finishCopy('add')}
        onConfirm={() => finishCopy('replace')}
        onCancel={() => setConfirmCopy(false)}
      >
        <FlipToggle checked={flipCopy} onChange={setFlipCopy} />
      </ConfirmDialog>

      <ConfirmDialog
        open={handFrom !== null}
        title={handFrom ? `Copy ${handFrom} hand` : ''}
        message={handFrom ? handMessage(handFrom) : undefined}
        tone={handFrom && handOverwrites(handFrom) > 0 ? 'danger' : 'default'}
        confirmLabel="Copy"
        onConfirm={finishHandCopy}
        onCancel={() => setHandFrom(null)}
      >
        <FlipToggle checked={flipHand} onChange={setFlipHand} />
      </ConfirmDialog>
    </div>
  )
}
