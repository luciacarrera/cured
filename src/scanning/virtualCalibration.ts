import type { NailMeasurements } from './nailMeasurements'
import { ort } from './onnxRuntime'

export type VirtualCalibration = {
  mmPerPixel: number
  cameraDistanceMM: number
  focalLengthPixels: number
  validCoverage: number
  reprojectionError: number | null
  durationMs: number
  verified: boolean
  framing: 'full photo' | 'fingertip'
  placement?: { aligned: boolean; points: [number, number][] }
}

type Crop = { x: number; y: number; width: number; height: number }

type Geometry = {
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  points: Float32Array
  valid: Float32Array
  scale: number
  focal: number
  shift: number
  error: number
  duration: number
}

let sessionPromise: Promise<ort.InferenceSession> | null = null

let cachedSource = ''
const geometryCache = new Map<string, Promise<Geometry>>()

function getSession() {
  if (!sessionPromise) {
    sessionPromise = fetch(import.meta.env.BASE_URL + 'models/moge/model.onnx', {
      signal: AbortSignal.timeout(90_000),
    }).then(response => {
      if (!response.ok) throw new Error('Could not download the scale model.')
      return response.arrayBuffer()
    }).then(model => ort.InferenceSession.create(model, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    })).catch(error => {
      sessionPromise = null
      throw error
    })
  }

  return sessionPromise
}

async function loadImage(source: string) {
  const image = new Image()
  image.src = source
  await image.decode()
  return image
}

function median(values: number[]) {
  values.sort((a, b) => a - b)

  const n = values.length

  return n % 2
    ? values[Math.floor(n / 2)]
    : (values[n / 2 - 1] + values[n / 2]) / 2
}

function recoverCamera(
  points: Float32Array,
  valid: Float32Array,
  w: number,
  h: number
) {
  let aa = 0
  let ab = 0
  let bb = 0
  let ac = 0
  let bc = 0
  let count = 0

  const diagonal = Math.hypot(w, h) / 2

  function accumulate(
    a: number,
    b: number,
    c: number
  ) {
    aa += a * a
    ab += a * b
    bb += b * b
    ac += a * c
    bc += b * c
  }

  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const i = y * w + x

      if (valid[i] <= 0.5) continue

      const X = points[i * 3]
      const Y = points[i * 3 + 1]
      const Z = points[i * 3 + 2]

      if (![X, Y, Z].every(Number.isFinite)) continue

      const u = (x + 0.5 - w / 2) / diagonal
      const v = (y + 0.5 - h / 2) / diagonal

      accumulate(X, -u, u * Z)
      accumulate(Y, -v, v * Z)

      count++
    }
  }

  const determinant = aa * bb - ab * ab

  if (
    count < 30 ||
    Math.abs(determinant) < 1e-10
  ) {
    throw new Error('Camera recovery failed')
  }

  let focal =
    (ac * bb - bc * ab) /
    determinant * diagonal

  let shift =
    (aa * bc - ab * ac) / determinant

  if (
    !Number.isFinite(focal) ||
    !Number.isFinite(shift) ||
    focal <= 0
  ) {
    throw new Error('Invalid camera geometry')
  }

  // The linear solve initializes the perspective reprojection fit used by MoGe.
  const samples: { x: number; y: number; z: number; u: number; v: number }[] = []
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const i = y * w + x
      const [px, py, z] = points.subarray(i * 3, i * 3 + 3)
      if (valid[i] > 0.5 && Number.isFinite(px + py + z)) {
        samples.push({ x: px, y: py, z, u: x + 0.5 - w / 2, v: y + 0.5 - h / 2 })
      }
    }
  }

  // For each candidate shift, the optimal focal length has a closed form.
  function fit(candidate: number) {
    let dot = 0
    let norm = 0
    let target = 0
    for (const { x, y, z, u, v } of samples) {
      const depth = z + candidate
      if (depth <= 0) return { focal, cost: Infinity }
      dot += (x * u + y * v) / depth
      norm += (x * x + y * y) / (depth * depth)
      target += u * u + v * v
    }
    return dot > 0 && norm > 0
      ? { focal: dot / norm, cost: target - dot * dot / norm }
      : { focal, cost: Infinity }
  }

  const minDepth = samples.reduce((minimum, sample) => Math.min(minimum, sample.z), Infinity)
  const lower = -minDepth + 1e-5
  shift = Math.max(shift, lower)
  let best = fit(shift)
  let step = Math.max(0.01, (shift - lower) / 2)
  for (let iteration = 0; iteration < 48 && step > 1e-6; iteration++) {
    const left = Math.max(lower, shift - step)
    const right = shift + step
    const leftFit = fit(left)
    const rightFit = fit(right)
    if (leftFit.cost < best.cost && leftFit.cost < rightFit.cost) {
      shift = left
      best = leftFit
    } else if (rightFit.cost < best.cost) {
      shift = right
      best = rightFit
    } else {
      step /= 2
    }
  }
  if (!Number.isFinite(best.cost)) throw new Error('Camera reprojection fit failed')
  focal = best.focal

  const errors: number[] = []

  for (let y = 0; y < h; y += 8) {
    for (let x = 0; x < w; x += 8) {
      const i = y * w + x

      if (valid[i] <= 0.5) continue

      const X = points[i * 3]
      const Y = points[i * 3 + 1]
      const Z = points[i * 3 + 2] + shift

      if (
        ![X, Y, Z].every(Number.isFinite) ||
        Z <= 0
      ) continue

      const px = focal * X / Z + w / 2
      const py = focal * Y / Z + h / 2

      errors.push(
        Math.hypot(px - x - 0.5, py - y - 0.5)
      )
    }
  }

  if (errors.length < 20) {
    throw new Error('Insufficient camera samples')
  }

  return {
    focal,
    shift,
    error: median(errors),
  }
}

