export function smartSelect(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  x: number,
  y: number,
  radius: number
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const w = canvas.width
  const h = canvas.height

  const r = Math.max(
    3, Math.min(120, Math.round(radius))
  )

  const left = Math.max(0, Math.floor(x - r))
  const top = Math.max(0, Math.floor(y - r))
  const right = Math.min(w, Math.ceil(x + r + 1))
  const bottom = Math.min(h, Math.ceil(y + r + 1))

  const rw = right - left
  const rh = bottom - top

  if (rw < 2 || rh < 2) return

  const sample = document.createElement('canvas')
  sample.width = rw
  sample.height = rh

  const sc = sample.getContext('2d')
  if (!sc) return

  sc.drawImage(
    image,
    left, top, rw, rh,
    0, 0, rw, rh
  )

  const colors = sc.getImageData(
    0, 0, rw, rh
  ).data

  const mask = ctx.getImageData(
    left, top, rw, rh
  )

  const sx = Math.max(
    0, Math.min(rw - 1, Math.round(x - left))
  )

  const sy = Math.max(
    0, Math.min(rh - 1, Math.round(y - top))
  )

  const seed = sy * rw + sx

  function difference(a: number, b: number) {
    return Math.hypot(
      colors[a * 4] - colors[b * 4],
      colors[a * 4 + 1] - colors[b * 4 + 1],
      colors[a * 4 + 2] - colors[b * 4 + 2]
    )
  }

  const visited = new Uint8Array(rw * rh)
  const queue = [seed]

  visited[seed] = 1

  for (let k = 0; k < queue.length; k++) {
    const i = queue[k]
    const px = i % rw
    const py = Math.floor(i / rw)

    mask.data[i * 4] = 58
    mask.data[i * 4 + 1] = 154
    mask.data[i * 4 + 2] = 217
    mask.data[i * 4 + 3] = 255

    const neighbors = [
      [px - 1, py],
      [px + 1, py],
      [px, py - 1],
      [px, py + 1],
    ]

    for (const [nx, ny] of neighbors) {

      if (
        nx < 0 || ny < 0 ||
        nx >= rw || ny >= rh
      ) continue

      if (
        Math.hypot(nx - sx, ny - sy) > r
      ) continue

      const j = ny * rw + nx

      if (visited[j]) continue

      // Restrict growth using seed color
      // and local image gradients.
      if (difference(seed, j) > 38) continue
      if (difference(i, j) > 18) continue

      visited[j] = 1
      queue.push(j)
    }
  }

  ctx.putImageData(mask, left, top)
}
