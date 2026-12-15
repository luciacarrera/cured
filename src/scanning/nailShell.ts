import { BufferGeometry, Float32BufferAttribute } from 'three'
import type { NailMeasurements } from './nailMeasurements'

export type CalibratedOutline = {
  measurement: NailMeasurements
  mmPerPixel: number
  method: 'reference' | 'width' | 'ai'
}

export type CalibratedProfile = {
  chordMM: number
  riseMM: number
  samplesMM: number[]
}

export function buildNailShell(
  outline: CalibratedOutline,
  front: CalibratedProfile,
  side: CalibratedProfile,
) {
  const { measurement, mmPerPixel } = outline
  const length = measurement.lengthPixels * mmPerPixel
  const width = measurement.maxWidthPixels * mmPerPixel
  if (![length, width].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('A positive nail length and width are required.')
  }
  const frontRise = front.riseMM * width / front.chordMM
  const sideRise = side.riseMM
  if (![frontRise, sideRise].every(value => Number.isFinite(value) && value >= 0)) {
    throw new Error('The nail curvature measurements are invalid.')
  }

  return buildMeasuredShell({ length, width, frontRise, sideRise })
}

export const TIP_SHAPES = {
  oval: 'Oval',
  square: 'Square',
  'soft-square': 'Soft square',
  almond: 'Almond',
  coffin: 'Coffin / ballerina',
  stiletto: 'Stiletto',
} as const

export type TipShape = keyof typeof TIP_SHAPES
export type NailTip = { shape: TipShape; extension: number }
export type MeasuredNail = {
  length: number
  width: number
  frontRise: number
  sideRise: number
  tip?: NailTip
  /** Built from a standard size rather than scanned, so it has no natural tip to go back to. */
  standard?: boolean
}

/** The longest tip, in mm past the nail bed. */
export const MAX_TIP_MM = 12

/** Shorter than this, the shape can't form: an almond needs room to come to a point. */
export const TIP_MIN_MM: Record<TipShape, number> = {
  square: 1,
  'soft-square': 1,
  oval: 3,
  almond: 7,
  coffin: 6,
  stiletto: 8,
}

/**
 * An almond's width along its tip, from 1 (the free edge) at progress 0 to the point at 1.
 * The sides are a pointed arch: two circular arcs, each centred across the nail, so they
 * curve in smoothly. A small circle meets both arcs to round off the point without a knob.
 * `height` is the tip's length in half-widths of the nail.
 */
function almondWidth(progress: number, height: number) {
  // Too short for an arch: an elliptical end instead.
  if (height <= 1) return Math.sqrt(Math.max(0, 1 - progress ** 2))
  const offset = (height ** 2 - 1) / 2 // arc centre, across the nail from this side
  const radius = 1 + offset
  const tip = 0.28 // radius of the rounded point
  const tipCentre = Math.sqrt((radius - tip) ** 2 - offset ** 2)
  const apex = tipCentre + tip
  const touch = (radius * tipCentre) / (radius - tip) // where the point's circle meets the arc
  const z = progress * apex
  return z <= touch
    ? Math.sqrt(Math.max(0, radius ** 2 - z ** 2)) - offset
    : Math.sqrt(Math.max(0, tip ** 2 - (z - tipCentre) ** 2))
}