async function predict(source: string, crop?: Crop, overrideSession?: ort.InferenceSession): Promise<Geometry> {
  const started = performance.now()

  const photo = await loadImage(source)

  const W = crop?.width ?? photo.naturalWidth
  const H = crop?.height ?? photo.naturalHeight

  const ratio = Math.min(1, 518 / Math.max(W, H))

  const w = Math.max(14, Math.round(W * ratio))
  const h = Math.max(14, Math.round(H * ratio))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h

  const ctx = canvas.getContext('2d')

  if (!ctx) throw new Error('Canvas unavailable')

  ctx.drawImage(photo, crop?.x ?? 0, crop?.y ?? 0, W, H, 0, 0, w, h)

  const rgba = ctx.getImageData(0, 0, w, h).data

  const n = w * h
  const rgb = new Float32Array(n * 3)

  for (let i = 0; i < n; i++) {
    rgb[i] = rgba[i * 4] / 255
    rgb[n + i] = rgba[i * 4 + 1] / 255
    rgb[2 * n + i] = rgba[i * 4 + 2] / 255
  }

  const session = overrideSession ?? await getSession()

  const outputs = await session.run({
    image: new ort.Tensor(
      'float32',
      rgb,
      [1, 3, h, w]
    ),
    num_tokens: new ort.Tensor(
      'int64',
      new BigInt64Array([1200n]),
      []
    ),
  })

  const tensor = outputs.points
  const maskTensor = outputs.mask
  const scaleTensor = outputs.scale ?? outputs.metric_scale

  if (!tensor || !maskTensor || !scaleTensor) {
    throw new Error('Unexpected model outputs')
  }

  const dims = tensor.dims
  const raw = tensor.data as Float32Array

  let pw: number
  let ph: number
  let points: Float32Array

  if (dims.length === 4 && dims[3] === 3) {
    ph = dims[1]
    pw = dims[2]
    points = Float32Array.from(raw)

  } else if (dims.length === 4 && dims[1] === 3) {
    ph = dims[2]
    pw = dims[3]

    const size = pw * ph
    points = new Float32Array(size * 3)

    for (let i = 0; i < size; i++) {
      points[i * 3] = raw[i]
      points[i * 3 + 1] = raw[size + i]
      points[i * 3 + 2] = raw[size * 2 + i]
    }

  } else {
    throw new Error(
      `Unexpected point dimensions: ${dims.join(',')}`
    )
  }

  const valid = Float32Array.from(
    maskTensor.data as Float32Array
  )

  const scale = Number(scaleTensor.data[0])

  if (
    valid.length !== pw * ph ||
    !Number.isFinite(scale) ||
    scale <= 0
  ) {
    throw new Error('Invalid geometry output')
  }

  const camera = recoverCamera(
    points, valid, pw, ph
  )

  return {
    width: pw,
    height: ph,
    originalWidth: W,
    originalHeight: H,
    points,
    valid,
    scale,
    focal: camera.focal,
    shift: camera.shift,
    error: camera.error,
    duration: performance.now() - started,
  }
}

function getGeometry(source: string, crop?: Crop) {
  if (cachedSource !== source) {
    cachedSource = source
    geometryCache.clear()
  }
  const key = crop ? [crop.x, crop.y, crop.width, crop.height].join(',') : 'full'
  const cached = geometryCache.get(key)
  if (cached) return cached
  const pending = predict(source, crop).catch(error => {
    if (geometryCache.get(key) === pending) geometryCache.delete(key)
    throw error
  })
  if (geometryCache.size >= 3) {
    const oldestCrop = [...geometryCache.keys()].find(item => item !== 'full')
    if (oldestCrop) geometryCache.delete(oldestCrop)
  }
  geometryCache.set(key, pending)
  return pending
}

