import { lazy, Suspense, useState } from 'react'
import { HandsScreen } from './components/HandsScreen'
import { LoadingScreen } from './components/LoadingScreen'
import { useAppReady } from './hooks/useAppReady'
import { NailEditor } from './components/NailEditor'
import { SetsScreen } from './components/SetsScreen'
import { FINGERS } from './data/fingers'
import type { MeasuredNail } from './scanning/nailShell'
import { useDesign } from './store/designStore'
import { useNail } from './three/loadNail'
import type { FingerId } from './types'

const Scanner = lazy(() => import('./scanning/Scanner'))
const primary = 'y2k-gloss rounded-full px-6 py-3 font-display font-semibold disabled:opacity-50'

export default function App() {
  const view = useDesign((s) => s.view)
  const activeFinger = useDesign((s) => s.activeFinger)
  const activeSet = useDesign((s) => s.activeSetId ? s.sets[s.activeSetId] : undefined)
  const applyScan = useDesign((s) => s.applyScan)
  const openScan = useDesign((s) => s.openScan)
  const cancelScan = useDesign((s) => s.cancelScan)
  const backToSets = useDesign((s) => s.backToSets)
  const [draft, setDraft] = useState<MeasuredNail | null>(null)
  const [finger, setFinger] = useState<FingerId | ''>('')
  const { nail, error } = useNail()
  const ready = useAppReady(nail !== null || error !== null)

  return (
    <div className="safe-area h-dvh w-full overflow-hidden y2k-backdrop">
      <LoadingScreen leaving={ready} />
      {error && (
        <div className="absolute inset-x-0 top-0 z-20 bg-rose-100 px-4 py-2 text-center text-sm text-rose-700">
          {error}. Run <code>npm run convert-nail</code> or put your STL at public/models/nail.stl.
        </div>
      )}
      {view === 'landing' ? (
        <main className="grid h-full place-items-center overflow-y-auto p-6 text-center">
          <section className="y2k-glass grid max-w-md justify-items-center gap-5 rounded-3xl p-8">
            <h1 className="font-display text-6xl font-bold">
              <span className="y2k-chrome-text" data-text="Cured">Cured</span>
            </h1>
            <p>Scan your nail to make a custom press-on, then decorate it and export it for 3D printing.</p>
            <button className={primary} onClick={openScan}>Start scan</button>
            <button className="underline" onClick={backToSets}>Saved designs</button>
          </section>
        </main>
      ) : view === 'scan' ? (
        <div className="h-full overflow-y-auto">
          <div hidden={draft !== null}>
            <Suspense fallback={<p>Loading scanner…</p>}>
              <Scanner onUseScan={(scan) => {
                setFinger(activeFinger ?? '')
                setDraft(scan)
              }} onCancel={cancelScan} />
            </Suspense>
          </div>
          {draft && (
            <main className="grid min-h-full place-items-center p-6">
              <form className="y2k-glass grid w-full max-w-md gap-4 rounded-3xl p-6" onSubmit={(event) => {
                event.preventDefault()
                if (!finger) return
                applyScan(finger, draft)
                setDraft(null)
              }}>
                <h2 className="font-display text-2xl font-bold">Assign your scanned nail</h2>
                <p>{draft.length.toFixed(2)} mm long · {draft.width.toFixed(2)} mm wide</p>
                <label className="grid gap-2">
                  Which finger did you scan?
                  <select className="rounded-xl border border-chrome bg-white p-2" required
                    value={finger} onChange={(event) => setFinger(event.target.value as FingerId | '')}>
                    <option value="">Select a finger</option>
                    {FINGERS.map(({ id, label }) => (
                      <option key={id} value={id} disabled={Boolean(activeSet?.designs[id].length)}>
                        {label}{activeSet?.designs[id].length ? ' (has charms)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <button className={primary} disabled={!finger}>Continue to design</button>
                <button type="button" className="underline" onClick={() => setDraft(null)}>Back to measurements</button>
              </form>
            </main>
          )}
        </div>
      ) : view === 'sets' || !activeSet ? (
        <SetsScreen nail={nail} />
      ) : view === 'editor' && activeFinger && nail ? (
        <NailEditor finger={activeFinger} nail={nail} />
      ) : (
        <HandsScreen nail={nail} />
      )}
    </div>
  )
}