export function buildMeasuredShell({ length, width, frontRise, sideRise, tip, standard }: MeasuredNail) {
  const bedRows = 80
  const extension = tip?.extension ?? 0
  const extensionRows = extension > 0 ? Math.max(12, Math.ceil(extension * 6)) : 0
  const rows = bedRows + extensionRows
  const columns = 64
  const thickness = 0.8
  const cuticleRound = Math.min(length * 0.17, width * 0.4)
  const tipRound = Math.min(length * 0.11, width * 0.16)
  const layerSize = (rows + 1) * (columns + 1)
  const positions: number[] = []
  const shape = tip?.shape ?? 'soft-square'
  const endWidth = { square: 1, 'soft-square': 1, oval: 1, almond: 0, coffin: 0.56, stiletto: 0.045 }[shape]
  const roundness = { square: 0, 'soft-square': 0.27, oval: 0.82, almond: 0.3, coffin: 0.06, stiletto: 0.12 }[shape]
  // Never round deeper than the end is wide, or a narrow point (almond, stiletto) grows a spike.
  // An oval rounds by narrowing instead (below), so it has no cap.
  const capDepth = shape === 'oval' ? 0 : Math.min(extension * roundness, width * endWidth / 2)
  // An oval ends in a half-ellipse. On a standard nail it's at least about half the nail's
  // width deep, starting on the bed when the extension is shorter, so the sides run smoothly
  // into the end. A scanned nail keeps its full width over the whole bed, so the press-on
  // still covers the real nail: there the curve stays within the extension.
  const ovalDepth = standard
    ? Math.min(Math.max(extension, width * 0.45), extension + length * 0.5)
    : extension
  const total = length + extension

  for (const bottom of [false, true]) {
    for (let row = 0; row <= rows; row++) {
      const position = Math.min(1, row / bedRows)
      const flare = position ** 3 * (10 - 15 * position + 6 * position ** 2)
      const progress = row > bedRows ? (row - bedRows) / extensionRows : 0
      const taper = shape === 'stiletto' || shape === 'coffin'
        ? progress ** 1.25
        : shape === 'almond'
          ? 1 - Math.max(0.01, almondWidth(progress, (2 * extension) / width))
          : progress ** 2
      const fromEnd = total - (position * length + extension * progress)
      const oval = shape === 'oval' && extension > 0 && fromEnd < ovalDepth
        ? Math.max(0.01, Math.sqrt(1 - ((ovalDepth - fromEnd) / ovalDepth) ** 2))
        : 1
      const section = (0.76 + 0.24 * flare) * (1 - (1 - endWidth) * taper) * oval
      for (let column = 0; column <= columns; column++) {
        const across = column / columns * 2 - 1
        const corner = Math.max(0, (Math.abs(across) - 0.58) / 0.42)
        const cuticleInset = cuticleRound * (1 - Math.sqrt(Math.max(0, 1 - across ** 2)))
        // The bed's own rounded corners would leave a notch where an oval's curve starts.
        const tipInset = oval < 1 || (shape === 'oval' && extension > 0)
          ? 0
          : tipRound * (1 - Math.sqrt(Math.max(0, 1 - corner ** 2)))
        const cap = shape === 'soft-square' ? corner : Math.abs(across)
        const endInset = capDepth * (1 - Math.sqrt(Math.max(0, 1 - cap ** 2)))
        const z = -(position * length + cuticleInset * (1 - position) ** 4
          - tipInset * position ** 5 * (1 - progress)
          + extension * progress - endInset * progress)
        const transverse = frontRise * section * (1 - across * across)
        const longitudinal = sideRise * Math.sin(Math.PI * position)
        const y = transverse + longitudinal - (bottom ? thickness : 0)
        positions.push(across * width * section / 2, y, z)
      }
    }
  }

  const indices: number[] = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column
      const b = a + 1
      const c = a + columns + 1
      const d = c + 1
      indices.push(a, b, c, b, d, c)
      indices.push(a + layerSize, c + layerSize, b + layerSize, b + layerSize, c + layerSize, d + layerSize)
    }
  }

  // Walk the top boundary in its face winding and close each edge.
  const perimeter: number[] = []
  for (let column = 0; column < columns; column++) perimeter.push(column)
  for (let row = 0; row < rows; row++) perimeter.push(row * (columns + 1) + columns)
  for (let column = columns; column > 0; column--) perimeter.push(rows * (columns + 1) + column)
  for (let row = rows; row > 0; row--) perimeter.push(row * (columns + 1))
  perimeter.forEach((a, index) => {
    const b = perimeter[(index + 1) % perimeter.length]
    indices.push(b, a, a + layerSize, b, a + layerSize, b + layerSize)
  })

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  return geometry
}

/**
 * The nail seen from above, as [x, z] points around its edge (cuticle at z = 0, free edge
 * toward -z), traced from the same mesh that gets printed.
 */
export function nailOutline(nail: MeasuredNail): [number, number][] {
  const geometry = buildMeasuredShell(nail)
  const positions = geometry.getAttribute('position')
  const columns = 64
  const rows = positions.count / 2 / (columns + 1) - 1
  const at = (row: number, column: number): [number, number] => {
    const i = row * (columns + 1) + column
    return [positions.getX(i), positions.getZ(i)]
  }
  const points: [number, number][] = []
  for (let row = 0; row <= rows; row++) points.push(at(row, 0))
  for (let column = 1; column <= columns; column++) points.push(at(rows, column))
  for (let row = rows - 1; row >= 0; row--) points.push(at(row, columns))
  for (let column = columns - 1; column > 0; column--) points.push(at(0, column))
  geometry.dispose()
  return points
}
