import { Canvas } from '@react-three/fiber'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { fingerInfo } from '../data/fingers'
import { batchUntilRelease, useDesign } from '../store/designStore'
import { TIP_SHAPES, type TipShape } from '../scanning/nailShell'
import { scannedNail, type NailBase } from '../three/loadNail'
import type { SurfaceHit } from '../three/placement'
import { centerHit, screenHit, type FixedView, type ViewMode } from '../three/viewRegistry'
import type { CharmType, FingerId } from '../types'
import { CharmControls } from './CharmControls'
import { CharmBox } from './CharmGizmo'
import { CharmGhost } from './CharmGhost'
import { charmDef } from '../three/charms'
import { CharmPalette } from './CharmPalette'
import { ConfirmDialog } from './ConfirmDialog'
import { HistoryButtons } from './HistoryButtons'
import { HandsMiniIcon } from './HandsMiniIcon'
import { NailScene } from './NailScene'
import { ViewIcon } from './ViewIcon'

const HAS_TOUCH = window.matchMedia('(any-pointer: coarse)').matches

const PANEL_KEY = 'cured-charm-panel-open'

const VIEWS: { mode: ViewMode; title: string }[] = [
  { mode: 'top', title: 'Top view' },
  { mode: 'right', title: 'Right view' },
  { mode: 'left', title: 'Left view' },
  { mode: 'bottom', title: 'Bottom view' },
  { mode: 'rotate', title: 'Rotate freely' },
]
const PANEL_ID = 'charms-panel'

/** Open by default on wide screens, collapsed on phones; remembers the last choice. */
function initialPanelOpen() {
  try {
    const stored = localStorage.getItem(PANEL_KEY)
    if (stored !== null) return stored === '1'
  } catch {
    /* storage unavailable */
  }
  return window.matchMedia('(min-width: 640px)').matches
}

interface Props {
  finger: FingerId
  nail: NailBase
}

