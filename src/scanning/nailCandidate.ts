import { ort } from './onnxRuntime'

async function readImage(source: string) {
  const image = new Image()
  image.src = source
  await image.decode()
  return image
}

export async function compareNailUNet(source: string, referenceMask: string, file: File) {
  const [photo, reference] = await Promise.all([readImage(source), readImage(referenceMask)])
  const width = 192
  const height = 160
  const size = width * height
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.drawImage(photo, 0, 0, width, height)
  const rgba = ctx.getImageData(0, 0, width, height).data
  const input = new Float32Array(size * 3)
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < size; i++) input[channel * size + i] = rgba[4 * i + channel] / 255
  }

  const session = await ort.InferenceSession.create(await file.arrayBuffer(), { executionProviders: ['wasm'] })
  let values: Float32Array
  const start = performance.now()
  try {
    const outputs = await session.run({ image: new ort.Tensor('float32', input, [1, 3, height, width]) })
    if (!(outputs.mask?.data instanceof Float32Array) || outputs.mask.data.length !== size) {
      throw new Error('Unexpected U-Net mask shape.')
    }
    values = Float32Array.from(outputs.mask.data)
  } finally {
    await session.release()
  }
  const duration = performance.now() - start

  ctx.clearRect(0, 0, width, height)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(reference, 0, 0, width, height)
  const current = ctx.getImageData(0, 0, width, height).data
  const visited = new Uint8Array(size)
  let best: number[] = []
  let bestOverlap = 0
  for (let i = 0; i < size; i++) {
    if (visited[i] || values[i] < 0.5) continue
    const component = [i]
    visited[i] = 1
    let overlap = 0
    for (let j = 0; j < component.length; j++) {
      const index = component[j]
      if (current[4 * index + 3] >= 45) overlap++
      const x = index % width
      const adjacent = [
        x > 0 ? index - 1 : -1,
        x < width - 1 ? index + 1 : -1,
        index - width,
        index + width,
      ]
      for (const next of adjacent) {
        if (next < 0 || next >= size || visited[next] || values[next] < 0.5) continue
        visited[next] = 1
        component.push(next)
      }
    }
    if (overlap > bestOverlap) {
      best = component
      bestOverlap = overlap
    }
  }
  if (bestOverlap === 0) throw new Error('U-Net did not find a mask overlapping the current nail.')
  const overlay = ctx.createImageData(width, height)
  for (const i of best) overlay.data.set([58, 154, 217, 180], i * 4)
  ctx.putImageData(overlay, 0, 0)
  const full = document.createElement('canvas')
  full.width = photo.naturalWidth
  full.height = photo.naturalHeight
  const output = full.getContext('2d')
  if (!output) throw new Error('Canvas unavailable')
  output.imageSmoothingEnabled = false
  output.drawImage(canvas, 0, 0, full.width, full.height)
  let currentArea = 0
  for (let i = 3; i < current.length; i += 4) if (current[i] >= 45) currentArea++
  return {
    mask: full.toDataURL('image/png'),
    duration,
    agreement: bestOverlap / (currentArea + best.length - bestOverlap),
  }
}

export async function selectionOverlap(first: string, second: string) {
  const images = await Promise.all([readImage(first), readImage(second)])
  const canvas = document.createElement('canvas')
  const longest = Math.max(images[0].naturalWidth, images[0].naturalHeight)
  canvas.width = Math.max(1, Math.round(images[0].naturalWidth * 384 / longest))
  canvas.height = Math.max(1, Math.round(images[0].naturalHeight * 384 / longest))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.imageSmoothingEnabled = false
  const masks = images.map(image => {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data
  })
  let union = 0
  let intersection = 0
  for (let i = 3; i < masks[0].length; i += 4) {
    const a = masks[0][i] >= 45
    const b = masks[1][i] >= 45
    if (a || b) union++
    if (a && b) intersection++
  }
  return union ? intersection / union : 0
}
