export type MeasurementPoint = {
  x: number
  y: number
}

export type WidthSample = {
  position: number
  widthPixels: number
  start: MeasurementPoint
  end: MeasurementPoint
}

export type NailMeasurements = {
  width: number
  height: number
  lengthPixels: number
  maxWidthPixels: number
  minInteriorWidthPixels: number
  widestSection: WidthSample
  narrowestSection: WidthSample
  proximalCandidateWidthPixels: number
  distalCandidateWidthPixels: number
  areaPixels: number
  axisAngle: number
  axisRatio: number
  widths: WidthSample[]
  axis: [MeasurementPoint, MeasurementPoint]
  bedAxis: [MeasurementPoint, MeasurementPoint]
  contour: MeasurementPoint[]
  refinedMask: string
}

async function loadImage(source: string) {
  return new Promise<HTMLImageElement>(
    (resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = reject
      image.src = source
    }
  )
}

export async function analyzeNail(
  maskSource: string,
  refine = true,
  orientation: 'automatic' | 'upright' = 'automatic',
): Promise<NailMeasurements> {

  const image = await loadImage(maskSource)

  const width = image.naturalWidth
  const height = image.naturalHeight

  const scale = Math.min(
    1, 1000 / Math.max(width, height)
  )

  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')

  ctx.imageSmoothingEnabled = false
  ctx.drawImage(image, 0, 0, w, h)

  const rgba = ctx.getImageData(0, 0, w, h).data

  let mask = new Uint8Array(w * h)

  let xMin = w
  let xMax = -1
  let yMin = h
  let yMax = -1

  for (let i = 0; i < mask.length; i++) {
    if (rgba[i * 4 + 3] < 45) continue

    mask[i] = 1

    const x = i % w
    const y = Math.floor(i / w)

    xMin = Math.min(xMin, x)
    xMax = Math.max(xMax, x)
    yMin = Math.min(yMin, y)
    yMax = Math.max(yMax, y)
  }

  if (xMax < xMin || yMax < yMin) {
    throw new Error('Empty nail mask')
  }

  // Conservative morphological closing.
  const radius = Math.max(
    1,
    Math.min(
      5,
      Math.round(
        Math.min(xMax - xMin, yMax - yMin) * 0.025
      )
    )
  )

  function morphology(
    input: Uint8Array,
    dilate: boolean
  ) {
    const output = new Uint8Array(w * h)

    for (
      let y = Math.max(0, yMin - radius * 2);
      y <= Math.min(h - 1, yMax + radius * 2);
      y++
    ) {
      for (
        let x = Math.max(0, xMin - radius * 2);
        x <= Math.min(w - 1, xMax + radius * 2);
        x++
      ) {

        let value = dilate ? 0 : 1

        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {

            if (dx * dx + dy * dy > radius * radius) {
              continue
            }

            const xx = x + dx
            const yy = y + dy

            const pixel =
              xx >= 0 && yy >= 0 &&
              xx < w && yy < h
                ? input[yy * w + xx]
                : 0

            value = dilate
              ? Math.max(value, pixel)
              : Math.min(value, pixel)
          }
        }

        output[y * w + x] = value
      }
    }

    return output
  }

  if (refine) {
    mask = morphology(
      morphology(mask, true),
      false
    )
  }

  // Keep the largest connected component.
  const visited = new Uint8Array(w * h)
  let largest: number[] = []

  for (let i = 0; i < mask.length; i++) {

    if (!mask[i] || visited[i]) continue

    const queue = [i]
    visited[i] = 1

    for (let k = 0; k < queue.length; k++) {

      const p = queue[k]
      const x = p % w
      const y = Math.floor(p / w)

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {

          const xx = x + dx
          const yy = y + dy

          if (
            xx < 0 || yy < 0 ||
            xx >= w || yy >= h
          ) continue

          const j = yy * w + xx

          if (mask[j] && !visited[j]) {
            visited[j] = 1
            queue.push(j)
          }
        }
      }
    }

    if (queue.length > largest.length) {
      largest = queue
    }
  }

  if (largest.length < 30) {
    throw new Error('Nail region is too small')
  }

  mask = new Uint8Array(w * h)

  for (const i of largest) {
    mask[i] = 1
  }

  // PCA orientation from foreground pixels.
  let cx = 0
  let cy = 0

  for (const i of largest) {
    cx += i % w
    cy += Math.floor(i / w)
  }

  cx /= largest.length
  cy /= largest.length

  let xx = 0
  let xy = 0
  let yy = 0

  for (const i of largest) {

    const dx = i % w - cx
    const dy = Math.floor(i / w) - cy

    xx += dx * dx
    xy += dx * dy
    yy += dy * dy
  }

  let angle = 0.5 * Math.atan2(
    2 * xy, xx - yy
  )

  const spread = Math.hypot(xx - yy, 2 * xy)

  const axisRatio =
    (xx + yy + spread) /
    Math.max(0.001, xx + yy - spread)

  // Choose the direction pointing upward in the image.
  // This assumes the nail tip is positioned upward.
  // Select the axis closest to the upright finger direction.
  if (Math.abs(Math.cos(angle)) > Math.abs(Math.sin(angle))) {
    angle += Math.PI / 2
  }

  if (Math.sin(angle) > 0) {
    angle += Math.PI
  }

  const upright = orientation === 'upright'
  if (upright) angle = -Math.PI / 2
  const ux = upright ? 0 : Math.cos(angle)
  const uy = upright ? -1 : Math.sin(angle)

  const vx = -uy
  const vy = ux

  let minU = Infinity
  let maxU = -Infinity

  const projected = largest.map(i => {

    const dx = i % w - cx
    const dy = Math.floor(i / w) - cy

    const u = dx * ux + dy * uy
    const v = dx * vx + dy * vy

    minU = Math.min(minU, u)
    maxU = Math.max(maxU, u)

    return { u, v }
  })

  const length = maxU - minU

  if (length < 5) {
    throw new Error('Insufficient nail length')
  }

  function toImage(
    u: number,
    v: number
  ): MeasurementPoint {
    return {
      x: (cx + ux * u + vx * v) / scale,
      y: (cy + uy * u + vy * v) / scale,
    }
  }

  // Sample 91 cross sections from 5% to 95%.
  const widths: WidthSample[] = []

  for (let k = 5; k <= 95; k++) {

    const position = k / 100
    const targetU = minU + length * position
    // Upright measurements use both edges from the same image row.
    const u = upright ? cy - Math.round(cy - targetU) : targetU
    const band = upright ? 0.25 : Math.max(0.75, length * 0.006)

    let minV = Infinity
    let maxV = -Infinity

    for (const p of projected) {

      if (Math.abs(p.u - u) > band) continue

      minV = Math.min(minV, p.v)
      maxV = Math.max(maxV, p.v)
    }

    if (!Number.isFinite(minV)) continue

    widths.push({
      position,
      widthPixels: (maxV - minV) / scale,
      start: toImage(u, minV),
      end: toImage(u, maxV),
    })
  }

  if (!widths.length) {
    throw new Error('Width extraction failed')
  }

  const interior = widths.filter(
    p => p.position >= 0.15 &&
         p.position <= 0.85
  )

  const nearest = (position: number) =>
    widths.reduce((a, b) =>
      Math.abs(a.position - position) <
      Math.abs(b.position - position) ? a : b
    ).widthPixels

  // Measure through the center of the nail instead of between its outermost
  // projected pixels. Parallel slices suppress an isolated corner or spur.
  const widestSection = widths.reduce((widest, sample) =>
    sample.widthPixels > widest.widthPixels ? sample : widest)
  const narrowestSection = (interior.length ? interior : widths).reduce((narrowest, sample) =>
    sample.widthPixels < narrowest.widthPixels ? sample : narrowest)
  const maxWidthPixels = widestSection.widthPixels
  const offset = Math.max(1, maxWidthPixels * scale * 0.04)
  const spans = [-offset, 0, offset].flatMap(center => {
    let first = Infinity
    let last = -Infinity
    for (const { u, v } of projected) {
      if (Math.abs(v - center) > 0.8) continue
      first = Math.min(first, u)
      last = Math.max(last, u)
    }
    return last - first >= 5 ? [{ first, last }] : []
  })
  const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const bedAxis: [MeasurementPoint, MeasurementPoint] = spans.length
    ? [toImage(middle(spans.map(span => span.first)), 0), toImage(middle(spans.map(span => span.last)), 0)]
    : [toImage(minU, 0), toImage(maxU, 0)]

  // Extract actual mask boundary.
  const contour: MeasurementPoint[] = []

  const overlay = ctx.createImageData(w, h)

  for (const i of largest) {

    const x = i % w
    const y = Math.floor(i / w)

    const edge =
      x === 0 || y === 0 ||
      x === w - 1 || y === h - 1 ||
      !mask[i - 1] ||
      !mask[i + 1] ||
      !mask[i - w] ||
      !mask[i + w]

    overlay.data[i * 4] = 58
    overlay.data[i * 4 + 1] = 154
    overlay.data[i * 4 + 2] = 217
    overlay.data[i * 4 + 3] = edge ? 255 : 90

    if (edge) {
      contour.push({
        x: x / scale,
        y: y / scale,
      })
    }
  }

  ctx.putImageData(overlay, 0, 0)

  return {
    width,
    height,
    lengthPixels: length / scale,
    maxWidthPixels,
    minInteriorWidthPixels: narrowestSection.widthPixels,
    widestSection,
    narrowestSection,
    proximalCandidateWidthPixels: nearest(0.2),
    distalCandidateWidthPixels: nearest(0.8),
    areaPixels: largest.length / (scale * scale),
    axisAngle: angle,
    axisRatio,
    widths,
    axis: [
      toImage(minU, 0),
      toImage(maxU, 0),
    ],
    bedAxis,
    contour,
    refinedMask: canvas.toDataURL('image/png'),
  }
}
