import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { appStorage } from '../platform'
import type { CharmType, FingerId, NailSet, PlacedCharm, ResinColor, Vec3, View } from '../types'
import { DEFAULT_SIZE, FINGERS, fingerTipLength, setFingers, standardNail } from '../data/fingers'
import { DEFAULT_RESIN, toResin } from '../data/resinColors'
import type { MeasuredNail, TipShape } from '../scanning/nailShell'
import { moveCharmsToNail, reprojectScannedCharms } from '../three/loadNail'
import { mirrorCharm } from '../three/placement'

type Designs = Record<FingerId, PlacedCharm[]>
type Sizes = Record<FingerId, number>
type Saved = Record<FingerId, boolean>

export interface CopyOptions {
  flip: boolean
  mode: 'replace' | 'add'
}

/** What one undo step puts back: the active set's editable parts. */
interface Snapshot {
  designs: Designs
  sizes: Sizes
  saved: Saved
  scans: NailSet['scans']
}

/** Undo steps kept per set. */
const HISTORY_LIMIT = 50

interface DesignState {
  view: View
  /** The set open in the hands view / editor. */
  activeSetId: string | null
  activeFinger: FingerId | null
  selectedCharmId: string | null
  sets: Record<string, NailSet>

  /**
   * Working copy of the active set. Every edit writes here and into
   * `sets[activeSetId]`, so components can keep reading `s.designs[finger]`.
   */
  designs: Designs
  sizes: Sizes
  /** Fingers the user has marked as finished with "Save nail". */
  saved: Saved
  /** Resin for the nail bodies and new charms. */
  color: ResinColor

  /**
   * Undo history for the active set, oldest first. Shared by the hands screen and the
   * editor, kept in memory only, and emptied when another set is opened.
   */
  past: Snapshot[]
  future: Snapshot[]
  undo: () => void
  redo: () => void
  /**
   * Group every edit until the matching `endBatch` into one undo step: a drag, a pinch, a
   * slider pull. Batches may overlap (a drag that turns into a pinch); the step is taken
   * when the last one ends, and only if something changed.
   */
  beginBatch: (key: string) => void
  endBatch: (key: string) => void

  /** With `scan`, the new set opens straight into the scanner. With `only`, it's a one-nail set. */
  createSet: (name: string, sizesFrom?: string | null, color?: ResinColor, scan?: boolean, only?: FingerId | null) => void
  openSet: (id: string) => void
  backToSets: () => void
  renameSet: (id: string, name: string) => void
  duplicateSet: (id: string) => void
  deleteSet: (id: string) => void

  openFinger: (id: FingerId) => void
  backToHands: () => void
  /** Quit the scanner back to the sets. A "Scan my nails" set with no scans yet is thrown away. */
  cancelScan: () => void
  /** Store a scan for `finger`, then move on to the next one. Ignored unless `finger` is the one being scanned. */
  applyScan: (finger: FingerId, scan: NonNullable<NonNullable<NailSet['scans']>[FingerId]>) => void
  /** Leave the "all scanned" check for the hands screen, once every nail is scanned. */
  finishScanning: () => void
  /** While scanning, throw away the last nail's scan and scan that nail again. */
  redoLastScan: () => void
  /**
   * The tip step: give every nail in the set `shape`, `mm` long on the index finger and scaled
   * to each finger, then start designing. `null` keeps scanned nails' natural tips. Nails
   * without a scan get a standard-size nail bed to build the tip on. Meant for before any
   * charms are placed: it isn't an undo step.
   */
  setAllTips: (shape: TipShape | null, mm: number) => void
  /** Leave the tip step backwards: to the "all scanned" check after scanning, else to the sets. */
  backFromTips: () => void
  setSize: (finger: FingerId, size: number) => void
  saveFinger: (finger: FingerId) => void
  addCharm: (finger: FingerId, type: CharmType, position: Vec3, normal: Vec3) => void
  /** `track: false` for automatic corrections that shouldn't become an undo step of their own. */
  updateCharm: (finger: FingerId, id: string, patch: Partial<PlacedCharm>, track?: boolean) => void
  /** Move a charm to the top of its nail's stack (last in the list), e.g. when it's picked up. */
  raiseCharm: (finger: FingerId, id: string) => void
  removeCharm: (finger: FingerId, id: string) => void
  selectCharm: (id: string | null) => void
  /**
   * Copy `from`'s charms onto each nail in `to`, mirrored left-right when
   * `flip` is set, replacing or adding to what's there. Copies take the
   * source nail's saved state. Nails a one-nail set leaves out are skipped.
   */
  copyDesign: (from: FingerId, to: FingerId[], opts: CopyOptions) => void
  clearFinger: (finger: FingerId) => void
  clearAll: () => void
  /** Take every placed charm of this type off every set, e.g. when an uploaded charm is deleted. */
  removeCharmType: (type: CharmType) => void
}

