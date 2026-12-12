export type Point = {
  x: number
  y: number
}

export type Detection = {
  width: number
  height: number
  mask: string
  score: number
  prompt: Point
  bounds: {
    x: number
    y: number
    width: number
    height: number
  }
  areaPixels: number
  promptSource: 'landmark' | 'center' | 'manual'
  duration: number
}
