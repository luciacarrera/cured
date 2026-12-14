import { segmentNailProfile } from './yoloNail'

export type ProfilePoint = {
  x: number
  y: number
}

export type ProfileView = 'front' | 'side'

export type ProfileResult = {
  points: ProfilePoint[]
  chordPixels: number
  risePixels: number
  arcPixels: number
  edgeStrength: number
  heightSamplesPixels?: number[]
  duration: number
  width: number
  height: number
}

export async function detectAutomaticProfile(
  source: string,
  view: ProfileView,
  onStatus: (status: string) => void,
) {
  const detection = await segmentNailProfile(source, onStatus)
  const mask = new Image()
  mask.src = detection.mask
  await mask.decode()

  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 640 / Math.max(mask.naturalWidth, mask.naturalHeight))
  const width = canvas.width = Math.round(mask.naturalWidth * scale)
  const height = canvas.height = Math.round(mask.naturalHeight * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  context.drawImage(mask, 0, 0, width, height)
  const rgba = context.getImageData(0, 0, width, height).data

  // Trace the visible free edge from the front, or the upper plate edge
  // when the finger is held horizontally in the side guide.
  const edge: ProfilePoint[] = []
  for (let x = 0; x < width; x++) {
    let top = height
    let bottom = -1
    for (let y = 0; y < height; y++) {
      if (rgba[(y * width + x) * 4 + 3] < 45) continue
      top = Math.min(top, y)
      bottom = y
    }
    if (bottom - top >= 2) edge.push({ x, y: view === 'front' ? bottom : top })
  }
  if (edge.length < 12) throw new Error('The nail edge was too small to trace.')

  const margin = Math.max(1, Math.round(edge.length * 0.08))
  const first = edge[margin]
  const last = edge[edge.length - 1 - margin]
  const dx = last.x - first.x
  const dy = last.y - first.y
  if (dx < edge.length * 0.7) throw new Error('The nail edge was interrupted.')
  const chord = Math.hypot(dx, dy)
  let peak = first
  let rise = 0
  const innerMargin = Math.round(edge.length * 0.20)
  for (let i = innerMargin; i < edge.length - innerMargin; i++) {
    const window = edge.slice(i - 2, i + 3)
    const y = window.map(point => point.y).sort((a, b) => a - b)[2]
    const x = edge[i].x
    const heightAboveChord = (dy * (x - first.x) - dx * (y - first.y)) / chord
    if (heightAboveChord > rise) {
      rise = heightAboveChord
      peak = { x, y }
    }
  }
  if (rise < 1 || rise > chord * 0.45) throw new Error('Could not confirm the nail arch.')
  const anchors = [first, last, peak].map(point => ({
    x: point.x * mask.naturalWidth / width,
    y: point.y * mask.naturalHeight / height,
  })) as [ProfilePoint, ProfilePoint, ProfilePoint]
  return { anchors, profile: fitGuidedProfile(...anchors, mask.naturalWidth, mask.naturalHeight) }
}

