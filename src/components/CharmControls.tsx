import { useEffect } from 'react'
import { batchUntilRelease, useDesign } from '../store/designStore'
import { CHARM_SCALE_MAX, CHARM_SCALE_MIN, charmDef } from '../three/charms'
import { charmLimits } from '../three/viewRegistry'
import type { FingerId } from '../types'
import { CharmIcon } from './CharmIcon'
import { ResinMenu } from './ResinPicker'

const HAS_TOUCH = window.matchMedia('(any-pointer: coarse)').matches

export function CharmControls({ finger }: { finger: FingerId }) {
  const selectedId = useDesign((s) => s.selectedCharmId)
  const charm = useDesign((s) => s.designs[finger].find((c) => c.id === selectedId))
  const updateCharm = useDesign((s) => s.updateCharm)
  const removeCharm = useDesign((s) => s.removeCharm)
  const selectCharm = useDesign((s) => s.selectCharm)

  useEffect(() => {
    if (!charm) return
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
  }, [charm, finger, removeCharm, selectCharm])

  if (!charm) {
    return (
      <p className="text-sm text-navy-500">
        Drag a charm onto the nail. Click a placed charm to select it, drag it to move.
        {HAS_TOUCH && ' Swipe left with two fingers to undo, right to redo.'}
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3 text-sm text-navy-600">
      <span className="flex items-center gap-2 font-medium">
        <CharmIcon type={charm.type} className="h-6 w-6" />
        {charmDef(charm.type).label}
      </span>
      {HAS_TOUCH && (
        <p className="text-xs text-navy-500">Drag a corner of the box to resize, the round handle to rotate. Swipe left with two fingers to undo, right to redo.</p>
      )}
      <label className="flex items-center justify-between gap-2">
        Size
        <input
          type="range"
          min={CHARM_SCALE_MIN}
          max={CHARM_SCALE_MAX}
          step={0.05}
          value={charm.scale}
          onPointerDown={(e) => batchUntilRelease('slider', e.pointerId)}
          onChange={(e) => {
            const wanted = Number(e.target.value)
            // Growing stops where it would push another charm (or itself) up.
            updateCharm(finger, charm.id, { scale: charmLimits.scale ? charmLimits.scale(charm.id, wanted) : wanted })
          }}
          className="w-32 touch-none accent-baby-500"
        />
      </label>
      <label className="flex items-center justify-between gap-2">
        Rotate
        <input
          type="range"
          min={0}
          max={360}
          step={1}
          value={charm.spin}
          onPointerDown={(e) => batchUntilRelease('slider', e.pointerId)}
          onChange={(e) => {
            const wanted = Number(e.target.value)
            // Turning stops where it would push another charm (or itself) up.
            updateCharm(finger, charm.id, { spin: charmLimits.spin ? charmLimits.spin(charm.id, wanted, false) : wanted })
          }}
          className="w-32 touch-none accent-baby-500"
        />
      </label>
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
        className="self-start rounded-full border border-rose-300 px-4 py-2 text-rose-600 transition hover:bg-rose-50"
      >
        Remove
      </button>
    </div>
  )
}
