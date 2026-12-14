import { useEffect, useMemo, useRef } from 'react'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from "@react-three/drei"
import * as THREE from 'three'
import { batchUntilRelease, useDesign } from '../store/designStore'
import { charmGeometry } from '../three/charms'
import { buildCuticle, type CharmShape } from '../three/cuticle'
import { nailScale, type NailBase } from '../three/loadNail'
import { resinMaterial } from '../three/resinMaterial'
import { hiddenFromCamera, nearestBlocker } from '../three/occlusion'
import { hitToLocal, type SurfaceHit } from '../three/placement'
import { closestSpinWithoutMoving, createStackResolver, largestScaleWithoutMoving, stackedMatrix } from '../three/stacking'
import { centerHit, charmLimits, screenHit, viewSnapshot, type FixedView, type ViewMode } from '../three/viewRegistry'
import type { CharmType, FingerId, PlacedCharm, ResinColor } from '../types'
import { CharmBoxTracker } from './CharmGizmo'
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
  const skinRef = useRef<THREE.Mesh>(null)
  /** What can hide a charm: the nail, and the skin round it. */
  const blockers = () => [nailRef.current, skinRef.current].filter((m): m is THREE.Mesh => !!m)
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

  // Save and put back the view, for the two-finger undo tap (it nudges the view as it lands).
  // Reads the camera at call time: a view button swaps it for another.
  useEffect(() => {
    type Controls = { target: THREE.Vector3; update: () => void; enableDamping: boolean }
    let saved: {
      camera: THREE.Camera
      position: THREE.Vector3
      quaternion: THREE.Quaternion
      zoom: number
      target: THREE.Vector3 | null
    } | null = null
    const take = () => {
      const { camera: cam, controls } = get()
      const target = (controls as unknown as Controls | null)?.target
      saved = {
        camera: cam,
        position: cam.position.clone(),
        quaternion: cam.quaternion.clone(),
        zoom: (cam as THREE.PerspectiveCamera | THREE.OrthographicCamera).zoom,
        target: target ? target.clone() : null,
      }
    }
    const restore = () => {
      const { camera: cam, controls } = get()
      if (!saved || saved.camera !== cam) return
      const ctrl = controls as unknown as Controls | null
      // Damping would keep easing the view on after the fingers lift: flush that motion
      // first (an undamped update applies and clears it), then put the view back.
      const damping = ctrl?.enableDamping ?? false
      if (ctrl) {
        ctrl.enableDamping = false
        ctrl.update()
      }
      cam.position.copy(saved.position)
      cam.quaternion.copy(saved.quaternion)
      const lens = cam as THREE.PerspectiveCamera | THREE.OrthographicCamera
      lens.zoom = saved.zoom
      lens.updateProjectionMatrix()
      if (ctrl) {
        if (saved.target) ctrl.target.copy(saved.target)
        ctrl.update()
        ctrl.enableDamping = damping
      }
    }
    viewSnapshot.take = take
    viewSnapshot.restore = restore
    return () => {
      if (viewSnapshot.take === take) viewSnapshot.take = null
      if (viewSnapshot.restore === restore) viewSnapshot.restore = null
    }
  }, [get])

  /** Turn camera orbit/zoom on or off (it's swapped out when the view mode changes). */
  const setOrbit = (on: boolean) => {
    const ctrl = get().controls as unknown as { enabled: boolean } | null
    if (ctrl) ctrl.enabled = on
  }

  /** The pointer dragging a charm, if any: a second finger mustn't pick up another one. */
  const dragging = useRef<number | null>(null)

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
    const hiders = blockers()
    for (const [i, c] of charms.entries()) {
      if (onlyId && c.id !== onlyId) continue
      // A charm the nail or skin hides can't be picked from beside it either.
      if (hiddenFromCamera(hiders, cam, c.type, matrices[i])) continue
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

  /** Whether the nail or skin is in front of this charm on the event's ray, so the charm is hidden there. */
  const behindNail = (e: ThreeEvent<PointerEvent>) => nearestBlocker(blockers(), e.ray) < e.distance

  const startDrag = (e: ThreeEvent<PointerEvent>, charm: PlacedCharm) => {
    // A charm can only be picked up where it can be seen, not through the nail. A touch on
    // the nail beside a charm comes here with the nail's own event: charmNear has already
    // left out charms that can't be seen, so it isn't checked again.
    if (e.object !== nailRef.current && behindNail(e)) return
    // While one charm is being edited, the others can't be picked up (or selected) until
    // the user exits edit mode by tapping the nail, the background, or the ×.
    const editing = useDesign.getState().selectedCharmId
    if (editing && editing !== charm.id) {
      lockedPress.current = e.nativeEvent
      return
    }
    e.stopPropagation()
    if (dragging.current !== null) return
    dragging.current = e.pointerId
    pressedCharm.current = true
    selectCharm(charm.id)
    setOrbit(false)
    // Picking up, moving and dropping the charm is one undo step.
    batchUntilRelease('drag', e.pointerId)
    const pointerId = e.pointerId
    let raised = false
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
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
      dragging.current = null
      setOrbit(true)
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
      // A correction, not an edit: it shouldn't take an undo step of its own.
      updateCharm(finger, c.id, fix, false)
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
          {/* The preset views stay put: only the rotate view moves, so two fingers on a preset
              view are free for the undo tap. */}
          <OrbitControls
            makeDefault
            enableRotate={false}
            enablePan={false}
            enableZoom={false}
            target={[0, mode === 'top' || mode === 'bottom' ? 0 : H / 2, 0]}
          />
        </group>
      )}

      <StudioLighting />

      {/* No pointer events on the skin, but it still hides charms behind it (see blockers). */}
      {cuticle && <mesh ref={skinRef} geometry={cuticle.skin} material={SKIN_MATERIAL} raycast={() => null} />}

      <mesh
        ref={nailRef}
        geometry={nail.geometry}
        material={resinMaterial(nailColor)}
        scale={scale}
        onPointerDown={(e) => {
          // A press on a locked charm, with only the nail behind it: do nothing.
          pressedCharm.current = lockedPress.current === e.nativeEvent
          if (pressedCharm.current || e.pointerType !== 'touch' || dragging.current !== null) return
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
          canGrab={(e) => !behindNail(e)}
        />
      ))}

      <CharmBoxTracker
        charm={charms.find((c) => c.id === selectedId) ?? null}
        matrix={matrices[charms.findIndex((c) => c.id === selectedId)] ?? null}
        blockers={blockers}
      />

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
  /** Whether the pointer is over a part of the charm that can be grabbed (not behind the nail). */
  canGrab?: (e: ThreeEvent<PointerEvent>) => boolean
}

function CharmMesh({ type, color, matrix, selected, locked, onPointerDown, canGrab }: CharmMeshProps) {
  return (
    <mesh
      geometry={charmGeometry(type)}
      matrix={matrix}
      matrixAutoUpdate={false}
      {...(onPointerDown
        ? {
            onPointerDown,
            onPointerOver: (e: ThreeEvent<PointerEvent>) =>
              (document.body.style.cursor = locked || (canGrab && !canGrab(e)) ? '' : 'grab'),
            onPointerOut: () => (document.body.style.cursor = ''),
          }
        : { raycast: () => null })}
    >
      <CharmMaterial type={type} color={color} selected={selected} />
    </mesh>
  )
}
