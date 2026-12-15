import type { ButtonHTMLAttributes, ReactNode } from 'react'
import {
  Check, FlipHorizontal2, ImageUp, RefreshCw, RotateCcw, RotateCw, SlidersHorizontal, Undo2, X, type LucideIcon,
} from 'lucide-react'

// Overlay colours: the photo's measurement lines and the 3D review's dimensions.
export const LENGTH_COLOR = '#942a52'
export const WIDTH_COLOR = '#0b5974'
export const ARCH_COLOR = '#3a9ad9'

/** Units offered while scanning. */
export type ScanUnit = 'mm' | 'in'

const ICONS = {
  upload: ImageUp,
  mirror: FlipHorizontal2,
  retake: RefreshCw,
  rotateLeft: RotateCcw,
  rotateRight: RotateCw,
  adjust: SlidersHorizontal,
  close: X,
  undo: Undo2,
  check: Check,
} satisfies Record<string, LucideIcon>

export function Icon({ name, className = 'size-6' }: { name: keyof typeof ICONS; className?: string }) {
  const Glyph = ICONS[name]
  return <Glyph aria-hidden strokeWidth={name === 'check' ? 3 : 1.8} className={className} />
}

/** Round 52px icon-only button; `label` names it for screen readers and as a tooltip. */
export function IconButton({ label, pressed, className = '', children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; pressed?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed}
      className={`grid size-13 shrink-0 place-items-center rounded-full border text-navy-500 shadow-[0_2px_10px_rgb(58_154_217/0.2)] transition disabled:opacity-50 ${
        pressed ? 'border-baby-400 bg-baby-100 ring-3 ring-baby-200/70' : 'border-chrome bg-white/85 hover:bg-white'
      } ${className}`}
      {...rest}>
      {children}
    </button>
  )
}

export function Shutter({ label, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label}
      className="y2k-gloss grid size-21 shrink-0 place-items-center rounded-full disabled:opacity-60" {...rest}>
      <span className="size-16 rounded-full border-[3px] border-white/90" />
    </button>
  )
}

/** The row of controls floating at the bottom of the camera view. */
export function ControlBar({ children }: { children: ReactNode }) {
  return <div className="absolute inset-x-0 bottom-5 z-10 flex items-center justify-center gap-5">{children}</div>
}

/** One short line at the top centre of the camera view. */
export function StatusChip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'error' }) {
  return (
    <p role={tone === 'error' ? 'alert' : 'status'}
      className={`y2k-glass pointer-events-none absolute left-1/2 top-4 z-10 max-w-[40%] -translate-x-1/2 rounded-full px-4 py-1 text-center font-pixel text-xl leading-tight ${
        tone === 'error' ? 'text-rose-700' : 'text-navy-500'
      }`}>
      {children}
    </p>
  )
}

export function UnitToggle({ unit, onChange }: { unit: ScanUnit; onChange: (unit: ScanUnit) => void }) {
  return (
    <div role="group" aria-label="Units" className="flex rounded-full border border-chrome bg-white p-0.5">
      {(['mm', 'in'] as const).map(value => (
        <button key={value} type="button" aria-pressed={unit === value} onClick={() => onChange(value)}
          className={`rounded-full px-3 py-0.5 text-sm font-bold text-navy-500 ${unit === value ? 'y2k-gloss' : ''}`}>
          {value}
        </button>
      ))}
    </div>
  )
}

export type NumberRow = { label: string; value: string; color: string }

/** The few numbers that matter, in a glass card at the top left of the view. */
export function NumbersCard({ rows, unit, onUnit }: { rows: NumberRow[]; unit: ScanUnit; onUnit: (unit: ScanUnit) => void }) {
  return (
    <div className="y2k-glass absolute left-4 top-4 z-10 w-56 rounded-2xl px-3.5 pb-2 pt-2.5">
      <div className="mb-1 flex justify-end">
        <UnitToggle unit={unit} onChange={onUnit} />
      </div>
      <dl>
        {rows.map(row => (
          <div key={row.label} className="flex items-center gap-2 py-1">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
            <dt className="flex-1 text-sm text-navy-500">{row.label}</dt>
            <dd className="font-display text-xl font-semibold text-navy-700 tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Frosted panel over the right of the view, like the editor's charm panel. */
export function SlideOver({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <aside aria-label={title}
      className="y2k-glass absolute bottom-28 right-3 top-3 z-20 flex w-76 max-w-[calc(100%-1.5rem)] flex-col rounded-2xl text-left">
      <div className="flex items-center justify-between px-4 pb-1 pt-2">
        <h2 className="font-pixel text-lg uppercase tracking-[0.2em] text-navy-600">{title}</h2>
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}
          className="-mr-1 grid size-10 place-items-center rounded-full text-navy-600 transition hover:bg-baby-100">
          <Icon name="close" className="size-5" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">{children}</div>
    </aside>
  )
}

export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-chrome pt-3 first:border-t-0 first:pt-0">
      <h3 className="mb-2 font-pixel text-lg uppercase tracking-[0.2em] text-navy-400">{title}</h3>
      {children}
    </section>
  )
}

export const pill =
  'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-chrome bg-white/85 px-4 text-sm font-semibold text-navy-500 transition hover:bg-white disabled:opacity-50'
