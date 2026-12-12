import type { SurfaceHit } from './placement'

export type ViewMode = 'left' | 'top' | 'right' | 'bottom' | 'rotate'
/** The preset camera angles (everything except free rotation). */
export type FixedView = Exclude<ViewMode, 'rotate'>

/**
 * The editor canvas registers a function that raycasts from a screen point onto
 * its nail. Dragging charms in from the palette (which happens outside React Three Fiber) uses
 * it to find where a charm was dropped.
 */
type Raycast = (clientX: number, clientY: number) => SurfaceHit | null
type CenterRaycast = () => SurfaceHit | null

export const screenHit: { fn: Raycast | null } = { fn: null }
/** Hit at the centre of the nail (used for tap-to-add). */
export const centerHit: { fn: CenterRaycast | null } = { fn: null }

/**
 * The size closest to `requested` that a charm can grow to without moving any charm on the
 * open nail (registered by the editor canvas; used by the Size slider and pinch).
 */
export const scaleLimit: { fn: ((id: string, requested: number) => number) | null } = { fn: null }
