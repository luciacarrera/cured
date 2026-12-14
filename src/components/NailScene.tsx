import { useEffect, useMemo, useRef } from 'react'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from "@react-three/drei"
import * as THREE from 'three'
import { useDesign } from '../store/designStore'
import { charmGeometry, clampCharmScale, wrapSpin } from '../three/charms'
import { buildCuticle, type CharmShape } from '../three/cuticle'
import { nailScale, type NailBase } from '../three/loadNail'
import { resinMaterial } from '../three/resinMaterial'
import { hitToLocal, type SurfaceHit } from '../three/placement'
import { closestSpinWithoutMoving, createStackResolver, largestScaleWithoutMoving, stackedMatrix } from '../three/stacking'
import { centerHit, charmLimits, screenHit, type FixedView, type ViewMode } from '../three/viewRegistry'
import type { CharmType, FingerId, PlacedCharm, ResinColor } from '../types'
import { CharmMaterial, StudioLighting } from './CharmLook'

interface Props {
  finger: FingerId
  nail: NailBase
  mode: ViewMode
  /** Preset angle that free rotation starts from. */
  rotateFrom: FixedView
  /** A palette charm being dragged over the nail, shown where it would land. */
  preview?: { type: CharmType; hit: SurfaceHit } | null
}

/** How close (px) to a charm's outline a touch on the nail still picks that charm. */
const TOUCH_SLOP_PX = 20

const SKIN_MATERIAL = new THREE.MeshStandardMaterial({ color: '#89cff0', roughness: 0.75 })

