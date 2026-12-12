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
export type MeasuredNail = { length: number; width: number; frontRise: number; sideRise: number; tip?: NailTip }

export function buildMeasuredShell({ length, width, frontRise, sideRise, tip }: MeasuredNail) {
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
  const endWidth = { square: 1, 'soft-square': 1, oval: 0.76, almond: 0.34, coffin: 0.56, stiletto: 0.045 }[shape]
  const roundness = { square: 0, 'soft-square': 0.27, oval: 0.82, almond: 0.68, coffin: 0.06, stiletto: 0.12 }[shape]

  for (const bottom of [false, true]) {
    for (let row = 0; row <= rows; row++) {
      const position = Math.min(1, row / bedRows)
      const flare = position ** 3 * (10 - 15 * position + 6 * position ** 2)
      const progress = row > bedRows ? (row - bedRows) / extensionRows : 0
      const taper = shape === 'stiletto' || shape === 'coffin'
        ? progress ** 1.25
        : progress ** 2
      const section = (0.76 + 0.24 * flare) * (1 - (1 - endWidth) * taper)
      for (let column = 0; column <= columns; column++) {
        const across = column / columns * 2 - 1
        const corner = Math.max(0, (Math.abs(across) - 0.58) / 0.42)
        const cuticleInset = cuticleRound * (1 - Math.sqrt(Math.max(0, 1 - across ** 2)))
        const tipInset = tipRound * (1 - Math.sqrt(Math.max(0, 1 - corner ** 2)))
        const cap = shape === 'soft-square' ? corner : Math.abs(across)
        const endInset = extension * roundness * (1 - Math.sqrt(Math.max(0, 1 - cap ** 2)))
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
