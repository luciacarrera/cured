import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'

export type Point = { x: number; y: number }

/** Where a press on the photo is: started, dragged, or let go. */
export type PointerPhase = 'down' | 'move' | 'up'

type Props = {
  source: string
  mask?: string
  mode: 'auto' | 'add' | 'erase' | 'point' | 'smart'
  brush: number
  show: boolean
  busy: boolean
  onMask: (mask: string) => void
  onPoint: (point: Point, phase: PointerPhase) => void
}

export default function MaskEditor({
  source,
  mask,
  mode,
  brush,
  show,
  busy,
  onMask,
  onPoint,
}: Props) {

  const canvasRef = useRef<HTMLCanvasElement>(null)

  const selection = useRef<Uint8Array | null>(null)

  const drawing = useRef(false)
  const pressing = useRef(false)
  // The one pointer a press or brush stroke follows; a second finger is ignored.
  const pointer = useRef<number | null>(null)
  const last = useRef<Point | null>(null)

  const [ready, setReady] = useState(false)
  const [size, setSize] = useState({ w: 0, h: 0 })

  const [cursor, setCursor] = useState<Point | null>(null)

  function renderSelection() {

    const canvas = canvasRef.current
    const pixels = selection.current

    if (!canvas || !pixels) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const w = canvas.width
    const h = canvas.height

    if (pixels.length !== w * h) return

    const output = ctx.createImageData(w, h)

    for (let i = 0; i < pixels.length; i++) {

      if (!pixels[i]) continue

      output.data[i * 4] = 58
      output.data[i * 4 + 1] = 154
      output.data[i * 4 + 2] = 217
      output.data[i * 4 + 3] = 255
    }

    ctx.putImageData(output, 0, 0)
  }

  useEffect(() => {

    setReady(false)
    drawing.current = false
    last.current = null

    const canvas = canvasRef.current

    if (!canvas || !size.w || !size.h) return

    let active = true

    selection.current = new Uint8Array(size.w * size.h)

    if (!mask) {

      renderSelection()
      setReady(true)

      return
    }

    const img = new Image()

    img.onload = () => {

      if (!active) return

      const temporary = document.createElement('canvas')

      temporary.width = size.w
      temporary.height = size.h

      const ctx = temporary.getContext('2d')
      if (!ctx) return

      ctx.drawImage(img, 0, 0, size.w, size.h)

      const rgba = ctx.getImageData(
        0, 0, size.w, size.h
      ).data

      const binary = new Uint8Array(size.w * size.h)

      for (let i = 0; i < binary.length; i++) {
        binary[i] = rgba[i * 4 + 3] >= 45 ? 1 : 0
      }

      selection.current = binary

      renderSelection()
      setReady(true)
    }

    img.onerror = () => {
      if (active) setReady(false)
    }

    img.src = mask

    return () => {
      active = false
    }

  }, [mask, size, source])

  function getPoint(e: PointerEvent<HTMLCanvasElement>) {

    const rect = e.currentTarget.getBoundingClientRect()

    return {
      x: (e.clientX - rect.left) * size.w / rect.width,
      y: (e.clientY - rect.top) * size.h / rect.height,
    }
  }

  function paint(a: Point, b: Point) {

    const canvas = canvasRef.current
    const binary = selection.current

    if (!canvas || !binary) return

    const rect = canvas.getBoundingClientRect()

    const radius = Math.max(
      1, brush * size.w / rect.width / 2
    )

    const value = mode === 'erase' ? 0 : 1

    const dx = b.x - a.x
    const dy = b.y - a.y

    const segmentLength = dx * dx + dy * dy

    const x1 = Math.max(
      0, Math.floor(Math.min(a.x, b.x) - radius)
    )

    const y1 = Math.max(
      0, Math.floor(Math.min(a.y, b.y) - radius)
    )

    const x2 = Math.min(
      size.w - 1,
      Math.ceil(Math.max(a.x, b.x) + radius)
    )

    const y2 = Math.min(
      size.h - 1,
      Math.ceil(Math.max(a.y, b.y) + radius)
    )

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const rw = x2 - x1 + 1
    const rh = y2 - y1 + 1

    if (rw <= 0 || rh <= 0) return

    const patch = ctx.getImageData(x1, y1, rw, rh)

    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {

        const t = segmentLength > 0
          ? Math.max(0, Math.min(1,
              ((x-a.x)*dx + (y-a.y)*dy) / segmentLength
            ))
          : 0

        const distance = Math.hypot(
          x - (a.x + t * dx),
          y - (a.y + t * dy)
        )

        if (distance > radius) continue

        const i = y * size.w + x

        // Union or subtraction only.
        // Existing selected pixels never accumulate opacity.
        binary[i] = value

        const j = ((y-y1)*rw + x-x1) * 4

        patch.data[j] = 58
        patch.data[j+1] = 154
        patch.data[j+2] = 217
        patch.data[j+3] = value ? 255 : 0
      }
    }

    ctx.putImageData(patch, x1, y1)
  }

  function finish(e: PointerEvent<HTMLCanvasElement>) {

    if (e.pointerId !== pointer.current) return
    pointer.current = null

    if (pressing.current) {
      pressing.current = false
      onPoint(getPoint(e), 'up')
      return
    }

    if (!drawing.current) return

    drawing.current = false
    last.current = null

    renderSelection()

    const canvas = canvasRef.current

    if (canvas) {
      onMask(canvas.toDataURL('image/png'))
    }
  }

  const brushMode =
    mode === 'add' ||
    mode === 'erase' ||
    mode === 'smart'

  return (
    <div className="relative h-full w-full overflow-hidden">

      <img
        src={source}
        alt="Nail scan"
        draggable={false}
        className="block h-full w-full object-contain"
        onLoad={e => setSize({
          w: e.currentTarget.naturalWidth,
          h: e.currentTarget.naturalHeight,
        })}
      />

      <canvas
        ref={canvasRef}
        width={size.w || 1}
        height={size.h || 1}
        className="absolute inset-0 h-full w-full"
        style={{
          opacity: show ? 0.65 : 0,
          touchAction: 'none',
          cursor: brushMode ? 'none' : 'crosshair',
        }}

        onPointerDown={e => {

          if (!ready || busy || pointer.current !== null) return

          const point = getPoint(e)

          if (!brushMode) {
            e.currentTarget.setPointerCapture(e.pointerId)
            pointer.current = e.pointerId
            pressing.current = true
            onPoint(point, 'down')
            return
          }

          if (!show) return

          e.currentTarget.setPointerCapture(e.pointerId)
          pointer.current = e.pointerId

          drawing.current = true
          last.current = point

          paint(point, point)
        }}

        onPointerMove={e => {

          const rect = e.currentTarget.getBoundingClientRect()

          setCursor({
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
          })

          if (e.pointerId !== pointer.current) return

          if (pressing.current) {
            onPoint(getPoint(e), 'move')
            return
          }

          if (!drawing.current || !last.current) return

          const point = getPoint(e)

          paint(last.current, point)
          last.current = point
        }}

        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onPointerLeave={() => setCursor(null)}
      />

      {cursor && show && brushMode && (
        <div
          className="pointer-events-none absolute rounded-full border border-white"
          style={{
            left: cursor.x,
            top: cursor.y,
            width: brush,
            height: brush,
            transform: 'translate(-50%, -50%)',
            boxShadow: '0 0 0 1px rgba(0,0,0,.35)',
          }}
        />
      )}

    </div>
  )
}
