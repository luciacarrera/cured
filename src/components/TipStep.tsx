import { useMemo, useState } from 'react'
import { FINGERS, TIP_LENGTH_RATIO, fingerInfo, fingerTipLength, setFingers, standardNail } from '../data/fingers'
import { resin } from '../data/resinColors'
import {
  MAX_TIP_MM,
  TIP_MIN_MM,
  TIP_SHAPES,
  nailOutline,
  type MeasuredNail,
  type TipShape,
} from '../scanning/nailShell'
import { useDesign } from '../store/designStore'
import type { FingerId, NailSet } from '../types'

/** `null` is the scanned nail's own tip. */
type Choice = TipShape | null

const SHAPES = Object.keys(TIP_SHAPES) as TipShape[]
const RIGHT_HAND = FINGERS.filter((f) => f.hand === 'right')

/** What `finger` will look like with `choice`, `mm` long on the index finger. */
function preview(set: NailSet, finger: FingerId, choice: Choice, mm: number): MeasuredNail {
  const scan = set.scans?.[finger]
  if (choice === null) return { ...scan!, tip: undefined }
  const base = scan ?? standardNail(set.sizes[finger])
  return { ...base, tip: { shape: choice, extension: fingerTipLength(choice, mm, fingerInfo(finger).name) } }
}

/** Where the step starts: a tip the set already has (from reused sizes), else natural or soft square. */
function initial(set: NailSet, natural: boolean): { choice: Choice; mm: number } {
  // An index finger's tip is the set's length as picked; others were scaled and may be clamped.
  const byIndexFirst = [...FINGERS].sort((a, b) => Number(b.name === 'index') - Number(a.name === 'index'))
  for (const f of byIndexFirst) {
    const tip = set.scans?.[f.id]?.tip
    if (!tip?.extension) continue
    // The slider length that gives this finger exactly this tip, closest to undoing its scaling.
    const guess = tip.extension / TIP_LENGTH_RATIO[f.name]
    const fits = SLIDER_STEPS.filter((mm) => fingerTipLength(tip.shape, mm, f.name) === tip.extension)
    const mm = fits.length
      ? fits.reduce((best, mm) => (Math.abs(mm - guess) < Math.abs(best - guess) ? mm : best))
      : Math.round(guess * 2) / 2
    return { choice: tip.shape, mm }
  }
  return natural ? { choice: null, mm: 4 } : { choice: 'soft-square', mm: 4 }
}

/** Every length the slider can stop at. */
const SLIDER_STEPS = Array.from({ length: MAX_TIP_MM * 2 + 1 }, (_, i) => i / 2)

/**
 * Pick one tip shape and length for every nail in a new set, right after it's scanned or
 * made from reused or standard sizes. This is the only place tips are chosen.
 */
