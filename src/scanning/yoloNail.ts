import { ort } from './onnxRuntime'
import type { Detection, Point } from './detectionTypes'

const SIZE = 768

let sessionPromise: Promise<ort.InferenceSession> | null = null
let alternateSession: Promise<ort.InferenceSession> | null = null

function getAlternateSession() {
  alternateSession ??= ort.InferenceSession.create(
    import.meta.env.BASE_URL + 'models/nails-alt.onnx',
    { executionProviders: ['wasm'] },
  ).catch(error => {
    alternateSession = null
    throw error
  })
  return alternateSession
}

export async function segmentNailProfile(source: string, onStatus: (status: string) => void) {
  const session = await getAlternateSession()
  return detectNail(source, onStatus, undefined, session, true, false)
}

function getSession() {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(
      import.meta.env.BASE_URL + 'models/nail-seg.onnx',
      { executionProviders: ['wasm'] }
    ).catch(error => {
      sessionPromise = null
      throw error
    })
  }

  return sessionPromise
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = source
  })
}

type Candidate = {
  index: number
  score: number
  x1: number
  y1: number
  x2: number
  y2: number
}

function overlap(a: Candidate, b: Candidate) {
  const w = Math.max(
    0,
    Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)
  )

  const h = Math.max(
    0,
    Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)
  )

  const intersection = w * h

  const union =
    (a.x2 - a.x1) * (a.y2 - a.y1) +
    (b.x2 - b.x1) * (b.y2 - b.y1) -
    intersection

  return intersection / Math.max(union, 0.00001)
}

export async function yoloSegment(
  source: string,
  onStatus: (status: string) => void,
  manualPoint?: Point,
  candidateSession?: ort.InferenceSession,
  guidedCapture = false,
): Promise<Detection> {
  try {
    return await detectNail(source, onStatus, manualPoint, candidateSession, guidedCapture, false)
  } catch (error) {
    if (!(error instanceof NailMiss) || (!guidedCapture && !manualPoint)) throw error
    if (!candidateSession && guidedCapture) {
      onStatus('Trying the alternate nail detector…')
      try {
        // This model found the natural nail in the full frame on the failed phone scan.
        const alternate = await getAlternateSession()
        return await detectNail(source, onStatus, manualPoint, alternate, true, false)
      } catch (alternateError) {
        console.debug('Alternate nail detector did not return a selection', alternateError)
      }
    }
    return await detectNail(source, onStatus, manualPoint, candidateSession, guidedCapture, true)
  }
}

class NailMiss extends Error {}

