import { MAX_TIP_MM, TIP_MIN_MM, type MeasuredNail, type TipShape } from '../scanning/nailShell'
import type { FingerId, FingerName, Hand, NailSet } from '../types'

export interface FingerInfo {
  id: FingerId
  hand: Hand
  name: FingerName
  label: string
}

const NAMES: FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky']

export const FINGERS: FingerInfo[] = (['left', 'right'] as Hand[]).flatMap((hand) =>
  NAMES.map((name) => ({
    id: `${hand === 'left' ? 'L' : 'R'}-${name}` as FingerId,
    hand,
    name,
    label: `${hand === 'left' ? 'Left' : 'Right'} ${name}`,
  })),
)

export const fingerInfo = (id: FingerId) => FINGERS.find((f) => f.id === id)!

/** Gel-x tip sizes 0–11: free-edge width and length in mm (from the size chart). */
export const NAIL_SIZES: { width: number; length: number }[] = [
  { width: 15, length: 32 }, { width: 14, length: 32 }, { width: 14, length: 30 },
  { width: 13, length: 30 }, { width: 12, length: 29 }, { width: 11, length: 29 },
  { width: 11, length: 28 }, { width: 11, length: 27 }, { width: 10, length: 27 },
  { width: 9, length: 27 }, { width: 8, length: 26 }, { width: 7, length: 25 },
]

export const DEFAULT_SIZE: Record<FingerName, number> = {
  thumb: 1, index: 5, middle: 3, ring: 6, pinky: 9,
}

/** How long each finger's tip is next to the index finger's, so a set looks even across the hand. */
export const TIP_LENGTH_RATIO: Record<FingerName, number> = {
  thumb: 1.15, index: 1, middle: 1.05, ring: 1, pinky: 0.8,
}

/** One length for the whole set (the index finger's), scaled to `finger`, within what `shape` needs. */
export const fingerTipLength = (shape: TipShape, mm: number, finger: FingerName) =>
  Math.round(Math.min(MAX_TIP_MM, Math.max(TIP_MIN_MM[shape], mm * TIP_LENGTH_RATIO[finger])) * 10) / 10

/**
 * A nail bed for a standard size, so a tip shape and length can be built onto it the same
 * way as onto a scanned nail. The width matches the gel-x size; the rest is a typical nail.
 */
export function standardNail(size: number): MeasuredNail {
  const { width } = NAIL_SIZES[size] ?? NAIL_SIZES[NAIL_SIZES.length - 1]
  return { width, length: width * 1.1, frontRise: width * 0.16, sideRise: 0.8, standard: true }
}

/** The same finger on the other hand: L-index <-> R-index. */
export const otherHandFinger = (id: FingerId): FingerId =>
  `${id.startsWith('L') ? 'R' : 'L'}${id.slice(1)}` as FingerId

/** The nails a set is made of: just its one finger in a one-nail set, otherwise all ten. */
export const setFingers = (set: Pick<NailSet, 'only'> | undefined): FingerInfo[] =>
  set?.only ? [fingerInfo(set.only)] : FINGERS

/** Fingers a set leaves out, which stay locked while designing. */
export const lockedFingers = (set: Pick<NailSet, 'only'> | undefined): FingerId[] =>
  set?.only ? FINGERS.filter((f) => f.id !== set.only).map((f) => f.id) : []
