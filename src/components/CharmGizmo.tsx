import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { batchUntilRelease, useDesign } from '../store/designStore'
import { charmGeometry, clampCharmScale, wrapSpin } from '../three/charms'
import { hiddenFromCamera } from '../three/occlusion'
import { charmBox, charmLimits } from '../three/viewRegistry'
import type { FingerId, PlacedCharm } from '../types'

/** Space (px) between the charm and its box, and the smallest the box gets. */
const PAD = 6
const MIN_SIDE = 40

/**
 * Inside the canvas: fits the box (CharmBox) round the selected charm every frame, so it
 * follows the charm as it moves and as the camera turns. The box turns with the charm.
 */
export function CharmBoxTracker({
  charm,
  matrix,
  blockers,
}: {
  charm: PlacedCharm | null
  matrix: THREE.Matrix4 | null
  /** The nail and skin, which hide the box when the charm is behind them. */
  blockers: () => THREE.Mesh[]
}) {
  const { camera, size, gl } = useThree()
  const v = useMemo(() => new THREE.Vector3(), [])
  const view = useMemo(() => new THREE.Vector3(), [])

  useEffect(() => () => {
    if (charmBox.el) charmBox.el.style.visibility = 'hidden'
  }, [])

  useFrame(() => {
    const el = charmBox.el
    if (!el) return
    if (!charm || !matrix || hiddenFromCamera(blockers(), camera, charm.type, matrix)) {
      el.style.visibility = 'hidden'
      return
    }
    const geom = charmGeometry(charm.type)
    if (!geom.boundingBox) geom.computeBoundingBox()
    const { min, max } = geom.boundingBox!
    const toPx = (x: number, y: number, z: number) => {
      v.set(x, y, z).applyMatrix4(matrix).project(camera)
      return [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height] as const
    }
    // The charm turns about its local Y (the surface normal); its local X shows that turn.
    const [cx, cy] = toPx(0, 0, 0)
    const [ax, ay] = toPx(1, 0, 0)
    const a = Math.atan2(ay - cy, ax - cx)
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    // Fit the charm's corners, seen in the box's own turned frame.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (let i = 0; i < 8; i++) {
      const [px, py] = toPx(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z)
      const dx = px - cx
      const dy = py - cy
      const rx = dx * cos + dy * sin
      const ry = -dx * sin + dy * cos
      x0 = Math.min(x0, rx); x1 = Math.max(x1, rx)
      y0 = Math.min(y0, ry); y1 = Math.max(y1, ry)
    }
    const w = Math.max(x1 - x0 + 2 * PAD, MIN_SIDE)
    const h = Math.max(y1 - y0 + 2 * PAD, MIN_SIDE)
    const mx = (x0 + x1) / 2
    const my = (y0 + y1) / 2
    const bx = cx + mx * cos - my * sin
    const by = cy + mx * sin + my * cos
    el.style.left = `${bx - w / 2}px`
    el.style.top = `${by - h / 2}px`
    el.style.width = `${w}px`
    el.style.height = `${h}px`
    el.style.transform = `rotate(${a}rad)`
    el.style.visibility = 'visible'
    const r = gl.domElement.getBoundingClientRect()
    charmBox.middle = { x: r.left + bx, y: r.top + by }
    // Screen angles grow clockwise (y points down) while spin turns counter-clockwise seen
    // from the charm's front: flip when the camera looks at its back.
    camera.getWorldDirection(view)
    charmBox.turnDir = new THREE.Vector3(...charm.normal).dot(view) < 0 ? -1 : 1
  })
  return null
}

/** Follow one pointer until it lifts, as one undo step. */
function follow(e: ReactPointerEvent, key: string, onMove: (ev: PointerEvent) => void) {
  e.stopPropagation()
  e.preventDefault()
  const id = e.pointerId
  batchUntilRelease(key, id)
  const move = (ev: PointerEvent) => {
    if (ev.pointerId === id) onMove(ev)
  }
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}

const CORNERS = [
  { at: 'left-0 top-0', cursor: 'cursor-nwse-resize' },
  { at: 'left-full top-0', cursor: 'cursor-nesw-resize' },
  { at: 'left-0 top-full', cursor: 'cursor-nesw-resize' },
  { at: 'left-full top-full', cursor: 'cursor-nwse-resize' },
]

/**
 * Over the canvas: a box round the selected charm. Drag a corner to resize the charm, or
 * the round handle below it to turn it. Placed every frame by CharmBoxTracker.
 */
export function CharmBox({ finger }: { finger: FingerId }) {
  const selectedId = useDesign((s) => s.selectedCharmId)
  const charm = useDesign((s) => s.designs[finger].find((c) => c.id === selectedId))
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    charmBox.el = ref.current
    return () => {
      if (charmBox.el === ref.current) charmBox.el = null
    }
  }, [])

  const startResize = (e: ReactPointerEvent) => {
    if (!charm) return
    const { x, y } = charmBox.middle
    const from = Math.hypot(e.clientX - x, e.clientY - y) || 1
    const { id, scale: start } = charm
    follow(e, 'resize', (ev) => {
      const wanted = clampCharmScale((start * Math.hypot(ev.clientX - x, ev.clientY - y)) / from)
      // Growing stops where it would push another charm (or itself) up.
      useDesign.getState().updateCharm(finger, id, {
        scale: charmLimits.scale ? charmLimits.scale(id, wanted) : wanted,
      })
    })
  }

  const startRotate = (e: ReactPointerEvent) => {
    if (!charm) return
    const { x, y } = charmBox.middle
    const { id } = charm
    const dir = charmBox.turnDir
    let fromAngle = Math.atan2(e.clientY - y, e.clientX - x)
    let fromSpin = charm.spin
    follow(e, 'rotate', (ev) => {
      const angle = Math.atan2(ev.clientY - y, ev.clientX - x)
      const spin = wrapSpin(fromSpin + dir * THREE.MathUtils.radToDeg(angle - fromAngle))
      const allowed = charmLimits.spin ? charmLimits.spin(id, spin, true) : spin
      useDesign.getState().updateCharm(finger, id, { spin: allowed })
      // Blocked: carry on from where it stopped, so turning on past it doesn't swing back.
      if (allowed !== spin) {
        fromSpin = allowed
        fromAngle = angle
      }
    })
  }

  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-20 rounded-md border-2 border-dashed border-baby-500"
      style={{ visibility: 'hidden' }}
    >
      {/* Rotate: a stem down to a round handle below the bottom edge, where the hand that
          turns it doesn't hide the charm. */}
      <div className="absolute top-full left-1/2 h-6 w-0.5 -translate-x-1/2 bg-baby-500" />
      <div
        aria-label="Rotate charm"
        title="Drag to rotate"
        onPointerDown={startRotate}
        className="pointer-events-auto absolute left-1/2 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none place-items-center"
        style={{ top: 'calc(100% + 1.5rem)' }}
      >
        <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-baby-500 bg-white text-baby-600 shadow">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M20 12a8 8 0 1 1-2.3-5.7" />
            <path d="M20 4v4h-4" />
          </svg>
        </span>
      </div>
      {CORNERS.map(({ at, cursor }) => (
        <div
          key={at}
          aria-label="Resize charm"
          title="Drag to resize"
          onPointerDown={startResize}
          className={`pointer-events-auto absolute grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center ${at} ${cursor}`}
        >
          <span className="h-4 w-4 rounded-sm border-2 border-baby-500 bg-white shadow" />
        </div>
      ))}
    </div>
  )
}