export function NailEditor({ finger, nail }: Props) {
  const info = fingerInfo(finger)
  const scan = useDesign((s) => s.activeSetId ? s.sets[s.activeSetId]?.scans?.[finger] : undefined)
  const setTip = useDesign((s) => s.setTip)
  const editorNail = scan ? scannedNail(scan) : nail
  const backToHands = useDesign((s) => s.backToHands)
  const saveFinger = useDesign((s) => s.saveFinger)
  const selectedId = useDesign((s) => s.selectedCharmId)
  const selectCharm = useDesign((s) => s.selectCharm)
  /** The charm being edited, if any: the panel shows its settings instead of the palette. */
  const editing = useDesign((s) => s.designs[finger].find((c) => c.id === s.selectedCharmId))
  const addCharm = useDesign((s) => s.addCharm)
  const clearFinger = useDesign((s) => s.clearFinger)
  const count = useDesign((s) => s.designs[finger].length)
  const [hint, setHint] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [panelOpen, setPanelOpenState] = useState(initialPanelOpen)
  const [view, setView] = useState<ViewMode>('top')
  // Free rotation starts from whichever preset angle was showing last.
  const [lastFixed, setLastFixed] = useState<FixedView>('top')
  const chooseView = (mode: ViewMode) => {
    setView(mode)
    if (mode !== 'rotate') setLastFixed(mode)
  }

  // When the user opens/closes the panel, move keyboard focus with it so it isn't lost.
  const openButtonRef = useRef<HTMLButtonElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const focusAfterToggle = useRef(false)
  useEffect(() => {
    if (!focusAfterToggle.current) return
    focusAfterToggle.current = false
    ;(panelOpen ? closeButtonRef : openButtonRef).current?.focus()
  }, [panelOpen])

  const setPanelOpen = (open: boolean) => {
    focusAfterToggle.current = true
    setPanelOpenState(open)
    try {
      localStorage.setItem(PANEL_KEY, open ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }

  // Selecting a charm reveals its size/rotate controls.
  useEffect(() => {
    if (selectedId) setPanelOpenState(true)
  }, [selectedId])

  // Entering or leaving edit mode swaps the panel's contents. If keyboard focus was in the
  // part that went away, put it on the new header button so it isn't lost.
  const focusInPanel = useRef(false)
  const isEditing = !!editing
  useEffect(() => {
    if (!focusInPanel.current) return
    const active = document.activeElement
    if (active && active !== document.body) return
    closeButtonRef.current?.focus({ preventScroll: true })
  }, [isEditing])

  const flash = (msg: string) => {
    setHint(msg)
    window.setTimeout(() => setHint(null), 1800)
  }

  const tapAdd = (type: CharmType) => {
    const hit = centerHit.fn?.({ type, spin: 0, scale: 1 })
    if (hit) addCharm(finger, type, hit.position, hit.normal)
  }

  // --- dragging a charm in from the palette -----------------------------------
  /** The charm being dragged, where the pointer is, and the nail point under it (if any). */
  const [drag, setDrag] = useState<{ type: CharmType; x: number; y: number; hit: SurfaceHit | null } | null>(null)
  const overPanel = (x: number, y: number) => !!document.elementFromPoint(x, y)?.closest(`#${PANEL_ID}`)
  // Over the panel the nail is hidden behind it, so it never counts as a spot on the nail.
  // Given the charm, the spot is kept inside the cuticle wall (and off the nail bed).
  const nailHitAt = (type: CharmType, x: number, y: number) =>
    overPanel(x, y) ? null : (screenHit.fn?.(x, y, { type, spin: 0, scale: 1 }) ?? null)

  const dragMove = (type: CharmType, x: number, y: number) => setDrag({ type, x, y, hit: nailHitAt(type, x, y) })

  /** A charm dragged from the palette was let go at this screen point. */
  const dropAt = (type: CharmType, x: number, y: number) => {
    setDrag(null)
    if (overPanel(x, y)) return // changed their mind: dropped back on the panel
    const hit = nailHitAt(type, x, y)
    if (hit) addCharm(finger, type, hit.position, hit.normal)
    else flash('Drop the charm right on the nail')
  }

  const pane = (mode: ViewMode, title: string, overlay?: ReactNode) => (
    <section className="relative min-h-0 flex-1 overflow-hidden rounded-3xl border border-chrome bg-gradient-to-b from-white to-baby-50 shadow-[inset_0_2px_12px_rgb(58_154_217_/_0.15)]">
      <span className="pointer-events-none absolute right-4 top-3 z-10 text-right font-pixel text-lg uppercase tracking-[0.2em] text-navy-400">
        {title}
      </span>
      <Canvas
        dpr={[1, 2]}
        onPointerMissed={() => useDesign.getState().selectCharm(null)}
        gl={{ antialias: true }}
      >
        <NailScene
          finger={finger}
          nail={editorNail}
          mode={mode}
          rotateFrom={lastFixed}
          preview={drag?.hit ? { type: drag.type, hit: drag.hit } : null}
        />
      </Canvas>
      <CharmBox finger={finger} />
      {overlay}
    </section>
  )

  const charmsPanel = panelOpen ? (
    <section
      id={PANEL_ID}
      onFocus={() => (focusInPanel.current = true)}
      onBlur={(e) => {
        // A control that's removed from the page doesn't blur, so this stays set across the swap.
        if (!e.currentTarget.contains(e.relatedTarget)) focusInPanel.current = false
      }}
      aria-labelledby="charms-heading"
      onKeyDown={(e) => {
        // Escape closes the panel, unless it's being used to deselect a charm.
        if (e.key === 'Escape' && !selectedId) setPanelOpen(false)
      }}
      className="y2k-glass absolute bottom-3 left-3 top-3 z-20 flex w-60 max-w-[calc(100%-1.5rem)] flex-col rounded-2xl"
    >
      {editing ? (
        <>
          <div className="flex items-center justify-between px-4 pb-2 pt-3">
            <h2 id="charms-heading" className="font-pixel text-lg uppercase tracking-[0.2em] text-navy-600">
              Edit {charmDef(editing.type).label}
            </h2>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => selectCharm(null)}
              aria-label="Stop editing charm"
              title="Stop editing charm"
              className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full text-xl leading-none text-navy-600 transition hover:bg-baby-100"
            >
              <span aria-hidden>×</span>
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
            <CharmControls finger={finger} charm={editing} />
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between px-4 pb-2 pt-3">
            <h2 id="charms-heading" className="font-pixel text-lg uppercase tracking-[0.2em] text-navy-600">
              Charms
            </h2>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => setPanelOpen(false)}
              aria-label="Hide charms"
              aria-expanded
              aria-controls={PANEL_ID}
              title="Hide charms"
              className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full text-xl leading-none text-navy-600 transition hover:bg-baby-100"
            >
              <span aria-hidden>×</span>
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
            <p className="text-sm text-navy-500">
              Drag a charm onto the nail. Tap a placed charm to edit it.
              {HAS_TOUCH && ' Swipe left with two fingers to undo, right to redo.'}
            </p>
            <CharmPalette
              onTapAdd={tapAdd}
              onDragMove={dragMove}
              onDrop={dropAt}
              onDragCancel={() => setDrag(null)}
            />
          </div>
        </>
      )}
    </section>
  ) : (
    <button
      ref={openButtonRef}
      type="button"
      onClick={() => setPanelOpen(true)}
      aria-expanded={false}
      aria-controls={PANEL_ID}
      title="Show charms"
      className="y2k-gloss absolute left-3 top-3 z-20 flex min-h-11 items-center gap-2 rounded-full px-4 py-2 font-display text-sm font-semibold"
    >
      <span aria-hidden className="text-navy-600">
        ✦
      </span>
      <span className="y2k-chrome-label">Charms</span>
    </button>
  )

  const viewButtons = (
    <div
      role="radiogroup"
      aria-label="Camera view"
      className="absolute right-3 top-1/2 z-10 flex -translate-y-1/2 flex-col gap-1"
    >
      {VIEWS.map((v) => {
        const active = v.mode === view
        return (
          <button
            key={v.mode}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={v.title}
            title={v.title}
            onClick={() => chooseView(v.mode)}
            className={`flex h-11 w-11 items-center justify-center rounded-full text-navy-600 transition ${
              active ? 'y2k-gloss' : 'hover:bg-white/70'
            }`}
          >
            <ViewIcon mode={v.mode} className="h-6 w-6" />
          </button>
        )
      })}
    </div>
  )

  return (
    // Long-pressing anywhere while designing never selects text or opens the iOS copy menu.
    <div className="no-touch-callout flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-3 px-4 pt-5 sm:px-8 sm:pt-7">
        <div className="flex min-w-0 items-center gap-4 sm:gap-6">
          <p className="flex shrink-0 items-center gap-2 font-display text-3xl leading-none font-bold tracking-wide sm:text-5xl">
            <span className="y2k-chrome-text" data-text="Cured">
              Cured
            </span>
            <span className="sparkle text-base sm:text-xl" aria-hidden>
              ✦
            </span>
          </p>
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={backToHands}
              title="Back to hands"
              aria-label="Back to hands"
              className="grid min-h-11 min-w-11 place-items-center rounded-xl p-1 transition hover:bg-white/70 motion-safe:hover:scale-105"
            >
              <HandsMiniIcon active={finger} decorative className="h-8 w-auto" />
            </button>
            <h1 className="truncate font-pixel text-xl leading-none text-navy-700 capitalize">{info.label}</h1>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1 text-sm">
          <HistoryButtons />
          {count > 0 && (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="min-h-11 rounded-full px-3 py-2.5 text-sm text-rose-600 transition hover:bg-rose-50 sm:px-4 sm:py-3"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => saveFinger(finger)}
            className="y2k-gloss rounded-full px-4 py-2.5 font-display text-sm font-semibold whitespace-nowrap sm:px-6 sm:py-3 sm:text-base"
          >
            <span className="y2k-chrome-label">Save nail</span>
          </button>
        </div>
      </header>

      {scan && (
        <details className="mx-4 mt-2 rounded-2xl border border-chrome bg-white/70 px-3 py-2 sm:mx-6">
          <summary className="cursor-pointer font-semibold">Tip shape &amp; length</summary>
          <div className="flex flex-wrap items-end gap-3 pt-2 text-sm">
            <label className="grid gap-1">
              Tip shape
              <select aria-label="Tip shape" className="rounded-lg border border-chrome bg-white px-2 py-1"
                value={scan.tip?.extension ? scan.tip.shape : ''}
                onChange={(event) => {
                  const shape = event.target.value as TipShape | ''
                  setTip(finger, { shape: shape || 'soft-square', extension: shape ? scan.tip?.extension || 3 : 0 })
                }}>
                <option value="">Scanned tip</option>
                {Object.entries(TIP_SHAPES).map(([shape, label]) => <option key={shape} value={shape}>{label}</option>)}
              </select>
            </label>
            <label className="grid grow gap-1">
              Added length <span className="tabular-nums">+{(scan.tip?.extension ?? 0).toFixed(1)} mm</span>
              <input type="range" aria-label="Added length in millimeters" min={0} max={12} step={0.5} value={scan.tip?.extension ?? 0}
                className="touch-none"
                onPointerDown={(e) => batchUntilRelease('tip', e.pointerId)}
                onChange={(event) => setTip(finger, {
                  shape: scan.tip?.shape ?? 'soft-square',
                  extension: Number(event.target.value),
                })} />
            </label>
            <span className="tabular-nums">{editorNail.length.toFixed(2)} mm total</span>
          </div>
        </details>
      )}

      <main className="relative flex min-h-0 flex-1 flex-col gap-3 p-4 sm:flex-row sm:px-6">
        {pane(
          view,
          VIEWS.find((v) => v.mode === view)!.title,
          <>
            {viewButtons}
            {charmsPanel}
          </>,
        )}
        {/* Always mounted so screen readers announce the hint when it appears. */}
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute left-1/2 top-8 z-30 -translate-x-1/2"
        >
          {hint && (
            <div className="rounded-full bg-navy-700/90 px-4 py-2 text-sm text-white">{hint}</div>
          )}
        </div>
      </main>

      {drag && <CharmGhost type={drag.type} x={drag.x} y={drag.y} hidden={!!drag.hit} />}

      <ConfirmDialog
        open={confirmClear}
        title="Reset this nail?"
        message={`This removes ${count === 1 ? 'the 1 charm' : `all ${count} charms`} from your ${info.label.toLowerCase()} nail.`}
        confirmLabel="Reset"
        onConfirm={() => {
          clearFinger(finger)
          setConfirmClear(false)
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}