export function TipStep() {
  const set = useDesign((s) => (s.activeSetId ? s.sets[s.activeSetId] : undefined))!
  const setAllTips = useDesign((s) => s.setAllTips)
  const backFromTips = useDesign((s) => s.backFromTips)

  // Only a scanned nail has a natural tip to keep; a standard one is a full gel-x tip already.
  const natural = setFingers(set).every((f) => set.scans?.[f.id] && !set.scans[f.id]!.standard)
  const [{ choice, mm: rawMm }, setPick] = useState(() => initial(set, natural))
  const min = choice ? TIP_MIN_MM[choice] : 0
  const mm = choice ? Math.max(min, rawMm) : 0

  // Each button shows its shape a little past its minimum, on the first nail of the set.
  const options = useMemo(() => {
    const first = setFingers(set)[0].id
    const base = natural ? set.scans![first]! : standardNail(set.sizes[first])
    return [...(natural ? [null] : []), ...SHAPES].map((shape) => ({
      shape,
      icon: outlinePath(shape ? { ...base, tip: { shape, extension: TIP_MIN_MM[shape] + 3 } } : { ...base, tip: undefined }),
    }))
  }, [set, natural])

  const nails = useMemo(() => {
    const built = (set.only ? [fingerInfo(set.only)] : RIGHT_HAND).map((f) => {
      const nail = preview(set, f.id, choice, mm)
      return { finger: f, nail, points: nailOutline(nail) }
    })
    // One scale for every nail, so their lengths compare.
    const xs = built.flatMap((b) => b.points.map(([x]) => Math.abs(x)))
    const zs = built.flatMap((b) => b.points.map(([, z]) => z))
    return {
      built: built.map(({ points, ...b }) => ({ ...b, outline: toPath(points) })),
      halfWidth: Math.max(...xs) + 1, top: Math.min(...zs) - 1, bottom: Math.max(...zs) + 1 }
  }, [set, choice, mm])

  const color = resin(set.color)
  const fill = color.id === 'clear' ? '#ffffff' : color.swatch
  const stroke = color.id === 'black' ? '#0b1220' : color.stripe ?? '#9fb2c8'

  return (
    <main className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-3 px-4 pt-5 sm:px-6 sm:pt-6">
        <button
          type="button"
          onClick={backFromTips}
          aria-label="Back"
          className="flex size-12 items-center justify-center rounded-full border border-chrome bg-white/70 text-navy-500 transition hover:bg-white"
        >
          {/* Lucide arrow-left */}
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m12 19-7-7 7-7" />
            <path d="M19 12H5" />
          </svg>
        </button>
        <h1 className="font-display text-3xl font-bold tracking-wide sm:text-4xl">
          <span className="y2k-chrome-text" data-text="Length & tip">
            Length &amp; tip
          </span>
        </h1>
        {/* Balances the back button so the title stays centred. */}
        <span className="size-12" aria-hidden />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:px-6 lg:flex-row">
        <section aria-label="Preview" className="y2k-glass flex min-h-[260px] flex-1 flex-col rounded-[2rem] p-5">
          <p className="font-pixel text-xl text-navy-500">
            {set.only ? fingerInfo(set.only).label : 'Right hand'} · {choice ? TIP_SHAPES[choice] : 'Natural'}
          </p>
          <div className="flex flex-1 items-end justify-around gap-1 pt-3">
            {nails.built.map(({ finger, nail, outline }) => (
              <figure key={finger.id} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
                <svg
                  viewBox={`${-nails.halfWidth} ${nails.top} ${nails.halfWidth * 2} ${nails.bottom - nails.top}`}
                  className="w-full flex-1"
                  aria-hidden
                >
                  <path
                    d={outline}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={0.3}
                    strokeLinejoin="round"
                  />
                  {!!nail.tip?.extension && (
                    <line
                      x1={-nail.width / 2}
                      x2={nail.width / 2}
                      y1={-nail.length}
                      y2={-nail.length}
                      stroke={stroke}
                      strokeWidth={0.2}
                      strokeDasharray="0.6 0.6"
                    />
                  )}
                </svg>
                <figcaption className="text-center leading-tight">
                  <span className="block font-display font-semibold capitalize text-navy-700">{finger.name}</span>
                  <span className="text-sm text-navy-500 tabular-nums">
                    {nail.tip?.extension ? `+${nail.tip.extension.toFixed(1)} mm` : 'No extension'}
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section aria-label="Tip" className="y2k-glass flex flex-col gap-5 rounded-[2rem] p-5 lg:w-[400px] lg:shrink-0">
          <fieldset>
            <legend className="font-pixel text-2xl text-navy-500">Tip shape</legend>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {options.map(({ shape, icon }) => {
                const on = shape === choice
                return (
                  <button
                    key={shape ?? 'natural'}
                    type="button"
                    aria-pressed={on}
                    // Keep the length as picked: a shape with a longer minimum only raises what's shown.
                    onClick={() => setPick((p) => ({ choice: shape, mm: p.mm }))}
                    className={`flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-2 transition ${
                      on
                        ? 'border-2 border-baby-500 bg-baby-50 shadow-[0_0_0_3px_rgb(167_216_255/0.5)]'
                        : 'border border-chrome bg-white/60 hover:bg-white'
                    }`}
                  >
                    <svg viewBox={icon.viewBox} className="h-12 w-10" aria-hidden>
                      <path d={icon.d} fill="#ffffff" stroke="#4f6c9c" strokeWidth={0.35} strokeLinejoin="round" />
                    </svg>
                    <span className="font-display text-sm font-semibold text-navy-700">
                      {shape ? TIP_SHAPES[shape].replace(' / ballerina', '') : 'Natural'}
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <div>
            <div className="flex items-baseline justify-between">
              <label htmlFor="tip-length" className="font-pixel text-2xl text-navy-500">
                Length
              </label>
              <span className="font-display text-lg font-semibold text-navy-700 tabular-nums">
                {choice ? `+${mm.toFixed(1)} mm` : 'No extension'}
              </span>
            </div>
            <input
              id="tip-length"
              type="range"
              min={0}
              max={MAX_TIP_MM}
              step={0.5}
              value={mm}
              disabled={!choice}
              // Same 0–12 mm scale for every shape; it just won't go below the shape's minimum.
              onChange={(e) => setPick({ choice, mm: Math.max(min, Number(e.target.value)) })}
              className="charm-slider has-min w-full touch-none disabled:cursor-not-allowed disabled:opacity-45"
              style={{ '--fill': `${(mm / MAX_TIP_MM) * 100}%`, '--min': `${(min / MAX_TIP_MM) * 100}%` } as React.CSSProperties}
            />
            <div className="relative h-5 text-sm text-navy-500">
              <span className="absolute left-0">0</span>
              {min > 1 && (
                <span
                  className="absolute -translate-x-1/2 font-bold whitespace-nowrap"
                  style={{ left: `${(min / MAX_TIP_MM) * 100}%` }}
                >
                  min +{min}
                </span>
              )}
              <span className="absolute right-0">+{MAX_TIP_MM} mm</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAllTips(choice, mm)}
            className="y2k-gloss mt-auto self-end rounded-full px-7 py-3 font-display text-base font-semibold"
          >
            <span className="y2k-chrome-label">Start designing</span>
          </button>
        </section>
      </div>
    </main>
  )
}

const toPath = (points: [number, number][]) =>
  `M${points.map(([x, z]) => `${x.toFixed(2)},${z.toFixed(2)}`).join('L')}Z`

/** A small top view of a nail, framed to fit. */
function outlinePath(nail: MeasuredNail) {
  const points = nailOutline(nail)
  const half = Math.max(...points.map(([x]) => Math.abs(x))) + 0.6
  const top = Math.min(...points.map(([, z]) => z)) - 0.6
  const bottom = Math.max(...points.map(([, z]) => z)) + 0.6
  return { d: toPath(points), viewBox: `${-half} ${top} ${half * 2} ${bottom - top}` }
}
