import { ort } from './onnxRuntime'
import { estimateVirtualScale, usableNailScale } from './virtualCalibration'
import type { VirtualCalibration } from './virtualCalibration'
import type { NailMeasurements } from './nailMeasurements'

export type DepthCandidate = 'indoor' | 'apple' | 'uni'

async function loadImage(source: string) {
  const image = new Image()
  image.src = source
  await image.decode()
  return image
}

export async function evaluateDepthCandidate(
  kind: DepthCandidate,
  checkpoint: File | string,
  source: string,
  mask: string,
  focalPixels?: number,
): Promise<VirtualCalibration> {
  if (kind === 'indoor' && !(focalPixels && focalPixels > 0)) {
    throw new Error('Enter the camera focal length in pixels for this photo.')
  }

  const [photo, overlay] = await Promise.all([loadImage(source), loadImage(mask)])
  const width = kind === 'apple' ? 1536 : kind === 'uni' ? 644 : 518
  const height = kind === 'apple' ? 1536 : kind === 'uni' ? 364 : 392
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(photo, 0, 0, width, height)
  const rgba = ctx.getImageData(0, 0, width, height).data
  const area = width * height
  const pixels = new Float32Array(area * 3)
  const means = kind === 'apple' ? [0.5, 0.5, 0.5] : [0.485, 0.456, 0.406]
  const deviations = kind === 'apple' ? [0.5, 0.5, 0.5] : [0.229, 0.224, 0.225]
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < area; i++) {
      pixels[channel * area + i] = (rgba[i * 4 + channel] / 255 - means[channel]) / deviations[channel]
    }
  }

  const options = { executionProviders: ['wasm'] }
  const session = typeof checkpoint === 'string'
    ? await ort.InferenceSession.create(checkpoint, options)
    : await ort.InferenceSession.create(await checkpoint.arrayBuffer(), options)
  const start = performance.now()
  try {
    const inputName = kind === 'uni' ? 'image' : 'pixel_values'
    const result = await session.run({ [inputName]: new ort.Tensor('float32', pixels, [1, 3, height, width]) })
    const durationMs = performance.now() - start
    const depth = kind === 'uni' ? result.depth : result.predicted_depth
    if (!depth || !(depth.data instanceof Float32Array)) throw new Error('Unexpected metric-depth output.')
    const [depthHeight, depthWidth] = depth.dims.slice(-2)
    Object.assign(canvas, { width: depthWidth, height: depthHeight })
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(overlay, 0, 0, depthWidth, depthHeight)
    const alpha = ctx.getImageData(0, 0, depthWidth, depthHeight).data
    let selected = 0
    const depths: number[] = []
    for (let i = 0; i < depthWidth * depthHeight; i++) {
      if (alpha[i * 4 + 3] < 45) continue
      selected++
      const z = depth.data[i]
      if (Number.isFinite(z) && z > 0) depths.push(z)
    }
    if (depths.length < 20 || depths.length / selected < 0.6) {
      throw new Error('Insufficient nail depth samples.')
    }
    depths.sort((a, b) => a - b)
    const distance = 1000 * depths[Math.floor(depths.length / 2)]
    let focal = Number(focalPixels)
    if (kind === 'apple') focal = Number(result.focallength_px?.data[0]) * photo.naturalWidth / width
    if (kind === 'uni') {
      const intrinsics = result.out_K?.data
      focal = (Number(intrinsics?.[0]) * photo.naturalWidth / width
        + Number(intrinsics?.[4]) * photo.naturalHeight / height) / 2
    }
    if (!Number.isFinite(focal) || focal <= 0) throw new Error('No valid focal length.')
    return {
      mmPerPixel: distance / focal,
      cameraDistanceMM: distance,
      focalLengthPixels: focal,
      validCoverage: depths.length / selected,
      reprojectionError: null,
      durationMs,
      verified: false,
      framing: 'full photo',
    }
  } finally {
    await session.release()
  }
}

async function estimateHostedScale(
  source: string, mask: string, signal: AbortSignal,
): Promise<{ model: string; data: VirtualCalibration }> {
  const started = performance.now()
  const [photo, overlay] = await Promise.all([loadImage(source), loadImage(mask)])
  const canvas = document.createElement('canvas')
  const ratio = Math.min(1, 1024 / Math.max(photo.naturalWidth, photo.naturalHeight))
  canvas.width = Math.round(photo.naturalWidth * ratio)
  canvas.height = Math.round(photo.naturalHeight * ratio)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  context.drawImage(photo, 0, 0, canvas.width, canvas.height)
  const image = canvas.toDataURL('image/jpeg', 0.86)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingEnabled = false
  context.drawImage(overlay, 0, 0, canvas.width, canvas.height)
  const response = await fetch(`${import.meta.env.VITE_CURED_SCALE_ORIGIN?.replace(/\/$/, '') || ''}/api/scale`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ photo: image, mask: canvas.toDataURL('image/png') }),
    signal,
  })
  if (!response.ok) throw new Error('The preview server could not estimate nail size.')
  const result = await response.json()
  const marker = result.method === 'marker'
  const data: VirtualCalibration = {
    mmPerPixel: Number(result.mmPerPixel) * ratio,
    cameraDistanceMM: marker ? 0 : Number(result.cameraDistanceMM),
    focalLengthPixels: marker ? 0 : Number(result.focalLengthPixels) / ratio,
    validCoverage: Number(result.validCoverage),
    durationMs: performance.now() - started,
    reprojectionError: null,
    verified: false,
    framing: 'full photo',
    placement: marker && result.placement ? {
      aligned: result.placement.aligned === true,
      points: (result.placement.points as [number, number][]).map(([x, y]) =>
        [x * photo.naturalWidth / canvas.width, y * photo.naturalHeight / canvas.height]),
    } : undefined,
  }
  const size = Number(result.markerSideMM) === 31.75 ? '1¼ in' : '30 mm'
  return { model: marker ? `${size} photo marker` : 'UniDepth V2 Small', data }
}

export const isPhotoMarker = (model?: string) => Boolean(model?.endsWith(' photo marker'))

export async function estimateAutomaticScale(
  source: string,
  mask: string,
  geometry: NailMeasurements,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (import.meta.env.VITE_CURED_SCALE_ORIGIN || import.meta.env.DEV) {
    return estimateHostedScale(source, mask, signal)
  }
  // Phones use the smaller checkpoint. A second, much larger download
  // after failure delays recovery and can exceed mobile browser memory.
  if (matchMedia('(pointer: coarse)').matches) {
    const data = await estimateVirtualScale(source, mask, geometry, signal)
    return { model: 'MoGe-2 Small', data }
  }

  // Prefer the model that was closest on the local nail comparison.
  const uniDepthUrl = import.meta.env.BASE_URL + 'models/unidepth-v2-small.onnx'
  try {
    const data = await evaluateDepthCandidate('uni', uniDepthUrl, source, mask)
    signal.throwIfAborted()
    if (usableNailScale(geometry, data.mmPerPixel)) {
      return { model: 'UniDepth V2 Small', data }
    }
  } catch {
    signal.throwIfAborted()
  }

  const data = await estimateVirtualScale(source, mask, geometry, signal)
  return { model: 'MoGe-2 Small', data }
}
