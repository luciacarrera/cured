export type Hand = 'left' | 'right'
export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky'
export type FingerId = `${'L' | 'R'}-${FingerName}`

export type Vec3 = [number, number, number]

/** Resin presets a set can be printed in. */
export type ResinColor = 'white' | 'black' | 'clear'

export type BuiltinCharmType =
  | 'pearl' | 'stud' | 'gem' | 'heart' | 'star' | 'bow' | 'crescent' | 'flower'

/** A charm the user uploaded as an STL, kept on this device only. */
export type CustomCharmType = `custom:${string}`

export type CharmType = BuiltinCharmType | CustomCharmType

/**
 * A charm placed on a nail. Position and normal are stored in the base nail's
 * local space (the unscaled STL, in mm), so changing a finger's nail size keeps
 * charms on the surface.
 */
export interface PlacedCharm {
  id: string
  type: CharmType
  position: Vec3
  normal: Vec3
  /** Rotation around the surface normal, in degrees. */
  spin: number
  /** Uniform scale multiplier. */
  scale: number
  /** Resin this charm is printed in. */
  color: ResinColor
}

import type { MeasuredNail } from './scanning/nailShell'

/** `tips` picks one tip shape and length for the whole set, right after it's made or scanned. */
export type View = 'sets' | 'hands' | 'editor' | 'scan' | 'tips'

/** One full set of ten press-ons, saved in the library. */
export interface NailSet {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  /** Resin for the nail bodies, and the colour new charms start in. */
  color: ResinColor
  designs: Record<FingerId, PlacedCharm[]>
  sizes: Record<FingerId, number>
  saved: Record<FingerId, boolean>
  scans?: Partial<Record<FingerId, MeasuredNail>>
  /** Made with "Scan my nails": every nail is scanned, in order, before designing. */
  scanFirst?: boolean
  /** Its tips aren't chosen yet, so opening it lands on the tip step. Cleared once they are. */
  pickTips?: boolean
  /** A one-nail set: only this finger is scanned, designed and printed. The rest are locked. */
  only?: FingerId
}