async function estimateForFraming(
  source: string,
  mask: HTMLImageElement,
  signal?: AbortSignal,
  crop?: Crop,
  overrideSession?: ort.InferenceSession,
): Promise<VirtualCalibration> {
  signal?.throwIfAborted()

  const g = await (overrideSession ? predict(source, crop, overrideSession) : getGeometry(source, crop))

  signal?.throwIfAborted()

  const w = g.width
  const h = g.height

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h

  const ctx = canvas.getContext('2d')

  if (!ctx) throw new Error('Canvas unavailable')

  ctx.imageSmoothingEnabled = false
  ctx.drawImage(mask, crop?.x ?? 0, crop?.y ?? 0, g.originalWidth, g.originalHeight, 0, 0, w, h)

  const rgba = ctx.getImageData(0, 0, w, h).data

  const depths: number[] = []

  let selected = 0

  for (let i = 0; i < w * h; i++) {

    if (rgba[i * 4 + 3] < 45) continue

    selected++

    if (g.valid[i] <= 0.5) continue

    const z =
      (g.points[i * 3 + 2] + g.shift) *
      g.scale * 1000

    if (Number.isFinite(z) && z > 0) {
      depths.push(z)
    }
  }

  if (
    selected < 20 ||
    depths.length < 20 ||
    depths.length / selected < 0.6
  ) {
    throw new Error('Insufficient valid nail geometry')
  }

  const distance = median(depths)

  const fx = g.focal * g.originalWidth / w
  const fy = g.focal * g.originalHeight / h

  const focal = (fx + fy) / 2

  const mmPerPixel = distance / focal

  if (
    !Number.isFinite(mmPerPixel) ||
    mmPerPixel <= 0
  ) {
    throw new Error('Invalid estimated scale')
  }

  if (g.error > Math.hypot(w, h) * 0.03) {
    throw new Error('Unreliable camera geometry')
  }

  signal?.throwIfAborted()

  const result = {
    mmPerPixel,
    cameraDistanceMM: distance,
    focalLengthPixels: focal,
    validCoverage: depths.length / selected,
    reprojectionError: g.error,
    durationMs: g.duration,
    verified: false,
    framing: crop ? 'fingertip' as const : 'full photo' as const,
  }

  return result
}

function fingertipCrop(nail: NailMeasurements): Crop | undefined {
  const { width, height, contour } = nail
  let left = width
  let top = height
  let right = 0
  let bottom = 0
  for (const { x, y } of contour) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  if (right <= left || bottom <= top) return
  const block = Math.max(4, Math.round(Math.max(width, height) / 64))
  const half = Math.max(right - left, bottom - top) * 2
  const x = Math.max(0, Math.floor(((left + right) / 2 - half) / block) * block)
  const y = Math.max(0, Math.floor(((top + bottom) / 2 - half) / block) * block)
  const x2 = Math.min(width, Math.ceil(((left + right) / 2 + half) / block) * block)
  const y2 = Math.min(height, Math.ceil(((top + bottom) / 2 + half) / block) * block)
  if ((x2 - x) * (y2 - y) > width * height * 0.85) return
  return { x, y, width: x2 - x, height: y2 - y }
}

export function usableNailScale(nail: NailMeasurements, scale: number) {
  const length = nail.lengthPixels * scale
  const width = nail.maxWidthPixels * scale
  return length >= 3 && length <= 30 && width >= 3 && width <= 25
}

export async function estimateVirtualScale(
  source: string,
  mask: string,
  nail: NailMeasurements,
  signal?: AbortSignal,
): Promise<VirtualCalibration> {
  const image = await loadImage(mask)
  let full: VirtualCalibration | undefined
  let fullError: unknown
  try {
    full = await estimateForFraming(source, image, signal)
    if (usableNailScale(nail, full.mmPerPixel)) return full
  } catch (error) {
    signal?.throwIfAborted()
    fullError = error
  }

  const crop = fingertipCrop(nail)
  if (crop) {
    try {
      const close = await estimateForFraming(source, image, signal, crop)
      return usableNailScale(nail, close.mmPerPixel) ? close : full ?? close
    } catch (error) {
      signal?.throwIfAborted()
      if (!full) throw error
    }
  }
  if (full) return full
  throw fullError ?? new Error('No usable nail scale')
}

export async function compareMoGeBase(source: string, mask: string, file: File): Promise<VirtualCalibration> {
  const session = await ort.InferenceSession.create(await file.arrayBuffer(), { executionProviders: ['wasm'] })
  try {
    return await estimateForFraming(source, await loadImage(mask), undefined, undefined, session)
  } finally {
    await session.release()
  }
}
