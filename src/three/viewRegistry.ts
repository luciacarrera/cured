import type { CharmShape } from './cuticle'
import type { SurfaceHit } from './placement'

export type ViewMode = 'left' | 'top' | 'right' | 'bottom' | 'rotate'
/** The preset camera angles (everything except free rotation). */
export type FixedView = Exclude<ViewMode, 'rotate'>

/**
 * The editor canvas registers a function that raycasts from a screen point onto
 * its nail. Dragging charms in from the palette (which happens outside React Three Fiber)
 * uses it to find where a charm was dropped. Given the charm, the hit is moved so it rests
 * against the cuticle wall instead of crossing it, or refused under the nail bed.
 */
type Raycast = (clientX: number, clientY: number, charm?: CharmShape) => SurfaceHit | null
type CenterRaycast = (charm?: CharmShape) => SurfaceHit | null

export const screenHit: { fn: Raycast | null } = { fn: null }
/** Hit at the centre of the nail (used for tap-to-add). */
export const centerHit: { fn: CenterRaycast | null } = { fn: null }

/**
 * The closest size / rotation to the one requested that a charm can take without moving any
 * charm on the open nail (registered by the editor canvas; used by the sliders and by
 * pinch / twist). `shortest` turns the short way round, as a twist does.
 */
export const charmLimits: {
  scale: ((id: string, requested: number) => number) | null
  spin: ((id: string, requested: number, shortest: boolean) => number) | null
} = { scale: null, spin: null }