const emptyDesigns = () =>
  Object.fromEntries(FINGERS.map((f) => [f.id, []])) as unknown as Designs
const defaultSizes = () =>
  Object.fromEntries(FINGERS.map((f) => [f.id, DEFAULT_SIZE[f.name]])) as Sizes
const emptySaved = () => Object.fromEntries(FINGERS.map((f) => [f.id, false])) as Saved

const mapValues = <T,>(o: Record<string, T>, f: (v: T) => T) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]))

/** 180° about Y in base-nail space: (x, y, z) -> (-x, y, -z). */
const turnY = ([x, y, z]: Vec3): Vec3 => [-x, y, -z]
const rotateSetCharms = (set: NailSet): NailSet => ({
  ...set,
  designs: mapValues(set.designs, (charms) =>
    charms.map((c) => ({ ...c, position: turnY(c.position), normal: turnY(c.normal) })),
  ) as Designs,
})

const newId = () => Math.random().toString(36).slice(2, 10)

/** Tip shapes whose outline changed in v5. */
const RESHAPED = new Set(['oval', 'almond', 'stiletto'])

/**
 * Move charms on nails with a reshaped tip onto the new surface: the nail is the same
 * length, so each charm stays where it was along the nail and drops onto it, moving
 * inward if the tip got narrower there. A bad save is left as it is rather than throw.
 */
function reseatReshapedTips(set: NailSet): NailSet {
  try {
    let designs = set.designs
    for (const [finger, scan] of Object.entries(set.scans ?? {})) {
      const f = finger as FingerId
      if (!scan?.tip?.extension || !RESHAPED.has(scan.tip.shape) || !designs[f]?.length) continue
      designs = { ...designs, [f]: reprojectScannedCharms(designs[f], scan, scan) }
    }
    return designs === set.designs ? set : { ...set, designs }
  } catch {
    return set
  }
}

export const newSet = (
  name: string,
  sizes: Sizes = defaultSizes(),
  color: ResinColor = DEFAULT_RESIN,
): NailSet => {
  const now = Date.now()
  return {
    id: newId(),
    name,
    createdAt: now,
    updatedAt: now,
    color,
    designs: emptyDesigns(),
    sizes: { ...sizes },
    saved: emptySaved(),
  }
}

/** How many placed charms of this type there are across all sets. */
export const charmUses = (sets: Record<string, NailSet>, type: CharmType) =>
  Object.values(sets).reduce(
    (n, set) => n + Object.values(set.designs).reduce((m, list) => m + list.filter((c) => c.type === type).length, 0),
    0,
  )

/** Sets, most recently edited first. */
export const sortedSets = (sets: Record<string, NailSet>) =>
  Object.values(sets).sort((a, b) => b.updatedAt - a.updatedAt)

/** "Set 3" — the first "Set N" name not already taken. */
export function nextSetName(sets: Record<string, NailSet>) {
  const taken = new Set(Object.values(sets).map((s) => s.name.trim().toLowerCase()))
  let n = Object.keys(sets).length + 1
  while (taken.has(`set ${n}`)) n++
  return `Set ${n}`
}

/** In a "Scan my nails" set, the next finger still to scan; undefined once all its nails are done. */
export const nextToScan = (set: NailSet | undefined): FingerId | undefined =>
  set?.scanFirst ? setFingers(set).find((f) => !set.scans?.[f.id])?.id : undefined

/** Whether `finger` is part of `set` (always, unless it's a one-nail set for another finger). */
const inSet = (set: NailSet | undefined, finger: FingerId) => !set?.only || set.only === finger

/** A "Scan my nails" set with nothing scanned yet: not worth keeping. */
const unstarted = (set: NailSet | undefined) =>
  !!set?.scanFirst && Object.keys(set.scans ?? {}).length === 0

