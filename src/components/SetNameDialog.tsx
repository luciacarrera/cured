import { useEffect, useId, useRef, useState } from 'react'
import { FINGERS, fingerInfo } from '../data/fingers'
import { DEFAULT_RESIN } from '../data/resinColors'
import type { FingerId, NailSet, ResinColor } from '../types'
import { ConfirmDialog } from './ConfirmDialog'
import { ResinPicker } from './ResinPicker'
import { ArrowLeft, Camera, Check, Plus, X } from 'lucide-react'

interface Props {
  open: boolean
  mode: 'create' | 'rename'
  initialName: string
  /** Sets whose finger sizes can be copied into a new set, most recent first. */
  sizeSources?: NailSet[]
  /**
   * `sizesFrom` is a set id to copy sizes from; `scan` opens the scanner next;
   * `only` makes a one-nail set for that finger.
   */
  onSubmit: (name: string, sizesFrom: string | null, color: ResinColor, scan: boolean, only: FingerId | null) => void
  onCancel: () => void
}

/**
 * Mount this only while it's open (`{show && <SetNameDialog open … />}`) so
 * the fields start fresh each time.
 *
 * Name a new set (and pick where its nails come from), or rename one.
 * Scanning comes first; reusing sizes copies them from an earlier set.
 */
export function SetNameDialog({ open, mode, initialName, sizeSources = [], onSubmit, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const ids = useId()
  const [name, setName] = useState(initialName)
  const [source, setSource] = useState<'scan' | 'reuse' | 'standard'>('scan')
  const [reuseFrom, setReuseFrom] = useState<string>(sizeSources[0]?.id ?? '')
  const [color, setColor] = useState<ResinColor>(DEFAULT_RESIN)
  const [oneNail, setOneNail] = useState(false)
  const [only, setOnly] = useState<FingerId>('R-index')
  /** Open while warning that reusing a one-nail set's sizes makes a one-nail set. */
  const [warnOneNail, setWarnOneNail] = useState(false)

  const create = mode === 'create'
  /** Reusing a one-nail set's sizes only brings that one nail, so the new set is locked to it. */
  const lockedTo = source === 'reuse' ? sizeSources.find((s) => s.id === reuseFrom)?.only : undefined
  const isOneNail = !!lockedTo || oneNail
  const nail = lockedTo ?? only

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      // A new set already has a name, so focus lands on the title and the iPad keyboard
      // stays down. The `autofocus` attribute is set before showModal so the dialog never
      // focuses the name field, even for a moment. Renaming goes straight to the field.
      if (create) titleRef.current?.setAttribute('autofocus', '')
      dialog.showModal()
      if (!create) requestAnimationFrame(() => inputRef.current?.select())
    }
    if (!open && dialog.open) dialog.close()
  }, [open, create])

  const title = create ? 'New set' : 'Rename set'
  const canSubmit = name.trim().length > 0
  const submit = () =>
    onSubmit(
      name.trim(),
      create && source === 'reuse' ? reuseFrom : null,
      color,
      create && source === 'scan',
      create && isOneNail ? nail : null,
    )

  return (
    <>
      <dialog
        ref={ref}
        aria-labelledby={`${ids}-title`}
        onCancel={(e) => {
          e.preventDefault()
          onCancel()
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) onCancel()
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl bg-transparent p-0 backdrop:bg-navy-700/40 backdrop:backdrop-blur-sm"
      >
        <form
          className="y2k-glass rounded-3xl p-6 shadow-xl"
          onSubmit={(e) => {
            e.preventDefault()
            if (!canSubmit) return
            if (create && lockedTo) setWarnOneNail(true)
            else submit()
          }}
        >
          <h2 ref={titleRef} id={`${ids}-title`} tabIndex={-1} className="text-center outline-none font-display text-3xl font-bold tracking-wide">
            <span className="y2k-chrome-text" data-text={title}>
              {title}
            </span>
          </h2>

          <label htmlFor={`${ids}-name`} className="mt-5 block font-pixel text-xl text-navy-500">
            Name
          </label>
          <input
            ref={inputRef}
            id={`${ids}-name`}
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder="Birthday set, Chrome hearts…"
            className="mt-1 w-full rounded-2xl border border-chrome bg-white/90 px-4 py-3 font-display text-lg text-navy-700 shadow-inner placeholder:text-navy-400/70"
          />

          {create && (
            <fieldset className="mt-5">
              <legend className="font-pixel text-xl text-navy-500">Resin colour</legend>
              <div className="mt-1">
                <ResinPicker value={color} onChange={setColor} label="Resin colour" />
              </div>
            </fieldset>
          )}

          {create && (
            <fieldset className="mt-5">
              <legend className="font-pixel text-xl text-navy-500">Fingers</legend>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <SizeOption
                  name={`${ids}-fingers`}
                  checked={!isOneNail}
                  disabled={!!lockedTo}
                  onChange={() => setOneNail(false)}
                  title="All ten"
                  detail="A full set"
                />
                <SizeOption
                  name={`${ids}-fingers`}
                  checked={isOneNail}
                  disabled={!!lockedTo}
                  onChange={() => setOneNail(true)}
                  title="One nail"
                  detail={
                    <select
                      aria-label="Which nail"
                      value={nail}
                      disabled={!!lockedTo}
                      onChange={(e) => {
                        setOnly(e.target.value as FingerId)
                        setOneNail(true)
                      }}
                      // The select sits inside the radio's label but doesn't check it, and picking
                      // the finger already shown fires no change: pressing it picks "One nail".
                      // (Not on focus, so tabbing past it changes nothing.)
                      onPointerDown={() => setOneNail(true)}
                      onClick={(e) => e.stopPropagation()}
                      className="mt-0.5 max-w-full rounded-lg border border-chrome bg-white px-1.5 py-0.5 text-navy-700"
                    >
                      {FINGERS.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  }
                />
              </div>
            </fieldset>
          )}

          {create && (
            <fieldset className="mt-5">
              <legend className="font-pixel text-xl text-navy-500">Nails</legend>
              <div className="mt-1 grid gap-2">
                <SizeOption
                  name={`${ids}-sizes`}
                  checked={source === 'scan'}
                  onChange={() => setSource('scan')}
                  title="Scan my nails"
                  detail="Custom fit from photos of your nails"
                />
                {sizeSources.length > 0 && (
                  <SizeOption
                    name={`${ids}-sizes`}
                    checked={source === 'reuse'}
                    onChange={() => setSource('reuse')}
                    title="Reuse my sizes"
                    detail={
                      <>
                        from{' '}
                        <select
                          aria-label="Set to copy sizes from"
                          value={reuseFrom}
                          onChange={(e) => {
                            setReuseFrom(e.target.value)
                            setSource('reuse')
                          }}
                          onPointerDown={() => setSource('reuse')}
                          onClick={(e) => e.stopPropagation()}
                          className="max-w-[12rem] truncate rounded-lg border border-chrome bg-white px-1.5 py-0.5 text-navy-700"
                        >
                          {sizeSources.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.only ? `${s.name} (one nail)` : s.name}
                            </option>
                          ))}
                        </select>
                      </>
                    }
                  />
                )}
                <SizeOption
                  name={`${ids}-sizes`}
                  checked={source === 'standard'}
                  onChange={() => setSource('standard')}
                  title="Standard sizes"
                  detail="Average fit, adjust per nail later"
                />
              </div>
            </fieldset>
          )}

          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 font-display text-sm font-semibold text-navy-500 transition hover:bg-white/70"
            >
              <X aria-hidden className="size-4 shrink-0" />
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="y2k-gloss inline-flex items-center gap-2 rounded-full px-6 py-2.5 font-display text-sm font-semibold disabled:opacity-50"
            >
              {!create ? <Check aria-hidden className="size-4 shrink-0 text-steel" /> : source === 'scan' ? <Camera aria-hidden className="size-4 shrink-0 text-steel" /> : <Plus aria-hidden className="size-4 shrink-0 text-steel" />}
              <span className="y2k-chrome-label">{!create ? 'Save' : source === 'scan' ? (oneNail ? 'Scan nail' : 'Scan nails') : 'Create set'}</span>
            </button>
          </div>
        </form>
      </dialog>
      <ConfirmDialog
        open={warnOneNail}
        title="One-nail set"
        message={`“${sizeSources.find((s) => s.id === reuseFrom)?.name}” is a one-nail set, so this set will only have your ${fingerInfo(nail).label.toLowerCase()} nail to design.`}
        tone="default"
        confirmLabel="Create set"
        confirmIcon={Plus}
        cancelLabel="Go back"
        cancelIcon={ArrowLeft}
        onConfirm={() => {
          setWarnOneNail(false)
          submit()
        }}
        onCancel={() => setWarnOneNail(false)}
      />
    </>
  )
}

function SizeOption({
  name,
  checked,
  disabled = false,
  onChange,
  title,
  detail,
}: {
  name: string
  checked: boolean
  /** Shown but fixed, e.g. when the choice follows from another one. */
  disabled?: boolean
  onChange: () => void
  title: string
  detail: React.ReactNode
}) {
  return (
    <label
      className={`flex items-start gap-3 rounded-2xl border px-4 py-3 transition ${
        disabled ? 'cursor-not-allowed' : 'cursor-pointer'
      } ${
        checked
          ? 'border-baby-400 bg-baby-50 shadow-[0_0_0_3px_rgb(167_216_255/0.5)]'
          : `border-chrome bg-white/60 ${disabled ? 'opacity-50' : 'hover:bg-white'}`
      }`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="mt-1 accent-baby-500"
      />
      <span className="text-sm">
        <span className="block font-display text-base font-semibold text-navy-700">{title}</span>
        <span className="text-navy-500">{detail}</span>
      </span>
    </label>
  )
}