export function NailScene({ finger, nail, mode, rotateFrom, preview }: Props) {
  const size = useDesign((s) => s.sizes[finger])
  const charms = useDesign((s) => s.designs[finger])
  const nailColor = useDesign((s) => s.color)
  const selectedId = useDesign((s) => s.selectedCharmId)
  const selectCharm = useDesign((s) => s.selectCharm)
  const updateCharm = useDesign((s) => s.updateCharm)
  const raiseCharm = useDesign((s) => s.raiseCharm)

  const scale = useMemo(() => nailScale(nail, size), [nail, size])
  const W = nail.width * scale.x
  const L = nail.length * scale.z
  const H = nail.height * scale.y

  // Skin around the nail: one shape, a wall round the cuticle and sides flowing into the
  // nail bed. Cached per nail size, so it isn't disposed here.
  const cuticle = useMemo(() => buildCuticle(nail, scale), [nail, scale])

  const nailRef = useRef<THREE.Mesh>(null)
  const { camera, gl, get } = useThree()
  const raycaster = useMemo(() => new THREE.Raycaster(), [])

  // --- stacking --------------------------------------------------------------
  // Charms stand on the nail point under the pointer; where others are in the way they are
  // lifted to rest on top (src/three/stacking.ts). Worked out live, never saved.
  const resolveStack = useMemo(() => createStackResolver(), [])
  const matrices = useMemo(() => resolveStack(charms, scale), [resolveStack, charms, scale])
  const previewMatrix = useMemo(() => {
    if (!preview) return null
    const below = charms.map((c, i) => ({ type: c.type, matrix: matrices[i] }))
    return stackedMatrix({ id: 'preview', type: preview.type, ...preview.hit, spin: 0, scale: 1, color: nailColor }, scale, below)
  }, [preview, charms, matrices, scale, nailColor])

  // --- raycasting helpers -------------------------------------------------
  /** Straight down onto the nail at world x/z. */
  const castDown = (x: number, z: number): SurfaceHit | null => {
    const mesh = nailRef.current
    if (!mesh) return null
    raycaster.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0))
    const hit = raycaster.intersectObject(mesh, false)[0]
    return hit ? hitToLocal(hit, raycaster.ray, mesh) : null
  }
  /** Keep a charm inside the cuticle wall (it may touch it, never cross it) and off the bed. */
  const fit = (hit: SurfaceHit | null, charm?: CharmShape): SurfaceHit | null => {
    if (!hit || !cuticle || !charm) return hit
    const c = cuticle.constrain(charm, hit, castDown)
    if (c === 'ok') return hit
    return c === 'blocked' ? null : c
  }
  /**
   * The nail point under a screen point, kept inside the cuticle wall for `charm` (charms in
   * the way are handled by stacking).
   */
  const castFromNdc = (ndc: THREE.Vector2, charm?: CharmShape): SurfaceHit | null => {
    const mesh = nailRef.current
    if (!mesh) return null
    raycaster.setFromCamera(ndc, camera)
    const hit = raycaster.intersectObject(mesh, false)[0]
    return fit(hit ? hitToLocal(hit, raycaster.ray, mesh) : null, charm)
  }
  const castFromClient = (x: number, y: number, charm?: CharmShape) => {
    const r = gl.domElement.getBoundingClientRect()
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null
    return castFromNdc(
      new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1),
      charm,
    )
  }

  // Growing or turning a charm stops where it would move any charm, and where it would cross
  // the cuticle wall (it may touch it), rather than pushing it back. Reads the latest charms
  // from the store (not this render's), so a pinch that changes size and then rotation in
  // one move checks the rotation against the new size.
  const insideWall = (c: PlacedCharm) => !cuticle || cuticle.constrain(c, c, castDown) === 'ok'
  const limitScale = (id: string, requested: number) =>
    largestScaleWithoutMoving(useDesign.getState().designs[finger], id, requested, scale, insideWall)
  const limitSpin = (id: string, requested: number, shortest: boolean) =>
    closestSpinWithoutMoving(useDesign.getState().designs[finger], id, requested, scale, shortest, insideWall)

  useEffect(() => {
    screenHit.fn = castFromClient
    charmLimits.scale = limitScale
    charmLimits.spin = limitSpin
    // Straight down onto the nail, a little toward the cuticle from centre.
    centerHit.fn = (charm) => fit(castDown(0, L * 0.08), charm)
    return () => {
      if (screenHit.fn === castFromClient) screenHit.fn = null
      if (charmLimits.scale === limitScale) charmLimits.scale = null
      if (charmLimits.spin === limitSpin) charmLimits.spin = null
      centerHit.fn = null
    }
  })

  /** Turn camera orbit/zoom on or off (it's swapped out when the view mode changes). */
  const setOrbit = (on: boolean) => {
    const ctrl = get().controls as unknown as { enabled: boolean } | null
    if (ctrl) ctrl.enabled = on
  }

  // --- touch: pinch to resize, twist to rotate the selected charm ----------
  /** Set while two fingers are resizing/rotating a charm; the camera stays put meanwhile. */
  const gesture = useRef<{
    id: string
    scale: number
    spin: number
    /** +1 / -1 so the charm turns the same way as the fingers on screen. */
    dir: 1 | -1
    dist: number
    angle: number
  } | null>(null)

  useEffect(() => {
    const el = gl.domElement
    const touches = new Map<number, { x: number; y: number }>()
    const pair = () => {
      const [a, b] = [...touches.values()]
      return { dist: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) }
    }

    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touches.size !== 2) return
      const { selectedCharmId, designs } = useDesign.getState()
      const charm = designs[finger].find((c) => c.id === selectedCharmId)
      if (!charm) return // nothing selected: the pinch zooms the camera as usual
      setOrbit(false)
      // Screen angles grow clockwise (y points down) while spin turns counter-clockwise
      // when seen from the charm's front; flip when the camera is looking at its back.
      const view = get().camera.getWorldDirection(new THREE.Vector3())
      const facing = new THREE.Vector3(...charm.normal).dot(view) < 0
      gesture.current = { id: charm.id, scale: charm.scale, spin: charm.spin, dir: facing ? -1 : 1, ...pair() }
    }

    const move = (e: PointerEvent) => {
      if (!touches.has(e.pointerId)) return
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const g = gesture.current
      if (!g || touches.size < 2) return
      const now = pair()
      // Growing or turning stops where it would push another charm (or itself) up. Size goes
      // first, then the turn is checked against the new size.
      const scale = clampCharmScale((g.scale * now.dist) / g.dist)
      updateCharm(finger, g.id, { scale: charmLimits.scale ? charmLimits.scale(g.id, scale) : scale })
      const spin = wrapSpin(g.spin + g.dir * THREE.MathUtils.radToDeg(now.angle - g.angle))
      const allowed = charmLimits.spin ? charmLimits.spin(g.id, spin, true) : spin
      updateCharm(finger, g.id, { spin: allowed })
      // Blocked: measure the rest of the twist from where the charm stopped. Otherwise,
      // twisting on past the block would flip the shortest way round and swing it back.
      if (allowed !== spin) {
        g.spin = allowed
        g.angle = now.angle
      }
    }

    // Lifting one finger pauses the gesture; a new second finger picks it up again.
    // The camera only comes back once every finger is off the screen.
    const up = (e: PointerEvent) => {
      if (!touches.delete(e.pointerId)) return
      if (touches.size === 0 && gesture.current) {
        gesture.current = null
        setOrbit(true)
      }
    }

    el.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (gesture.current) {
        gesture.current = null
        setOrbit(true)
      }
    }
  }, [gl, get, finger, updateCharm])

  // --- selecting and dragging an existing charm ----------------------------
  /**
   * Whether the current press started on a charm. The click that ends the press passes
   * through the charm (which has no click handler) to the nail behind it, and the nail's
   * "tapped empty nail" deselect must not undo the selection the press just made.
   */
  const pressedCharm = useRef(false)

  /** The charm whose outline is within TOUCH_SLOP_PX of a screen point, closest first; only `onlyId` if given. */
  const charmNear = (clientX: number, clientY: number, onlyId?: string): PlacedCharm | null => {
    const rect = gl.domElement.getBoundingClientRect()
    const cam = get().camera
    const screenUp = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).normalize()
    const toPx = (v: THREE.Vector3) => {
      v.project(cam)
      return new THREE.Vector2(rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height)
    }
    const tap = new THREE.Vector2(clientX, clientY)
    let best: PlacedCharm | null = null
    let bestGap = TOUCH_SLOP_PX
    for (const [i, c] of charms.entries()) {
      if (onlyId && c.id !== onlyId) continue
      const geom = charmGeometry(c.type)
      if (!geom.boundingSphere) geom.computeBoundingSphere()
      const sphere = geom.boundingSphere!
      const center = sphere.center.clone().applyMatrix4(matrices[i])
      const edge = center.clone().addScaledVector(screenUp, sphere.radius * c.scale)
      const centerPx = toPx(center)
      const gap = tap.distanceTo(centerPx) - toPx(edge).distanceTo(centerPx)
      if (gap < bestGap) {
        best = c
        bestGap = gap
      }
    }
    return best
  }

  /**
   * The press that landed on a locked charm (one that isn't being edited). It is let through
   * to whatever is behind, so the edited charm can still be grabbed under it; if only the nail
   * is behind, the nail must treat it as a tap on that charm (do nothing), not as a bare-nail tap.
   */
  const lockedPress = useRef<PointerEvent | null>(null)

  const startDrag = (e: ThreeEvent<PointerEvent>, charm: PlacedCharm) => {
    // While one charm is being edited, the others can't be picked up (or selected) until
    // the user exits edit mode by tapping the nail, the background, or the ×.
    const editing = useDesign.getState().selectedCharmId
    if (editing && editing !== charm.id) {
      lockedPress.current = e.nativeEvent
      return
    }
    e.stopPropagation()
    // The second finger of a pinch/twist mustn't pick up (or select) another charm.
    if (gesture.current) return
    pressedCharm.current = true
    selectCharm(charm.id)
    setOrbit(false)
    const pointerId = e.pointerId
    let raised = false
    const move = (ev: PointerEvent) => {
      // A second finger turns the drag into a pinch/twist; stop moving the charm then.
      if (ev.pointerId !== pointerId || gesture.current) return
      // Pushing into the cuticle wall slides the charm along it.
      const hit = castFromClient(ev.clientX, ev.clientY, charm)
      if (!hit) return
      // Once it actually moves, the charm goes to the top of the stack so it climbs over the
      // others (a plain tap to select doesn't reshuffle anything).
      if (!raised) {
        raised = true
        raiseCharm(finger, charm.id)
      }
      updateCharm(finger, charm.id, hit)
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (!gesture.current) setOrbit(true)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  // A charm saved before the wall existed may overlap it: push it back inside, just touching.
  // (Growing and turning stop at the wall instead, see limitScale/limitSpin.) Writes only
  // when it actually has to move.
  // `pushed` remembers where each charm was put, so a charm that can't fully settle (a
  // big charm in a narrow spot) is moved once rather than bounced back and forth.
  const pushed = useRef(new Map<string, string>())
  useEffect(() => {
    if (!cuticle) return
    for (const c of charms) {
      if (pushed.current.get(c.id) === `${c.position.join()}|${c.scale}|${c.spin}`) continue
      const fix = cuticle.constrain(c, c, castDown)
      if (fix === 'ok' || fix === 'blocked') continue
      pushed.current.set(c.id, `${fix.position.join()}|${c.scale}|${c.spin}`)
      updateCharm(finger, c.id, fix)
    }
  }, [charms, cuticle, finger])

  return (
    <>
      {mode === 'rotate' ? (
        <group key={`rotate-${rotateFrom}`}>
          <PerspectiveCamera makeDefault fov={35} position={rotateStart(rotateFrom, L, H)} near={0.5} far={1000} />
          <OrbitControls makeDefault target={[0, H / 2, 0]} minDistance={L * 0.6} maxDistance={L * 5} />
        </group>
      ) : (
        // Keyed so each view button resets the camera and any zoom/pan.
        <group key={mode}>
          <OrthoViewCamera view={mode} W={W} L={L} H={H} />
          <OrbitControls makeDefault enableRotate={false} target={[0, mode === 'top' || mode === 'bottom' ? 0 : H / 2, 0]} />
        </group>
      )}

      <StudioLighting />

      {cuticle && <mesh geometry={cuticle.skin} material={SKIN_MATERIAL} raycast={() => null} />}

      <mesh
        ref={nailRef}
        geometry={nail.geometry}
        material={resinMaterial(nailColor)}
        scale={scale}
        onPointerDown={(e) => {
          // A press on a locked charm, with only the nail behind it: do nothing.
          pressedCharm.current = lockedPress.current === e.nativeEvent
          if (pressedCharm.current || e.pointerType !== 'touch' || gesture.current) return
          // Fingers are imprecise: a touch just beside a charm picks that charm up. While one
          // is being edited, only that one; a touch beside a locked charm does nothing.
          const editing = useDesign.getState().selectedCharmId
          const near = charmNear(e.clientX, e.clientY, editing ?? undefined) ?? (editing ? charmNear(e.clientX, e.clientY) : null)
          if (!near) return
          if (editing && near.id !== editing) pressedCharm.current = true
          else startDrag(e, near)
        }}
        onClick={(e) => {
          e.stopPropagation()
          if (!pressedCharm.current) selectCharm(null)
        }}
      />

      {charms.map((c, i) => (
        <CharmMesh
          key={c.id}
          type={c.type}
          color={c.color}
          matrix={matrices[i]}
          selected={c.id === selectedId}
          locked={!!selectedId && c.id !== selectedId}
          onPointerDown={(e) => startDrag(e, c)}
        />
      ))}

      {/* A charm being dragged in from the palette, shown where it would land (on top of others). */}
      {preview && previewMatrix && <CharmMesh type={preview.type} color={nailColor} matrix={previewMatrix} selected={false} />}
    </>
  )
}

type Vec = [number, number, number]
/** How far the side cameras are raised above the nail, so its top surface shows. */
const SIDE_ELEVATION = THREE.MathUtils.degToRad(35)
/** How far the side cameras swing round toward the free edge, so the finger recedes diagonally. */
const SIDE_AZIMUTH = THREE.MathUtils.degToRad(40)
const sideDir = (side: 1 | -1): Vec => [
  side * Math.cos(SIDE_ELEVATION) * Math.cos(SIDE_AZIMUTH),
  Math.sin(SIDE_ELEVATION),
  -Math.cos(SIDE_ELEVATION) * Math.sin(SIDE_AZIMUTH),
]

const ORTHO_VIEWS: Record<FixedView, { dir: Vec; up: Vec }> = {
  // Looking down, free edge toward the top of the screen.
  top: { dir: [0, 1, 0], up: [0, 0, -1] },
  // Three-quarter views from each side, above and toward the free edge. On the right the
  // finger comes in from the upper left; the left view mirrors it (upper right).
  left: { dir: sideDir(-1), up: [0, 1, 0] },
  right: { dir: sideDir(1), up: [0, 1, 0] },
  // Looking up from underneath (a true view, so mirrored relative to top).
  bottom: { dir: [0, -1, 0], up: [0, 0, -1] },
}

/**
 * Where the free-rotation camera starts: along the same direction as the preset that was
 * showing, at a distance that frames the nail. Straight up/down are nudged slightly so the
 * orbit has a defined heading and the free edge stays toward the top of the screen.
 */
function rotateStart(from: FixedView, L: number, H: number): Vec {
  const nudge = from === 'top' ? 0.02 : from === 'bottom' ? -0.02 : 0
  const [x, y, z] = ORTHO_VIEWS[from].dir
  const d = new THREE.Vector3(x, y, z + nudge).normalize().multiplyScalar(L * 2.1)
  return [d.x, d.y + H / 2, d.z]
}

/** Ortho zoom that fits a W×H×L box, seen along `dir`, into a width×height screen area. */
function fitZoom(dir: Vec, up: Vec, [W, H, L]: Vec, width: number, height: number) {
  const back = new THREE.Vector3(...dir).normalize()
  const right = new THREE.Vector3(...up).cross(back).normalize()
  const screenUp = back.clone().cross(right)
  const extent = (axis: THREE.Vector3) =>
    Math.abs(axis.x) * W + Math.abs(axis.y) * H + Math.abs(axis.z) * L
  return Math.min(width / extent(right), height / extent(screenUp))
}

function OrthoViewCamera({
  view,
  W,
  L,
  H,
}: {
  view: FixedView
  W: number
  L: number
  H: number
}) {
  const size = useThree((s) => s.size)
  const ref = useRef<THREE.OrthographicCamera>(null)
  const { dir, up } = ORTHO_VIEWS[view]
  const D = 80
  // Fit the nail with some breathing room; side views leave space above for charms.
  const zoom =
    view === 'top' || view === 'bottom'
      ? Math.min(size.height / (L * 1.35), size.width / (W * 3.2))
      : fitZoom(dir, up, [W, H, L], size.width / 1.6, size.height / 1.6)
  const target: Vec = [0, view === 'top' || view === 'bottom' ? 0 : H / 2, 0]
  useEffect(() => {
    const cam = ref.current
    if (!cam) return
    cam.zoom = zoom
    cam.lookAt(...target)
    cam.updateProjectionMatrix()
  }, [zoom, view, H])
  return (
    <OrthographicCamera
      ref={ref}
      makeDefault
      position={[dir[0] * D + target[0], dir[1] * D + target[1], dir[2] * D + target[2]]}
      up={up}
      zoom={zoom}
      near={0.1}
      far={500}
    />
  )
}

interface CharmMeshProps {
  type: CharmType
  /** Resin it's printed in. */
  color: ResinColor
  /** Final world transform, already stacked on any charms below. */
  matrix: THREE.Matrix4
  selected: boolean
  /** Another charm is being edited, so this one can't be picked up. */
  locked?: boolean
  /** Left out for the drag preview, which isn't interactive. */
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void
}

function CharmMesh({ type, color, matrix, selected, locked, onPointerDown }: CharmMeshProps) {
  return (
    <mesh
      geometry={charmGeometry(type)}
      matrix={matrix}
      matrixAutoUpdate={false}
      {...(onPointerDown
        ? {
            onPointerDown,
            onPointerOver: () => (document.body.style.cursor = locked ? '' : 'grab'),
            onPointerOut: () => (document.body.style.cursor = ''),
          }
        : { raycast: () => null })}
    >
      <CharmMaterial type={type} color={color} selected={selected} />
    </mesh>
  )
}