/**
 * Where opening a set lands: the scanner until every nail is scanned, then the tip step
 * until its tips are chosen, then the hands.
 */
const enter = (set: NailSet) => {
  const next = nextToScan(set)
  if (next) return { ...load(set), view: 'scan' as View, activeFinger: next }
  return set.pickTips ? { ...load(set), view: 'tips' as View } : load(set)
}

/** Apply an edit to the working copy and mirror it into the active set. */
function edit(
  s: DesignState,
  patch: Partial<Pick<DesignState, 'designs' | 'sizes' | 'saved'>>,
  extra: Partial<DesignState> = {},
): Partial<DesignState> {
  const id = s.activeSetId
  if (!id || !s.sets[id]) return { ...patch, ...extra }
  return {
    ...patch,
    ...extra,
    sets: { ...s.sets, [id]: { ...s.sets[id], ...patch, updatedAt: Date.now() } },
  }
}

// --- undo history -------------------------------------------------------------

const snapshot = (s: Pick<DesignState, 'designs' | 'sizes' | 'saved' | 'sets' | 'activeSetId'>): Snapshot => ({
  designs: s.designs,
  sizes: s.sizes,
  saved: s.saved,
  scans: s.activeSetId ? s.sets[s.activeSetId]?.scans : undefined,
})

const sameSnapshot = (a: Snapshot, b: Snapshot) =>
  (a.designs === b.designs && a.sizes === b.sizes && a.saved === b.saved && a.scans === b.scans) ||
  JSON.stringify(a) === JSON.stringify(b)

/** Open batches (see `beginBatch`) and the state from before the first one began. */
const batches = new Set<string>()
let checkpoint: Snapshot | null = null

/** Whether a drag, pinch or slider pull is in progress. */
export const batchOpen = () => batches.size > 0

const dropBatches = () => {
  batches.clear()
  checkpoint = null
}

const noHistory = () => {
  dropBatches()
  return { past: [] as Snapshot[], future: [] as Snapshot[] }
}

const pushPast = (past: Snapshot[], step: Snapshot) => [...past, step].slice(-HISTORY_LIMIT)

/**
 * Make a one-shot edit undoable: record the state before `next` as a step, unless a batch
 * is open (it records its own step when it ends) or nothing actually changed.
 */
function tracked(s: DesignState, next: Partial<DesignState>): Partial<DesignState> {
  if (!s.activeSetId || batches.size > 0) return next
  const before = snapshot(s)
  if (sameSnapshot(before, snapshot({ ...s, ...next }))) return next
  return { ...next, past: pushPast(s.past, before), future: [] }
}

/** Put a snapshot back into the working copy and the active set. */
function restore(s: DesignState, snap: Snapshot): Partial<DesignState> {
  const id = s.activeSetId!
  const { designs, sizes, saved, scans } = snap
  const stillThere = Object.values(designs).some((list) => list.some((c) => c.id === s.selectedCharmId))
  return {
    designs,
    sizes,
    saved,
    selectedCharmId: stillThere ? s.selectedCharmId : null,
    sets: { ...s.sets, [id]: { ...s.sets[id], designs, sizes, saved, scans, updatedAt: Date.now() } },
  }
}

const load = (set: NailSet) => ({
  activeSetId: set.id,
  designs: set.designs,
  sizes: set.sizes,
  saved: set.saved,
  color: set.color,
  view: 'hands' as View,
  activeFinger: null,
  selectedCharmId: null,
})

