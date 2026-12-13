import { useEffect, useRef, useState } from 'react'
import { useDesign } from '../store/designStore'
import { isMultiColor } from '../data/resinColors'
import { exportStl, type ExportMode } from '../three/exportStl'
import type { NailBase } from '../three/loadNail'
import type { SaveResult } from '../platform'
import { ConfirmDialog } from './ConfirmDialog'
import { HandsIllustration } from './HandsIllustration'

export function HandsScreen({ nail }: { nail: NailBase | null }) {
  const designs = useDesign((s) => s.designs)
  const sizes = useDesign((s) => s.sizes)
  const nailColor = useDesign((s) => s.color)
  const openFinger = useDesign((s) => s.openFinger)
  const clearAll = useDesign((s) => s.clearAll)
  const backToSets = useDesign((s) => s.backToSets)
  const setName = useDesign((s) => (s.activeSetId ? s.sets[s.activeSetId]?.name : undefined) ?? 'Untitled set')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  /** iPad only: the file is ready but Safari wants a fresh tap to open the share sheet. */
  const [pendingSave, setPendingSave] = useState<(() => Promise<SaveResult>) | null>(null)

  const decorated = Object.values(designs).filter((d) => d.length > 0).length
  const totalCharms = Object.values(designs).reduce((n, d) => n + d.length, 0)
  const multiColor = isMultiColor({ color: nailColor, designs })
  /** Multi-colour sets also offer a single combined STL, from a dropdown on the button. */
  const withMenu = multiColor && !pendingSave

  const onExport = async (mode: ExportMode) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      // While a file is waiting for a tap, only the main button shows, and it saves that file.
      const result = pendingSave
        ? await pendingSave()
          : await exportStl({ name: setName, color: nailColor, designs, sizes }, mode)
      setPendingSave(result.status === 'needs-tap' ? () => result.retry : null)
    } catch (e) {
      setPendingSave(null)
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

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
          <div className="flex items-center gap-1">
            {totalCharms > 0 && (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="rounded-full px-3 py-2.5 text-sm text-navy-500 transition hover:bg-white/70 sm:px-4 sm:py-3"
              >
                Reset
              </button>
            )}
            <div className="flex">
              <button
                type="button"
                onClick={() => onExport(multiColor ? 'by-color' : 'single')}
                // Busy uses aria-disabled, not disabled, so keyboard focus isn't dropped mid-export.
                disabled={!nail}
                aria-disabled={busy || undefined}
                className={`y2k-gloss px-4 py-2.5 font-display text-sm font-semibold whitespace-nowrap disabled:opacity-50 aria-disabled:opacity-50 sm:px-6 sm:py-3 sm:text-base ${
                  withMenu ? 'rounded-l-full pr-3 sm:pr-4' : 'rounded-full'
                }`}
              >
                <span className="y2k-chrome-label">
                  {busy ? 'Preparing…' : pendingSave ? 'Save file' : multiColor ? 'Download set (.zip)' : 'Download set'}
                </span>
              </button>
              {withMenu && (
                <DownloadMenu disabled={!nail} busy={busy} onPick={onExport} />
              )}
            </div>
          </div>
          {error && <p className="max-w-xs text-right text-sm text-rose-600">{error}</p>}
        </div>
      </header>

      {/* On phones the in-drawing hint would be too small, so show it as text instead. */}
      <p className="mt-6 text-center font-pixel text-xl text-navy-500 sm:hidden">Tap a nail to design</p>

      <div className="min-h-[320px] w-full flex-1">
        <HandsIllustration designs={designs} nailColor={nailColor} nail={nail} onSelect={openFinger} hint={['Tap a nail', 'to design']} />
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
    </div>
  )
}

const DOWNLOADS: { mode: ExportMode; label: string; detail: string }[] = [
  { mode: 'by-color', label: 'By colour (.zip)', detail: 'One STL per resin' },
  { mode: 'single', label: 'Single STL', detail: 'Every colour in one file' },
]

/** The ▾ half of the download button: pick the zip or one combined STL. */
function DownloadMenu({
  disabled,
  busy,
  onPick,
}: {
  disabled: boolean
  /** An export is running: the toggle stays focusable but does nothing. */
  busy: boolean
  onPick: (mode: ExportMode) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  /** Close and hand keyboard focus back to the ▾ button. */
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
        <span aria-hidden className="y2k-chrome-label text-xs">
          ▾
        </span>
      </button>
      {open && (
        <div role="menu" className="y2k-glass absolute top-full right-0 z-30 mt-2 w-56 rounded-2xl p-1.5 shadow-xl">
          {DOWNLOADS.map((d) => (
            <button
              key={d.mode}
              type="button"
              role="menuitem"
              onClick={() => {
                shut()
                onPick(d.mode)
              }}
              className="block w-full rounded-xl px-3 py-2 text-left transition hover:bg-baby-50"
            >
              <span className="block font-display text-sm font-semibold text-navy-700">{d.label}</span>
              <span className="block text-xs text-navy-500">{d.detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