export async function detectProfile(
  source: string,
  view: ProfileView,
  anchors?: [ProfilePoint, ProfilePoint]
): Promise<ProfileResult> {

  const started = performance.now()

  const image = await new Promise<HTMLImageElement>(
    (resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = reject
      img.src = source
    }
  )

  const width = image.naturalWidth
  const height = image.naturalHeight

  const scale = Math.min(
    1, 640 / Math.max(width, height)
  )

  const w = Math.round(width * scale)
  const h = Math.round(height * scale)

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')

  ctx.drawImage(image, 0, 0, w, h)

  const rgba = ctx.getImageData(0, 0, w, h).data

  const gray = new Float32Array(w * h)

  for (let i = 0; i < w * h; i++) {
    gray[i] =
      rgba[i * 4] * 0.299 +
      rgba[i * 4 + 1] * 0.587 +
      rgba[i * 4 + 2] * 0.114
  }

  // Light smoothing to suppress camera noise.
  const smooth = new Float32Array(gray)

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let sum = 0

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          sum += gray[(y + dy) * w + x + dx]
        }
      }

      smooth[y * w + x] = sum / 9
    }
  }

  const edgeX = new Float32Array(w * h)
  const edgeY = new Float32Array(w * h)

  // Sobel image gradients.
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x

      edgeX[i] = Math.abs(
        smooth[i - w + 1] +
        2 * smooth[i + 1] +
        smooth[i + w + 1] -
        smooth[i - w - 1] -
        2 * smooth[i - 1] -
        smooth[i + w - 1]
      ) / 8

      edgeY[i] = Math.abs(
        smooth[i + w - 1] +
        2 * smooth[i + w] +
        smooth[i + w + 1] -
        smooth[i - w - 1] -
        2 * smooth[i - w] -
        smooth[i - w + 1]
      ) / 8
    }
  }

  // Default search region.
  // Manual anchors override these estimates.
  let a: ProfilePoint
  let b: ProfilePoint

  if (anchors) {
    a = {
      x: anchors[0].x * scale,
      y: anchors[0].y * scale,
    }

    b = {
      x: anchors[1].x * scale,
      y: anchors[1].y * scale,
    }

  } else if (view === 'front') {

    a = { x: w * 0.35, y: h * 0.50 }
    b = { x: w * 0.65, y: h * 0.50 }

  } else {

    // Assumes an upright finger with nail facing left.
    a = { x: w * 0.44, y: h * 0.26 }
    b = { x: w * 0.40, y: h * 0.50 }
  }

  const dx = b.x - a.x
  const dy = b.y - a.y

  const chord = Math.hypot(dx, dy)

  if (chord < 10) {
    throw new Error('Profile endpoints are too close.')
  }

  const nx = -dy / chord
  const ny = dx / chord

  const steps = Math.max(
    24, Math.min(160, Math.round(chord))
  )

  const radius = Math.max(
    8, Math.min(55, Math.round(chord * 0.30))
  )

  const states = radius * 2 + 1

  const parents = new Int16Array(steps * states)

  let previous = new Float32Array(states)
  previous.fill(-Infinity)
  previous[radius] = 0

  function gradient(x: number, y: number) {
    const ix = Math.round(x)
    const iy = Math.round(y)

    if (
      ix < 1 || iy < 1 ||
      ix >= w - 1 || iy >= h - 1
    ) return -1000

    const i = iy * w + ix

    return (
      Math.abs(nx) * edgeX[i] +
      Math.abs(ny) * edgeY[i]
    )
  }

  // Find a strong, continuous image-derived edge.
  for (let t = 1; t < steps; t++) {

    const u = t / (steps - 1)

    const current = new Float32Array(states)
    current.fill(-Infinity)

    for (let s = 0; s < states; s++) {

      const offset = s - radius

      const x = a.x + dx * u + nx * offset
      const y = a.y + dy * u + ny * offset

      const strength = gradient(x, y)

      for (let shift = -3; shift <= 3; shift++) {

        const old = s + shift

        if (old < 0 || old >= states) continue

        const score =
          previous[old] +
          strength -
          shift * shift * 0.65 -
          Math.abs(offset) * 0.045

        if (score > current[s]) {
          current[s] = score
          parents[t * states + s] = old
        }
      }
    }

    previous = current
  }

  // Anchor the extracted curve to its endpoints.
  let state = radius

  const offsets = new Float32Array(steps)

  for (let t = steps - 1; t >= 0; t--) {
    offsets[t] = state - radius

    if (t > 0) {
      state = parents[t * states + state]
    }
  }

  const points: ProfilePoint[] = []

  let edgeStrength = 0
  let risePixels = 0
  let arcPixels = 0

  for (let t = 0; t < steps; t++) {

    const u = t / (steps - 1)

    let offset = offsets[t]

    // Smooth small contour irregularities.
    if (t >= 2 && t < steps - 2) {
      offset =
        (offsets[t - 2] +
        2 * offsets[t - 1] +
        3 * offsets[t] +
        2 * offsets[t + 1] +
        offsets[t + 2]) / 9
    }

    const x = a.x + dx * u + nx * offset
    const y = a.y + dy * u + ny * offset

    if (x < 0 || y < 0 || x >= w || y >= h) {
      throw new Error('Profile extends outside the image.')
    }

    edgeStrength += Math.max(0, gradient(x, y))

    risePixels = Math.max(
      risePixels,
      Math.abs(offset) / scale
    )

    const point = {
      x: x / scale,
      y: y / scale,
    }

    if (points.length) {
      const last = points[points.length - 1]

      arcPixels += Math.hypot(
        point.x - last.x,
        point.y - last.y
      )
    }

    points.push(point)
  }

  return {
    points,
    chordPixels: chord / scale,
    risePixels,
    arcPixels,
    edgeStrength: edgeStrength / steps,
    duration: performance.now() - started,
    width,
    height,
  }
}

export function fitGuidedProfile(
  start: ProfilePoint,
  end: ProfilePoint,
  crown: ProfilePoint,
  width: number,
  height: number,
): ProfileResult {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const chordPixels = Math.hypot(dx, dy)
  if (chordPixels <= 10) throw new Error('Move the nail edges farther apart.')

  const x = crown.x - start.x
  const y = crown.y - start.y
  const peak = (dx * x + dy * y) / chordPixels ** 2
  const offset = (dx * y - dy * x) / chordPixels
  if (peak < 0.05 || peak > 0.95 || Math.abs(offset) < 1) {
    throw new Error('Choose a point between and above the two nail edges.')
  }

  const fractions = Array.from({ length: 65 }, (_, index) => index / 64)
  const risePixels = Math.abs(offset)
  const heightAt = (t: number) => {
    const ratio = t <= peak ? t / peak : (1 - t) / (1 - peak)
    return risePixels * (1 - Math.cos(Math.PI * ratio)) / 2
  }
  const heightSamplesPixels = fractions.map(heightAt)
  const points = [...fractions, peak].sort((a, b) => a - b).map(t => {
    const normal = heightAt(t) * Math.sign(offset)
    return {
      x: start.x + dx * t - dy / chordPixels * normal,
      y: start.y + dy * t + dx / chordPixels * normal,
    }
  })
  if (points.some(point => point.x < 0 || point.y < 0 || point.x >= width || point.y >= height)) {
    throw new Error('The guided curve leaves the photo. Choose points closer to the nail.')
  }
  const arcPixels = points.slice(1).reduce((arc, point, index) =>
    arc + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0)
  return {
    points, chordPixels, risePixels, arcPixels, heightSamplesPixels,
    edgeStrength: 0, duration: 0, width, height,
  }
}