export const useDesign = create<DesignState>()(
  persist(
    (set, get) => ({
      view: 'sets',
      activeSetId: null,
      activeFinger: null,
      selectedCharmId: null,
      sets: {},
      designs: emptyDesigns(),
      sizes: defaultSizes(),
      saved: emptySaved(),
      color: DEFAULT_RESIN,
      past: [],
      future: [],

      undo: () =>
        set((s) => {
          if (!s.activeSetId || !s.sets[s.activeSetId]) return {}
          // Mid-gesture (a two-finger tap lands as a tiny pinch): throw the gesture away first.
          const mid = checkpoint
          const current = mid ?? snapshot(s)
          dropBatches()
          const step = s.past.at(-1)
          if (!step) return mid ? restore(s, mid) : {}
          return { ...restore(s, step), past: s.past.slice(0, -1), future: [current, ...s.future] }
        }),
      redo: () =>
        set((s) => {
          if (!s.activeSetId || !s.sets[s.activeSetId]) return {}
          const mid = checkpoint
          const current = mid ?? snapshot(s)
          dropBatches()
          const [step, ...future] = s.future
          if (!step) return mid ? restore(s, mid) : {}
          return { ...restore(s, step), past: pushPast(s.past, current), future }
        }),
      beginBatch: (key) => {
        if (batches.size === 0) checkpoint = snapshot(get())
        batches.add(key)
      },
      endBatch: (key) => {
        if (!batches.delete(key) || batches.size > 0) return
        const before = checkpoint
        checkpoint = null
        set((s) =>
          before && s.activeSetId && !sameSnapshot(before, snapshot(s))
            ? { past: pushPast(s.past, before), future: [] }
            : {},
        )
      },

      createSet: (name, sizesFrom, color, scan = false, only) =>
        set((s) => {
          const from = sizesFrom ? s.sets[sizesFrom] : undefined
          // A one-nail set only has its one nail's size, so reusing it makes a one-nail set too.
          const one = from?.only ?? only ?? undefined
          // Reusing a scanned set carries its scanned nail shapes, not just the size numbers.
          const scans = one
            ? from?.scans?.[one] && { [one]: structuredClone(from.scans[one]) }
            : from?.scans && structuredClone(from.scans)
          const created: NailSet = {
            ...newSet(name.trim() || nextSetName(s.sets), from?.sizes, color),
            scans,
            scanFirst: scan || undefined,
            pickTips: true,
            only: one,
          }
          // Scanning comes first, then picking tips.
          return { sets: { ...s.sets, [created.id]: created }, ...enter(created), ...noHistory() }
        }),
      openSet: (id) =>
        set((s) => (s.sets[id] ? { ...enter(s.sets[id]), ...noHistory() } : {})),
      backToSets: () =>
        set({ view: 'sets', activeSetId: null, activeFinger: null, selectedCharmId: null, ...noHistory() }),
      renameSet: (id, name) =>
        set((s) =>
          s.sets[id] && name.trim()
            ? { sets: { ...s.sets, [id]: { ...s.sets[id], name: name.trim() } } }
            : {},
        ),
      duplicateSet: (id) =>
        set((s) => {
          const src = s.sets[id]
          if (!src) return {}
          const copy: NailSet = {
            ...structuredClone(src),
            id: newId(),
            name: `${src.name} copy`,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
          return { sets: { ...s.sets, [copy.id]: copy } }
        }),
      deleteSet: (id) =>
        set((s) => {
          const { [id]: _gone, ...rest } = s.sets
          return s.activeSetId === id
            ? { sets: rest, view: 'sets', activeSetId: null, activeFinger: null, ...noHistory() }
            : { sets: rest }
        }),

      openFinger: (id) => set((s) => {
        const active = s.activeSetId ? s.sets[s.activeSetId] : undefined
        const next = nextToScan(active)
        if (next) return { view: 'scan', activeFinger: next, selectedCharmId: null }
        return inSet(active, id) ? { view: 'editor', activeFinger: id, selectedCharmId: null } : {}
      }),
      cancelScan: () => set((s) => {
        const active = s.activeSetId ? s.sets[s.activeSetId] : undefined
        const { [active?.id ?? '']: _dropped, ...rest } = s.sets
        return {
          view: 'sets',
          activeSetId: null,
          activeFinger: null,
          selectedCharmId: null,
          ...noHistory(),
          ...(unstarted(active) && { sets: rest }),
        }
      }),
      applyScan: (finger, scan) => set((s) => {
        const active = s.activeSetId ? s.sets[s.activeSetId] : undefined
        if (s.view !== 'scan' || !active || finger !== nextToScan(active)) return {}
        const updated: NailSet = {
          ...active,
          scans: { ...active.scans, [finger]: scan },
          saved: { ...active.saved, [finger]: false },
          updatedAt: Date.now(),
        }
        const next = nextToScan(updated)
        // After the last nail, stay in the scanner with no finger: App shows the "all scanned" check.
        // Scanning is its own flow, not an undo step: start the history afresh once the shape changes.
        return { activeFinger: next ?? null, sets: { ...s.sets, [updated.id]: updated }, ...noHistory() }
      }),
      finishScanning: () => set((s) => {
        const active = s.activeSetId ? s.sets[s.activeSetId] : undefined
        return active && !nextToScan(active) ? { ...load(active), view: 'tips' } : {}
      }),
      redoLastScan: () => set((s) => {
        const active = s.activeSetId ? s.sets[s.activeSetId] : undefined
        const last = [...setFingers(active)].reverse().find((f) => active?.scans?.[f.id])?.id
        if (s.view !== 'scan' || !active?.scanFirst || !last) return {}
        const { [last]: _redone, ...scans } = active.scans ?? {}
        const updated: NailSet = { ...active, scans, updatedAt: Date.now() }
        return { activeFinger: last, sets: { ...s.sets, [updated.id]: updated }, ...noHistory() }
      }),
      backToHands: () => set({ view: 'hands', selectedCharmId: null }),
      setAllTips: (shape, mm) => set((s) => {
        const id = s.activeSetId
        const active = id ? s.sets[id] : undefined
        if (!id || !active) return {}
        const scans: Partial<Record<FingerId, MeasuredNail>> = { ...active.scans }
        const designs = { ...s.designs }
        for (const f of setFingers(active)) {
          const scan = scans[f.id]
          const next = shape === null
            // A standard nail has no natural tip: going back to one means the standard gel-x tip.
            ? scan && !scan.standard ? { ...scan, tip: undefined } : undefined
            : {
                ...(scan ?? standardNail(s.sizes[f.id])),
                tip: { shape, extension: fingerTipLength(shape, mm, f.name) },
              }
          if (next) scans[f.id] = next
          else delete scans[f.id]
          if (scan && next) designs[f.id] = reprojectScannedCharms(designs[f.id], scan, next)
        }
        return {
          designs,
          view: 'hands',
          sets: { ...s.sets, [id]: { ...active, designs, scans, pickTips: undefined, updatedAt: Date.now() } },
          ...noHistory(),
        }
      }),
      backFromTips: () => set((s) => {
        const active = s.activeSetId ? s.sets[s.activeSetId] : undefined
        return active?.scanFirst
          ? { view: 'scan', activeFinger: null }
          : { view: 'sets', activeSetId: null, activeFinger: null, selectedCharmId: null, ...noHistory() }
      }),
      setSize: (finger, size) => set((s) => tracked(s, edit(s, { sizes: { ...s.sizes, [finger]: size } }))),
      saveFinger: (finger) =>
        set((s) =>
          tracked(s, edit(s, { saved: { ...s.saved, [finger]: true } }, { view: 'hands', selectedCharmId: null })),
        ),
      addCharm: (finger, type, position, normal) =>
        set((s) => {
          const charm: PlacedCharm = { id: newId(), type, position, normal, spin: 0, scale: 1, color: s.color }
          return tracked(
            s,
            edit(
              s,
              { designs: { ...s.designs, [finger]: [...s.designs[finger], charm] } },
              { selectedCharmId: charm.id },
            ),
          )
        }),
      updateCharm: (finger, id, patch, track = true) =>
        set((s) => {
          const next = edit(s, {
            designs: {
              ...s.designs,
              [finger]: s.designs[finger].map((c) => (c.id === id ? { ...c, ...patch } : c)),
            },
          })
          return track ? tracked(s, next) : next
        }),
      raiseCharm: (finger, id) =>
        set((s) => {
          const list = s.designs[finger]
          const i = list.findIndex((c) => c.id === id)
          if (i === -1 || i === list.length - 1) return {}
          const raised = [...list.slice(0, i), ...list.slice(i + 1), list[i]]
          return tracked(s, edit(s, { designs: { ...s.designs, [finger]: raised } }))
        }),
      removeCharm: (finger, id) =>
        set((s) =>
          tracked(
            s,
            edit(
              s,
              { designs: { ...s.designs, [finger]: s.designs[finger].filter((c) => c.id !== id) } },
              { selectedCharmId: s.selectedCharmId === id ? null : s.selectedCharmId },
            ),
          ),
        ),
      selectCharm: (id) => set({ selectedCharmId: id }),
      copyDesign: (from, to, { flip, mode }) =>
        set((s) => {
          const designs = { ...s.designs }
          const saved = { ...s.saved }
          const active = s.activeSetId ? s.sets[s.activeSetId] : undefined
          for (const finger of to) {
            if (finger === from || !inSet(active, finger)) continue
            let copies = s.designs[from].map((c) =>
              flip ? mirrorCharm(c, newId()) : { ...structuredClone(c), id: newId() },
            )
            // Nails with their own shape differ in size, so fit the copies to the target nail.
            const fromNail = active?.scans?.[from]
            const toNail = active?.scans?.[finger]
            if (fromNail && toNail) copies = moveCharmsToNail(copies, fromNail, toNail)
            designs[finger] = mode === 'add' ? [...s.designs[finger], ...copies] : copies
            saved[finger] = s.saved[from]
          }
          return tracked(s, edit(s, { designs, saved }))
        }),
      clearFinger: (finger) =>
        set((s) =>
          tracked(
            s,
            edit(
              s,
              { designs: { ...s.designs, [finger]: [] }, saved: { ...s.saved, [finger]: false } },
              { selectedCharmId: null },
            ),
          ),
        ),
      clearAll: () =>
        set((s) => tracked(s, edit(s, { designs: emptyDesigns(), saved: emptySaved() }, { selectedCharmId: null }))),
      removeCharmType: (type) =>
        set((s) => {
          const strip = (designs: Designs) =>
            mapValues(designs, (list) => (list.some((c) => c.type === type) ? list.filter((c) => c.type !== type) : list)) as Designs
          const sets = mapValues(s.sets, (set) =>
            charmUses({ [set.id]: set }, type) ? { ...set, designs: strip(set.designs) } : set,
          )
          const designs = strip(s.designs)
          const selectedGone = !Object.values(designs).some((list) => list.some((c) => c.id === s.selectedCharmId))
          return {
            sets,
            designs,
            selectedCharmId: selectedGone ? null : s.selectedCharmId,
            // An undo step could bring the deleted charm back without its mesh.
            ...noHistory(),
          }
        }),
    }),
    {
      name: 'cured-design',
      storage: createJSONStorage(() => appStorage),
      version: 5,
      // A "Scan my nails" set is kept once its first nail is scanned.
      partialize: (s) => ({
        sets: Object.fromEntries(Object.entries(s.sets).filter(([, set]) => !unstarted(set))),
      }),
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Record<string, unknown>
        let sets = (p.sets ?? {}) as Record<string, NailSet>
        // v1 stored a single design at the top level. Keep it as the first set.
        if (version < 2) {
          const designs = { ...emptyDesigns(), ...(p.designs as Designs | undefined) }
          const hasWork = Object.values(designs).some((d) => d.length > 0)
          if (!hasWork) return { sets: {} }
          const first = newSet('My first set', { ...defaultSizes(), ...(p.sizes as Sizes | undefined) })
          first.designs = designs
          first.saved = { ...emptySaved(), ...(p.saved as Saved | undefined) }
          sets = { [first.id]: first }
        }
        // v4 added resin colours. Everything made before then prints in white.
        // This runs first and skips anything malformed rather than throw: a throw
        // here fails hydration, and the next edit would overwrite every saved set
        // with an empty library.
        const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null
        let cleaned: Record<string, NailSet> = Object.fromEntries(
          Object.entries(isObject(sets) ? sets : {})
            .filter((entry): entry is [string, NailSet] => isObject(entry[1]))
            .map(([id, set]) => {
              const stored = isObject(set.designs) ? set.designs : {}
              const designs = Object.fromEntries(
                Object.entries({ ...emptyDesigns(), ...stored }).map(([f, charms]) => [
                  f,
                  Array.isArray(charms)
                    ? charms.filter(isObject).map((c) => ({ ...c, color: toResin(c.color) }))
                    : [],
                ]),
              ) as Designs
              return [id, { ...set, color: toResin(set.color), designs }]
            }),
        )
        // v3 turned the base nail 180° about Y. Turn saved charms with it.
        if (version < 3) cleaned = mapValues(cleaned, rotateSetCharms)
        // v5 reshaped oval, almond and stiletto tips. Put charms back on the new surface.
        if (version < 5) cleaned = mapValues(cleaned, reseatReshapedTips)
        return { sets: cleaned }
      },
    },
  ),
)

/**
 * Group edits into one undo step until the pointer that started them is released, wherever
 * that happens. Other fingers coming and going don't end it.
 */
export function batchUntilRelease(key: string, pointerId: number) {
  const { beginBatch, endBatch } = useDesign.getState()
  beginBatch(key)
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return
    endBatch(key)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
  }
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
}