async function detectNail(
  source: string,
  onStatus: (status: string) => void,
  manualPoint: Point | undefined,
  candidateSession: ort.InferenceSession | undefined,
  guidedCapture: boolean,
  closeup: boolean,
): Promise<Detection> {
  const started = performance.now()

  onStatus(closeup ? 'Checking a closer view of the nail…' : 'Preparing nail detector…')

  const session = candidateSession ?? await getSession()
  const inputMeta = session.inputMetadata[0]
  const shape = inputMeta?.isTensor ? inputMeta.shape : []
  const size = typeof shape[3] === 'number' ? shape[3] : SIZE
  if (typeof shape[2] === 'number' && shape[2] !== size) throw new Error('Expected square YOLO model input.')
  const image = await loadImage(source)

  const width = image.naturalWidth
  const height = image.naturalHeight

  // Keep mask coordinates in the original photo for measurements and depth.
  const cropWidth = closeup ? Math.round(width * 0.48) : width
  const cropHeight = closeup ? Math.round(height * 0.65) : height
  const centerX = manualPoint?.x ?? width / 2
  const centerY = manualPoint?.y ?? height * 0.43
  const cropX = closeup ? Math.round(Math.max(0, Math.min(width - cropWidth, centerX - cropWidth / 2))) : 0
  const cropY = closeup ? Math.round(Math.max(0, Math.min(height - cropHeight, centerY - cropHeight / 2))) : 0
  const scale = Math.min(size / cropWidth, size / cropHeight)
  const resizedW = Math.round(cropWidth * scale)
  const resizedH = Math.round(cropHeight * scale)
  const letterboxX = Math.floor((size - resizedW) / 2)
  const letterboxY = Math.floor((size - resizedH) / 2)
  const padX = letterboxX - cropX * scale
  const padY = letterboxY - cropY * scale

  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')

  ctx.fillStyle = 'rgb(114,114,114)'
  ctx.fillRect(0, 0, size, size)

  ctx.drawImage(
    image,
    cropX, cropY, cropWidth, cropHeight,
    letterboxX,
    letterboxY,
    resizedW,
    resizedH
  )

  const rgba = ctx.getImageData(
    0, 0, size, size
  ).data

  const pixels = size * size
  const input = new Float32Array(3 * pixels)

  // RGB, CHW, normalized to 0–1.
  for (let i = 0; i < pixels; i++) {
    input[i] = rgba[i * 4] / 255
    input[pixels + i] = rgba[i * 4 + 1] / 255
    input[pixels * 2 + i] = rgba[i * 4 + 2] / 255
  }

  onStatus('Detecting nail plates…')

  const outputs = await session.run({
    images: new ort.Tensor(
      'float32',
      input,
      [1, 3, size, size]
    ),
  })

  const prediction = outputs.output0
  const prototypes = outputs.output1
  if (!prediction || !prototypes || prototypes.dims.length !== 4 ||
      prototypes.dims[2] !== prototypes.dims[3] || prediction.dims[1] !== 5 + prototypes.dims[1]) {
    throw new Error('Expected a single-class YOLO segmentation export.')
  }
  const channels = prototypes.dims[1]
  const protoSize = prototypes.dims[2]

  const pred = prediction.data as Float32Array
  const proto = prototypes.data as Float32Array

  const count = Number(prediction.dims[2])

  const candidates: Candidate[] = []

  // [cx, cy, width, height, score, 32 coefficients]
  for (let i = 0; i < count; i++) {
    const score = pred[4 * count + i]

    if (score < 0.25) continue

    const cx = pred[i]
    const cy = pred[count + i]
    const w = pred[2 * count + i]
    const h = pred[3 * count + i]

    if (w <= 0 || h <= 0) continue

    candidates.push({
      index: i,
      score,
      x1: cx - w / 2,
      y1: cy - h / 2,
      x2: cx + w / 2,
      y2: cy + h / 2,
    })
  }

  candidates.sort((a, b) => b.score - a.score)

  // Non-maximum suppression.
  const selected: Candidate[] = []

  for (const item of candidates) {
    if (selected.every(
      other => overlap(item, other) < 0.45
    )) {
      selected.push(item)
    }

    if (selected.length >= 10) break
  }

  if (!selected.length) {
    throw new NailMiss(
      'No nail detected. Try a sharper, closer photo.'
    )
  }

  // Select the nail nearest the image center,
  // or the location tapped by the user.
  const targetX =
    (manualPoint?.x ?? width / 2) * scale + padX

  const targetY =
    (manualPoint?.y ?? height * (guidedCapture ? 0.43 : 0.5)) * scale + padY

  function distanceToTarget(box: Candidate) {
    const cx = (box.x1 + box.x2) / 2
    const cy = (box.y1 + box.y2) / 2

    const inside =
      targetX >= box.x1 &&
      targetX <= box.x2 &&
      targetY >= box.y1 &&
      targetY <= box.y2

    return Math.hypot(
      cx - targetX,
      cy - targetY
    ) + (manualPoint ? (!inside ? size : 0) : (1 - box.score) * size * 0.35)
  }

  if (guidedCapture && !manualPoint) {
    // Camera capture is cropped to the visible frame. Reject peripheral hits
    // and candidates too small to be aligned with the centered nail guide.
    const inGuide = selected.filter(box => {
      const x = ((box.x1 + box.x2) / 2 - padX) / (width * scale)
      const y = ((box.y1 + box.y2) / 2 - padY) / (height * scale)
      const span = Math.max(box.x2 - box.x1, box.y2 - box.y1)
      return Math.abs(x - 0.5) <= 0.16 && Math.abs(y - 0.5) <= 0.24
        && span >= Math.min(width, height) * scale * 0.075
    })
    if (!inGuide.length) {
      throw new NailMiss('No nail found inside the guide. Retake with the cuticle and tip centered.')
    }
    selected.splice(0, selected.length, ...inGuide)
  }

  if (manualPoint) {
    const tapped = selected.filter(box =>
      targetX >= box.x1 && targetX <= box.x2 && targetY >= box.y1 && targetY <= box.y2
    )
    if (!tapped.length) throw new NailMiss('No nail found at that point. Tap the center of the nail or retake.')
    selected.splice(0, selected.length, ...tapped)
  }

  selected.sort((a, b) =>
    distanceToTarget(a) - distanceToTarget(b)
  )

  const nail = selected[0]

  onStatus('Extracting nail boundary…')

  const coefficients = new Float32Array(channels)

  for (let c = 0; c < channels; c++) {
    coefficients[c] =
      pred[(5 + c) * count + nail.index]
  }

  const protoArea = protoSize * protoSize

  const probabilities = new Float32Array(protoArea)

  for (let y = 0; y < protoSize; y++) {
    for (let x = 0; x < protoSize; x++) {
      const i = y * protoSize + x

      const modelX = (x + 0.5) * size / protoSize
      const modelY = (y + 0.5) * size / protoSize

      if (
        modelX < nail.x1 ||
        modelX > nail.x2 ||
        modelY < nail.y1 ||
        modelY > nail.y2
      ) continue

      let sum = 0

      for (let c = 0; c < channels; c++) {
        sum +=
          coefficients[c] *
          proto[c * protoArea + i]
      }

      probabilities[i] =
        1 / (1 + Math.exp(-sum))
    }
  }

  // Bilinear interpolation of mask probabilities.
  function sample(x: number, y: number) {
    x = Math.max(0, Math.min(protoSize - 1, x))
    y = Math.max(0, Math.min(protoSize - 1, y))

    const x0 = Math.floor(x)
    const y0 = Math.floor(y)

    const x1 = Math.min(protoSize - 1, x0 + 1)
    const y1 = Math.min(protoSize - 1, y0 + 1)

    const dx = x - x0
    const dy = y - y0

    const a = probabilities[y0 * protoSize + x0]
    const b = probabilities[y0 * protoSize + x1]
    const c = probabilities[y1 * protoSize + x0]
    const d = probabilities[y1 * protoSize + x1]

    return (
      a * (1 - dx) * (1 - dy) +
      b * dx * (1 - dy) +
      c * (1 - dx) * dy +
      d * dx * dy
    )
  }

  // Convert the prediction back to original image coordinates.
  const minBoxX = Math.max(
    0, Math.floor((nail.x1 - padX) / scale)
  )

  const maxBoxX = Math.min(
    width - 1, Math.ceil((nail.x2 - padX) / scale)
  )

  const minBoxY = Math.max(
    0, Math.floor((nail.y1 - padY) / scale)
  )

  const maxBoxY = Math.min(
    height - 1, Math.ceil((nail.y2 - padY) / scale)
  )

  const binary = new Uint8Array(width * height)

  let minX = width
  let minY = height
  let maxX = 0
  let maxY = 0
  let areaPixels = 0

  for (let y = minBoxY; y <= maxBoxY; y++) {
    for (let x = minBoxX; x <= maxBoxX; x++) {
      const modelX = (x + 0.5) * scale + padX
      const modelY = (y + 0.5) * scale + padY

      if (
        modelX < nail.x1 ||
        modelX > nail.x2 ||
        modelY < nail.y1 ||
        modelY > nail.y2
      ) continue

      const px = modelX * protoSize / size - 0.5
      const py = modelY * protoSize / size - 0.5

      if (sample(px, py) <= 0.5) continue

      binary[y * width + x] = 1

      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)

      areaPixels++
    }
  }

  if (!areaPixels) {
    throw new NailMiss(
      'Nail detected, but boundary extraction failed.'
    )
  }

  const overlayCanvas = document.createElement('canvas')

  overlayCanvas.width = width
  overlayCanvas.height = height

  const overlayCtx = overlayCanvas.getContext('2d')

  if (!overlayCtx) {
    throw new Error('Overlay unavailable')
  }

  const overlay = overlayCtx.createImageData(
    width, height
  )

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const i = y * width + x

      if (!binary[i]) continue

      const edge =
        x === 0 ||
        y === 0 ||
        x === width - 1 ||
        y === height - 1 ||
        !binary[i - 1] ||
        !binary[i + 1] ||
        !binary[i - width] ||
        !binary[i + width]

      overlay.data[i * 4] = 58
      overlay.data[i * 4 + 1] = 154
      overlay.data[i * 4 + 2] = 217

      overlay.data[i * 4 + 3] =
        edge ? 255 : 90
    }
  }

  overlayCtx.putImageData(overlay, 0, 0)

  return {
    width,
    height,
    mask: overlayCanvas.toDataURL('image/png'),
    score: nail.score,
    prompt: {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
    },
    promptSource: manualPoint ? 'manual' : 'center',
    bounds: {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    },
    areaPixels,
    duration: performance.now() - started,
  }
}

export async function compareNailYOLO(source: string, file: File, point?: Point): Promise<Detection> {
  const session = await ort.InferenceSession.create(await file.arrayBuffer(), { executionProviders: ['wasm'] })
  try {
    return await yoloSegment(source, () => {}, point, session)
  } finally {
    await session.release()
  }
}
