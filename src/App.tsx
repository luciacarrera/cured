import { Fragment, lazy, Suspense, useEffect, useState } from 'react'
import { HandsScreen } from './components/HandsScreen'
import { LoadingScreen } from './components/LoadingScreen'
import { useAppReady } from './hooks/useAppReady'
import { NailEditor } from './components/NailEditor'
import { SetsScreen } from './components/SetsScreen'
import { ScanComplete } from './components/ScanComplete'
import { TipStep } from './components/TipStep'
import { useCustomCharms } from './store/customCharms'
import { useDesign } from './store/designStore'
import { ConfirmDialog } from './components/ConfirmDialog'
import { useNail } from './three/loadNail'
import { fingerInfo, setFingers } from './data/fingers'

const Scanner = lazy(() => import('./scanning/Scanner'))

export default function App() {
  const view = useDesign((s) => s.view)
  const activeFinger = useDesign((s) => s.activeFinger)
  const activeSet = useDesign((s) => s.activeSetId ? s.sets[s.activeSetId] : undefined)
  const applyScan = useDesign((s) => s.applyScan)
  const cancelScan = useDesign((s) => s.cancelScan)
  const redoLastScan = useDesign((s) => s.redoLastScan)
  const finishScanning = useDesign((s) => s.finishScanning)
  const [quitting, setQuitting] = useState(false)
  // The nail just saved, shown briefly while the next one starts.
  const [saved, setSaved] = useState<string | null>(null)
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(null), 1600)
    return () => clearTimeout(timer)
  }, [saved])
  const scanned = Object.keys(activeSet?.scans ?? {}).length
  const { nail, error } = useNail()
  const ready = useAppReady(nail !== null || error !== null)
  // Uploaded charms normally load before the first render. If they arrive late, draw the
  // screens afresh once, so placeholders and anything worked out from them are replaced.
  const charmsLoaded = useCustomCharms((s) => s.loaded)

  return (
    <div className="safe-area h-dvh w-full overflow-hidden y2k-backdrop">
      <LoadingScreen leaving={ready} />
      {error && (
        <div className="absolute inset-x-0 top-0 z-20 bg-rose-100 px-4 py-2 text-center text-sm text-rose-700">
          {error}. Run <code>npm run convert-nail</code> or put your STL at public/models/nail.stl.
        </div>
      )}
      <Fragment key={charmsLoaded ? 'charms' : 'no-charms'}>
      {view === 'scan' && activeSet && activeFinger ? (
        <div className="h-full overflow-y-auto">
          <Suspense fallback={<p>Loading scanner…</p>}>
            {/* Keyed by finger so each nail starts with a fresh scanner. */}
            <Scanner
              key={activeFinger}
              finger={activeFinger}
              fingers={setFingers(activeSet)}
              scanned={scanned}
              onRedo={redoLastScan}
              onUseScan={(scan) => {
                applyScan(activeFinger, scan)
                setSaved(fingerInfo(activeFinger).label)
              }}
              onCancel={() => setQuitting(true)}
            />
          </Suspense>
          <ConfirmDialog
            open={quitting}
            title="Quit scanning?"
            tone={scanned === 0 ? 'danger' : 'default'}
            message={scanned === 0
              ? "Nothing's scanned yet, so this set won't be kept."
              : `Your ${scanned} scanned nail${scanned === 1 ? '' : 's'} will be saved. Open the set to finish scanning.`}
            confirmLabel="Quit"
            cancelLabel="Keep scanning"
            onConfirm={() => {
              setQuitting(false)
              cancelScan()
            }}
            onCancel={() => setQuitting(false)}
          />
        </div>
      ) : view === 'scan' && activeSet ? (
        <div className="h-full overflow-y-auto">
          <ScanComplete fingers={setFingers(activeSet)} onRedoLast={redoLastScan} onDone={finishScanning} />
        </div>
      ) : view === 'tips' && activeSet ? (
        <TipStep />
      ) : view === 'sets' || !activeSet ? (
        <SetsScreen nail={nail} />
      ) : view === 'editor' && activeFinger && nail ? (
        <NailEditor finger={activeFinger} nail={nail} />
      ) : (
        <HandsScreen nail={nail} />
      )}
      </Fragment>
      {saved && (
        <div
          role="status"
          className="y2k-glass pointer-events-none fixed top-[42%] left-1/2 z-30 flex -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-full py-3.5 pr-6 pl-4 shadow-[0_10px_30px_rgb(58_154_217/0.35)]"
        >
          <span className="grid size-9 place-items-center rounded-full bg-baby-500 text-white" aria-hidden>
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12l5 5 9-10" />
            </svg>
          </span>
          <span className="font-display text-xl font-semibold whitespace-nowrap text-navy-700">{saved} saved</span>
        </div>
      )}
    </div>
  )
}
