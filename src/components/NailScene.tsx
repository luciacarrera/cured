import { useEffect, useMemo, useRef } from 'react'
import { useThree, type ThreeEvent } from '@react-three/fiber'
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from "@react-three/drei"
import * as THREE from 'three'
import { useDesign } from '../store/designStore'
import { charmGeometry, clampCharmScale, wrapSpin } from '../three/charms'
import { nailScale, type NailBase } from '../three/loadNail'
import { charmMatrix, hitToLocal, type SurfaceHit } from '../three/placement'
import { centerHit, screenHit, type FixedView, type ViewMode } from '../three/viewRegistry'
import type { CharmType, FingerId, PlacedCharm } from '../types'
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

const NAIL_MATERIAL = new THREE.MeshPhysicalMaterial({
  color: '#fbe1da',
  roughness: 0.18,
  clearcoat: 1,
  clearcoatRoughness: 0.08,
  sheen: 0.4,
  sheenColor: new THREE.Color('#ffd9e2'),
  side: THREE.DoubleSide,
})

/** How close (px) to a charm's outline a touch on the nail still picks that charm. */
const TOUCH_SLOP_PX = 20

const SKIN_MATERIAL =new THREE.MeshStandardMaterial({ color: '#89cff0', roughness: 0.75 })

export function NailScene({ finger, nail, mode, rotateFrom, preview }: Props) {
  const size = useDesign((s) => s.sizes[finger])
  const charms = useDesign((s) => s.designs[finger])
  const selectedId = useDesign((s) => s.selectedCharmId)
  const selectCharm = useDesign((s) => s.selectCharm)
  const updateCharm = useDesign((s) => s.updateCharm)

  const scale = useMemo(() => nailScale(nail, size), [nail, size])
  const W = nail.width * scale.x
  const L = nail.length * scale.z
  const H = nail.height * scale.y

  const nailRef = useRef<THREE.Mesh>(null)
  const { camera, gl, get } = useThree()
  const raycaster = useMemo(() => new THREE.Raycaster(), [])

  /** The placed charms' meshes, each tagged with userData.charmId. */
  const charmsGroup = useRef<THREE.Group>(null)

  // --- raycasting helpers -------------------------------------------------
  /**
   * The first surface under a screen point: the nail, or a placed charm in front of it, so
   * a charm dragged over another lands on top of it instead of passing through. `exclude`
   * is the charm being moved, which must not land on itself.
   */
  const castFromNdc = (ndc: THREE.Vector2, exclude?: string): SurfaceHit | null => {
    const mesh = nailRef.current
    if (!mesh) return null
    const others = (charmsGroup.current?.children ?? []).filter((m) => m.userData.charmId !== exclude)
    raycaster.setFromCamera(ndc, camera)
    const hit = raycaster.intersectObjects([mesh, ...others], false)[0]
    return hit ? hitToLocal(hit, raycaster.ray, mesh) : null
  }
  const castFromClient = (x: number, y: number, exclude?: string) => {
    const r = gl.domElement.getBoundingClientRect()
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null
    return castFromNdc(
      new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1),
      exclude,
    )
  }

  useEffect(() => {
    screenHit.fn = castFromClient
    centerHit.fn = () => {
      const mesh = nailRef.current
      if (!mesh) return null
      // Straight down onto the nail, a little toward the cuticle from centre.
      raycaster.set(new THREE.Vector3(0, 100, L * 0.08), new THREE.Vector3(0, -1, 0))
      const hit = raycaster.intersectObject(mesh, false)[0]
      return hit ? hitToLocal(hit, raycaster.ray, mesh) : null
    }
    return () => {
      if (screenHit.fn === castFromClient) screenHit.fn = null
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
      updateCharm(finger, g.id, {
        scale: clampCharmScale((g.scale * now.dist) / g.dist),
        spin: wrapSpin(g.spin + g.dir * THREE.MathUtils.radToDeg(now.angle - g.angle)),
      })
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

  /** The charm whose outline is within TOUCH_SLOP_PX of a screen point, closest first. */
  const charmNear = (clientX: number, clientY: number): PlacedCharm | null => {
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
    for (const c of charms) {
      const geom = charmGeometry(c.type)
      if (!geom.boundingSphere) geom.computeBoundingSphere()
      const sphere = geom.boundingSphere!
      const center = sphere.center.clone().applyMatrix4(charmMatrix(c, scale))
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

  const startDrag = (e: ThreeEvent<PointerEvent>, charm: PlacedCharm) => {
    e.stopPropagation()
    // The second finger of a pinch/twist mustn't pick up (or select) another charm.
    if (gesture.current) return
    pressedCharm.current = true
    selectCharm(charm.id)
    setOrbit(false)
    const pointerId = e.pointerId
    const move = (ev: PointerEvent) => {
      // A second finger turns the drag into a pinch/twist; stop moving the charm then.
      if (ev.pointerId !== pointerId || gesture.current) return
      const hit = castFromClient(ev.clientX, ev.clientY, charm.id)
      if (hit) updateCharm(finger, charm.id, hit)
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

  // --- finger under the nail ----------------------------------------------
  const finger3d = useMemo(() => {
    const r = W * 0.36 // match the narrow cuticle end of the tip, not the free edge
    const len = 70
    const g = new THREE.CapsuleGeometry(r, len, 12, 32)
    g.rotateX(Math.PI / 2)
    g.scale(1, 0.72, 1)
    const tipZ = L / 2 - L * 0.42 // the finger tip sits under the nail, the rest extends past
    g.translate(0, -0.72 * r + 0.35, tipZ + r + len / 2)
    return g
  }, [W, L])
  useEffect(() => () => finger3d.dispose(), [finger3d])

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

      <mesh geometry={finger3d} material={SKIN_MATERIAL} raycast={() => null} />

      <mesh
        ref={nailRef}
        geometry={nail.geometry}
        material={NAIL_MATERIAL}
        scale={scale}
        onPointerDown={(e) => {
          pressedCharm.current = false
          if (e.pointerType !== 'touch' || gesture.current) return
          // Fingers are imprecise: a touch just beside a charm picks that charm up.
          const near = charmNear(e.clientX, e.clientY)
          if (near) startDrag(e, near)
        }}
        onClick={(e) => {
          e.stopPropagation()
          if (!pressedCharm.current) selectCharm(null)
        }}
      />

      <group ref={charmsGroup}>
        {charms.map((c) => (
          <CharmMesh
            key={c.id}
            charm={c}
            nailScale={scale}
            selected={c.id === selectedId}
            onPointerDown={(e) => startDrag(e, c)}
          />
        ))}
      </group>

      {/* A charm being dragged in from the palette, snapped under the pointer (nail or charm). */}
      {preview && (
        <CharmMesh
          charm={{ id: 'preview', type: preview.type, ...preview.hit, spin: 0, scale: 1 }}
          nailScale={scale}
          selected={false}
        />
      )}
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
  charm: PlacedCharm
  nailScale: THREE.Vector3
  selected: boolean
  /** Left out for the drag preview, which isn't interactive. */
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void
}

function CharmMesh({ charm, nailScale, selected, onPointerDown }: CharmMeshProps) {
  const matrix = useMemo(() => charmMatrix(charm, nailScale), [charm, nailScale])
  return (
    <mesh
      geometry={charmGeometry(charm.type)}
      matrix={matrix}
      matrixAutoUpdate={false}
      userData={{ charmId: charm.id }}
      {...(onPointerDown
        ? {
            onPointerDown,
            onPointerOver: () => (document.body.style.cursor = 'grab'),
            onPointerOut: () => (document.body.style.cursor = ''),
          }
        : { raycast: () => null })}
    >
      <CharmMaterial type={charm.type} selected={selected} />
    </mesh>
  )
}
