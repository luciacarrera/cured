import { useEffect, useId, type CSSProperties } from 'react'
import { batchUntilRelease, useDesign } from '../store/designStore'
import { CHARM_SCALE_MAX, CHARM_SCALE_MIN, clampCharmScale, wrapSpin } from '../three/charms'
import { charmLimits } from '../three/viewRegistry'
import type { FingerId, PlacedCharm } from '../types'
import { ResinMenu } from './ResinPicker'
import { Minus, Plus, Trash2 } from 'lucide-react'

const HAS_TOUCH = window.matchMedia('(any-pointer: coarse)').matches

/** How far one tap of − / + moves each slider. */
const SCALE_STEP = 0.1
const SPIN_STEP = 5

/** The settings of the charm being edited: size, rotation, colour and remove. */
export function CharmControls({ finger, charm }: { finger: FingerId; charm: PlacedCharm }) {
  const updateCharm = useDesign((s) => s.updateCharm)
  const removeCharm = useDesign((s) => s.removeCharm)
  const selectCharm = useDesign((s) => s.selectCharm)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      // An open menu (e.g. the colour picker) owns the keyboard too.
      if (e.target instanceof Element && e.target.closest('[role="menu"]')) return
      // A modal dialog owns the keyboard while it's open.
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Delete' || e.key === 'Backspace') removeCharm(finger, charm.id)
      if (e.key === 'Escape') selectCharm(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [charm.id, finger, removeCharm, selectCharm])

  // Growing or turning stops where it would push another charm (or itself) up.
  const setScale = (wanted: number) => {
    const scale = clampCharmScale(Math.round(wanted * 100) / 100)
    updateCharm(finger, charm.id, { scale: charmLimits.scale ? charmLimits.scale(charm.id, scale) : scale })
  }
  /** `shortest` turns the short way round (a 5° step across 0°/360°), not back through the circle. */
  const setSpin = (spin: number, shortest = false) => {
    updateCharm(finger, charm.id, { spin: charmLimits.spin ? charmLimits.spin(charm.id, spin, shortest) : spin })
  }

  return (
    <div className="flex flex-col gap-4 text-sm text-navy-600">
      {HAS_TOUCH && (
        <p className="text-xs text-navy-500">
          Drag a corner of the box to resize, the round handle to rotate. Swipe left with two fingers to undo, right to redo.
        </p>
      )}
      <Slider
        label="Size"
        value={charm.scale}
        display={`${charm.scale.toFixed(1)}×`}
        min={CHARM_SCALE_MIN}
        max={CHARM_SCALE_MAX}
        step={0.05}
        onChange={setScale}
        onStep={(dir) => setScale(charm.scale + dir * SCALE_STEP)}
      />
      <Slider
        label="Rotate"
        value={charm.spin}
        display={`${Math.round(charm.spin)}°`}
        min={0}
        max={360}
        step={1}
        onChange={(spin) => setSpin(spin)}
        // The buttons turn past 0° / 360° and carry on round; the slider stops at its ends.
        onStep={(dir) => setSpin(wrapSpin(Math.round(charm.spin) + dir * SPIN_STEP), true)}
      />
      <div className="flex items-center justify-between gap-2">
        Colour
        <ResinMenu
          label="Charm colour"
          value={charm.color}
          onChange={(color) => updateCharm(finger, charm.id, { color })}
        />
      </div>
      <button
        type="button"
        onClick={() => removeCharm(finger, charm.id)}
        className="flex min-h-11 items-center gap-2 self-start rounded-full border border-rose-300 px-4 py-2 text-rose-600 transition hover:bg-rose-50"
      >
        <Trash2 aria-hidden className="size-4 shrink-0" />
        Remove
      </button>
    </div>
  )
}

interface SliderProps {
  label: string
  value: number
  /** The value as shown beside the label. */
  display: string
  min: number
  max: number
  step: number
  onChange: (value: number) => void
  /** − (-1) or + (1) was tapped. */
  onStep: (dir: -1 | 1) => void
}

/** A full-width slider with a large thumb and − / + buttons for fine steps by touch. */
function Slider({ label, value, display, min, max, step, onChange, onStep }: SliderProps) {
  const labelId = useId()
  const fill = ((value - min) / (max - min)) * 100
  const stepButton = (dir: -1 | 1) => (
    <button
      type="button"
      onClick={() => onStep(dir)}
      aria-label={`${dir < 0 ? 'Decrease' : 'Increase'} ${label.toLowerCase()}`}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl leading-none text-navy-600 transition hover:bg-baby-100"
    >
      {dir < 0 ? <Minus aria-hidden className="size-5" /> : <Plus aria-hidden className="size-5" />}
    </button>
  )
  return (
    <div className="flex flex-col">
      <div className="flex items-baseline justify-between">
        <span id={labelId}>{label}</span>
        <span className="tabular-nums text-navy-500">{display}</span>
      </div>
      <div className="-mx-2 flex items-center">
        {stepButton(-1)}
        <input
          type="range"
          aria-labelledby={labelId}
          aria-valuetext={display}
          min={min}
          max={max}
          step={step}
          value={value}
          // One pull of the slider is one undo step.
          onPointerDown={(e) => batchUntilRelease('slider', e.pointerId)}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ '--fill': `${fill}%` } as CSSProperties}
          className="charm-slider min-w-0 flex-1 touch-none"
        />
        {stepButton(1)}
      </div>
    </div>
  )
}
