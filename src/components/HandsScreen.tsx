import { useEffect, useRef, useState } from 'react'
import { FINGERS, lockedFingers, otherHandFinger, setFingers } from '../data/fingers'
import { useDesign } from '../store/designStore'
import { isMultiColor } from '../data/resinColors'
import { exportStl, type ExportMode } from '../three/exportStl'
import type { NailBase } from '../three/loadNail'
import type { SaveResult } from '../platform'
import type { FingerId, Hand } from '../types'
import { ArrowLeft, Check, ChevronDown, Copy, Download, Eraser, File, FileArchive, Plus, Replace, X, type LucideIcon } from 'lucide-react'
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
  /** In a one-nail set, the only nail that can be designed; the other nine are locked. */
  const only = useDesign((s) => s.activeSetId ? s.sets[s.activeSetId]?.only : undefined)
  const sizes = useDesign((s) => s.sizes)
  const nailColor = useDesign((s) => s.color)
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

  const fingers = setFingers({ only })
  const locked = lockedFingers({ only })
  const decorated = fingers.filter((f) => designs[f.id].length > 0).length
  const totalCharms = Object.values(designs).reduce((n, d) => n + d.length, 0)
  const multiColor = isMultiColor({ color: nailColor, designs })
  /** Multi-colour sets also offer a single combined STL, from a dropdown on the button. */
  const withMenu = multiColor && !pendingSave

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

  const onExport = async (mode: ExportMode) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      // While a file is waiting for a tap, only the main button shows, and it saves that file.
      const result = pendingSave
        ? await pendingSave()
        : await exportStl({ name: setName, color: nailColor, designs, sizes, scans, only }, mode)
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

  /** The download button, with its format menu for multi-colour sets. Disabled while copying. */
  const downloadButton = (compact: boolean) => (
    <div className="flex">
      <button
        type="button"
        onClick={() => onExport(multiColor ? 'by-color' : 'single')}
        // Busy uses aria-disabled, not disabled, so keyboard focus isn't dropped mid-export.
        disabled={!nail || copy !== null}
        aria-disabled={busy || undefined}
        className={`y2k-gloss flex min-h-11 flex-1 items-center justify-center gap-2 px-4 font-display text-sm font-semibold whitespace-nowrap disabled:opacity-50 aria-disabled:opacity-50 sm:min-h-12 sm:px-6 sm:text-base ${
          withMenu ? 'rounded-l-full pr-3 sm:pr-4' : 'rounded-full'
        }`}
      >
        <Download aria-hidden className="size-[18px] shrink-0 text-steel" />
        <span className="y2k-chrome-label">
          {busy ? 'Preparing…' : pendingSave ? 'Save file' : compact ? 'Download' : multiColor ? 'Download set (.zip)' : 'Download set'}
        </span>
      </button>
      {withMenu && <DownloadMenu disabled={!nail || copy !== null} busy={busy} up={compact} onPick={onExport} />}
    </div>
  )

  const progress = (
    <div className="flex items-center gap-2.5 px-1">
      <div aria-hidden className="flex min-w-0 flex-1 gap-[3px]">
        {fingers.map((f, i) => (
          <span key={f.id} className={`h-1.5 flex-1 rounded-full ${i < decorated ? 'bg-baby-500' : 'bg-navy-500/20'}`} />
        ))}
      </div>
      <span className="shrink-0 font-pixel text-xl leading-none text-navy-600 tabular-nums">
        {decorated}/{fingers.length} {fingers.length === 1 ? 'nail' : 'nails'}
      </span>
    </div>
  )

  const dockButton =
    'flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold text-navy-500 transition hover:bg-white/80 disabled:opacity-35 disabled:hover:bg-transparent sm:min-h-12 sm:px-5 sm:text-[15px]'
  const divider = <span aria-hidden className="mx-1 h-7 w-px shrink-0 bg-chrome" />

  return (
    <div className="relative flex h-full flex-col">
      <header className="flex items-end justify-between gap-4 px-4 pt-5 sm:px-8 sm:pt-7">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-display text-3xl leading-none font-bold tracking-wide sm:text-5xl">
            <span className="y2k-chrome-text" data-text="Cured">
              Cured
            </span>
            <span className="sparkle text-base sm:text-xl" aria-hidden>
              ✦
            </span>
          </p>
          <nav aria-label="Breadcrumb" className="mt-2.5 flex min-w-0 items-center gap-2 font-pixel text-xl leading-none text-navy-500 sm:mt-3">
            <button
              type="button"
              onClick={backToSets}
              className="-my-3 flex shrink-0 items-center gap-1 py-3 text-navy-600 underline underline-offset-4 transition hover:text-navy-700"
            >
              <ArrowLeft aria-hidden className="size-4 shrink-0" />
              Your sets
            </button>
            <span aria-hidden>/</span>
            <h1 aria-current="page" className="min-w-0 truncate text-navy-700">
              {setName}
            </h1>
          </nav>
        </div>
        <div className="hidden shrink-0 flex-col gap-2.5 sm:flex">
          {progress}
          {downloadButton(false)}
        </div>
      </header>
      <div className="px-4 pt-4 sm:hidden">{progress}</div>
      {error && <p className="px-4 pt-2 text-right text-sm text-rose-600 sm:px-8">{error}</p>}

      {copy ? (
        // On wider screens the step is spelled out in the dock instead.
        <p role="status" className="mt-6 text-center font-pixel text-xl text-navy-600 sm:hidden">
          {copyStep}
        </p>
      ) : (
        // On phones the in-drawing hint would be too small, so show it as text instead.
        <p className="mt-6 text-center font-pixel text-xl text-navy-500 sm:hidden">
          {only ? 'Tap your nail to design' : 'Tap a nail to design'}
        </p>
      )}

      <div className="min-h-[320px] w-full flex-1">
        <HandsIllustration
          designs={designs}
          nailColor={nailColor}
          nail={nail}
          scans={scans}
          onSelect={onNailTap}
          onLongPress={only ? undefined : onLongPress}
          onHandLongPress={only ? undefined : onHandLongPress}
          disabledFingers={locked}
          onHandSelect={copy && !copy.source ? onHandTap : undefined}
          copy={copy ?? undefined}
          hint={copy ? undefined : [only ? 'Tap your nail' : 'Tap a nail', 'to design']}
        />
      </div>

      {/* Everything that changes the set, in one dock within thumb reach. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-4 pb-4 sm:pb-7">
        <div className="y2k-glass pointer-events-auto flex w-full items-center gap-0.5 rounded-full p-1.5 sm:w-auto sm:gap-1">
          {copy ? (
            <>
              <button type="button" onClick={() => setCopy(null)} className={dockButton}>
                <X aria-hidden className="size-5" />
                Cancel
              </button>
              <span className="hidden sm:contents">{divider}</span>
              <p role="status" className="hidden items-center gap-2.5 px-3 font-pixel text-xl leading-none whitespace-nowrap text-navy-700 sm:flex">
                <span className="rounded-full bg-baby-100 px-2.5 py-1 font-sans text-xs font-bold text-navy-600">
                  Step {copy.source ? 2 : 1} of 2
                </span>
                {copyStep}
              </p>
              <button
                type="button"
                onClick={openCopyConfirm}
                disabled={!copy.source || copy.targets.length === 0}
                className="y2k-gloss ml-auto flex min-h-11 items-center gap-2 rounded-full px-5 font-display text-sm font-semibold whitespace-nowrap disabled:opacity-50 sm:ml-0 sm:min-h-12 sm:px-6 sm:text-base"
              >
                <Check aria-hidden className="size-[18px] text-steel" />
                <span className="y2k-chrome-label">
                  {copy.targets.length > 0 ? `Copy to ${nailCount(copy.targets.length)}` : 'Copy'}
                </span>
              </button>
            </>
          ) : (
            <>
              <HistoryButtons />
              {divider}
              {/* A one-nail set has nowhere to copy a design to. */}
              {!only && (
                <button
                  type="button"
                  onClick={() => startCopy(null)}
                  disabled={totalCharms === 0}
                  aria-label="Copy design"
                  className={dockButton}
                >
                  <Copy aria-hidden className="size-5" />
                  <span className="hidden sm:inline">Copy design</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                disabled={totalCharms === 0}
                aria-label="Reset all nails"
                className={`${dockButton} text-rose-800`}
              >
                <Eraser aria-hidden className="size-5" />
                <span className="hidden sm:inline">Reset</span>
              </button>
              <div className="ml-auto sm:hidden">{downloadButton(true)}</div>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Reset all nails?"
        message={`This removes ${totalCharms === 1 ? 'the 1 charm' : `all ${totalCharms} charms`}${only ? ' from your nail' : ' from all ten nails'}.`}
        confirmLabel="Reset"
        confirmIcon={Eraser}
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
        confirmIcon={occupied > 0 ? Replace : Copy}
        secondaryLabel={occupied > 0 ? 'Add' : undefined}
        secondaryIcon={Plus}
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
        confirmIcon={Copy}
        onConfirm={finishHandCopy}
        onCancel={() => setHandFrom(null)}
      >
        <FlipToggle checked={flipHand} onChange={setFlipHand} />
      </ConfirmDialog>
    </div>
  )
}

const DOWNLOADS: { mode: ExportMode; label: string; detail: string; icon: LucideIcon }[] = [
  { mode: 'by-color', label: 'By colour (.zip)', detail: 'One STL per resin', icon: FileArchive },
  { mode: 'single', label: 'Single STL', detail: 'Every colour in one file', icon: File },
]

/** The chevron half of the download button: pick the zip or one combined STL. */
function DownloadMenu({
  disabled,
  busy,
  up = false,
  onPick,
}: {
  disabled: boolean
  /** Open the menu above the button (it sits in the bottom dock on phones). */
  up?: boolean
  /** An export is running: the toggle stays focusable but does nothing. */
  busy: boolean
  onPick: (mode: ExportMode) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  /** Close and hand keyboard focus back to the chevron button. */
  const shut = () => {
    setOpen(false)
    toggleRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      toggleRef.current?.focus()
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        ref={toggleRef}
        type="button"
        aria-label="More download options"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        aria-disabled={busy || undefined}
        onClick={() => !busy && setOpen((o) => !o)}
        className="y2k-gloss -ml-px flex h-full items-center rounded-r-full border-l-baby-400/60 pr-3.5 pl-2.5 disabled:opacity-50 aria-disabled:opacity-50 sm:pr-4 sm:pl-3"
      >
        <ChevronDown aria-hidden className="size-4 text-steel" />
      </button>
      {open && (
        <div role="menu" className={`y2k-glass absolute right-0 z-30 w-56 ${up ? 'bottom-full mb-2' : 'top-full mt-2'} rounded-2xl p-1.5 shadow-xl`}>
          {DOWNLOADS.map((d) => (
            <button
              key={d.mode}
              type="button"
              role="menuitem"
              onClick={() => {
                shut()
                onPick(d.mode)
              }}
              className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left transition hover:bg-baby-50"
            >
              <d.icon aria-hidden className="mt-0.5 size-4 shrink-0 text-navy-600" />
              <span>
                <span className="block font-display text-sm font-semibold text-navy-700">{d.label}</span>
                <span className="block text-xs text-navy-500">{d.detail}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
