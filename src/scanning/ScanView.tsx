import { formatPhotoMeasurement } from './measurementUnits'
import { compareNailUNet, selectionOverlap } from './nailCandidate'
import { estimateAutomaticScale, evaluateDepthCandidate, isPhotoMarker } from './metricCandidates'
import { compareMoGeBase, usableNailScale, type VirtualCalibration } from './virtualCalibration'
import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from 'react'

import MaskEditor, { type Point, type PointerPhase } from './MaskEditor'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { compareNailYOLO, yoloSegment } from './yoloNail'
import { detectAutomaticProfile, fitGuidedProfile, type ProfileResult } from './profileDetection'
import { analyzeNail, type NailMeasurements } from './nailMeasurements'
import type { CalibratedOutline, CalibratedProfile } from './nailShell'
import {
  ARCH_COLOR, ControlBar, Icon, LENGTH_COLOR, WIDTH_COLOR, IconButton, NumbersCard, PanelSection, SlideOver, StatusChip, pill,
  type NumberRow, type ScanUnit,
} from './scanUi'
import { Camera, Check, Eraser, Paintbrush, Play, Pointer, RefreshCw, RotateCcw, Ruler, WandSparkles } from 'lucide-react'

export type View = 'top' | 'front' | 'side'

export type ScanResult = {
  source: string
  outline?: CalibratedOutline
  profile?: CalibratedProfile
  outlineDetected?: boolean
  curveSet?: boolean
  profileEstimated?: boolean
  risePixels?: number
}

export type ScanResults = Partial<Record<View, ScanResult>>

type Tool = 'auto' | 'add' | 'erase' | 'calibrate' | 'curve'

// The backend reads the printed markers; without it there is nothing to print.
const markerSupported = Boolean(import.meta.env.VITE_CURED_SCALE_ORIGIN || import.meta.env.DEV)
const markerDownloads = [
  { label: '30 mm', file: 'calibration-marker-30mm-a4.pdf' },
  { label: '1¼ in', file: 'calibration-marker-1.25in-letter.pdf' },
] as const

/** One photo of the nail: detection, the overlay, its numbers and the Adjust panel. */
export default function ScanView({
  source,
  guidedCapture,
  view,
  unit,
  setUnit,
  setResults,
  estimatedChordMM,
  onRetake,
  onRotate,
  active,
}: {
  onRetake: () => void
  onRotate: (degrees: number) => void
  /** Whether this view is on screen; a modal opened while hidden would block the page. */
  active: boolean
  source: string
  guidedCapture: boolean
  estimatedChordMM?: number
  view: View
  unit: ScanUnit
  setUnit: (unit: ScanUnit) => void
  setResults: Dispatch<SetStateAction<ScanResults>>
}) {

  const [mask, setMask] = useState<string>()
  const [originalMask, setOriginalMask] = useState<string>()
  const [geometry, setGeometry] = useState<NailMeasurements | null>(null)
  const [profile, setProfile] = useState<ProfileResult | null>(null)
  const [history, setHistory] = useState<(string | undefined)[]>([])
  const defaultTool: Tool = view === 'top' ? 'auto' : 'curve'
  const [tool, setTool] = useState<Tool>(defaultTool)
  const [panelOpen, setPanelOpen] = useState(false)

  const [brush, setBrush] = useState(8)
  const [show, setShow] = useState(true)
  const [bedPoints, setBedPoints] = useState<[Point, Point]>()
  const bedAxis = bedPoints ?? geometry?.bedAxis
  const bedLength = bedAxis ? Math.abs(bedAxis[1].y - bedAxis[0].y) : 0

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState(view === 'top' ? 'Finding nail…' : 'Tracing curve…')

  const [confidence, setConfidence] = useState<number>()

  const [virtualScale, setVirtualScale] =
    useState<{ model: string; data: VirtualCalibration } | null>(null)

  const [virtualBusy, setVirtualBusy] = useState(false)
  const [virtualError, setVirtualError] = useState('')
  const [virtualRetry, setVirtualRetry] = useState(0)
  const [candidate, setCandidate] = useState<'base' | 'indoor' | 'apple' | 'uni'>('base')
  const [candidateFile, setCandidateFile] = useState<File>()
  const [candidateFocal, setCandidateFocal] = useState('')
  type Candidate = typeof candidate
  type Comparison = { model: Candidate; mask: string; data: VirtualCalibration }
  const [comparisons, setComparisons] = useState<Partial<Record<Candidate, Comparison>>>({})
  const [appliedCandidate, setAppliedCandidate] = useState<Candidate>()
  const [actualLength, setActualLength] = useState('')
  const [actualWidth, setActualWidth] = useState('')
  const candidateNames = { base: 'MoGe-2 Base', indoor: 'Depth Anything V2 Metric Indoor Small', apple: 'Apple Depth Pro', uni: 'UniDepth V2 Small' }
  const [candidateBusy, setCandidateBusy] = useState(false)
  const [candidateError, setCandidateError] = useState('')
  const [outlineCandidate, setOutlineCandidate] = useState<{
    reference: string
    result: Awaited<ReturnType<typeof compareNailUNet>>
  }>()
  const [outlineModel, setOutlineModel] = useState<'unet' | 'yolo'>('unet')
  const [outlineBusy, setOutlineBusy] = useState(false)
  const [outlineError, setOutlineError] = useState('')

  async function compareOutline(file: File) {
    if (!mask) return
    setOutlineBusy(true)
    setOutlineError('')
    setOutlineCandidate(undefined)
    try {
      const anchor = geometry ? {
        x: (geometry.axis[0].x + geometry.axis[1].x) / 2,
        y: (geometry.axis[0].y + geometry.axis[1].y) / 2,
      } : undefined
      let result
      if (outlineModel === 'yolo') {
        const alternative = await compareNailYOLO(source, file, anchor)
        result = {
          mask: alternative.mask,
          duration: alternative.duration,
          agreement: await selectionOverlap(mask, alternative.mask),
        }
      } else {
        result = await compareNailUNet(source, mask, file)
      }
      setOutlineCandidate({ reference: mask, result })
    } catch (error) {
      setOutlineError(error instanceof Error ? error.message : String(error))
    } finally {
      setOutlineBusy(false)
    }
  }

  async function compareCandidate() {
    if (!candidateFile || !mask) return
    setCandidateBusy(true)
    setCandidateError('')
    try {
      const data = candidate === 'base'
        ? await compareMoGeBase(source, mask, candidateFile)
        : await evaluateDepthCandidate(candidate, candidateFile, source, mask, Number(candidateFocal))
      setComparisons(previous => ({ ...previous, [candidate]: { model: candidate, mask, data } }))
    } catch (error) {
      setCandidateError(error instanceof Error ? error.message : String(error))
    } finally {
      setCandidateBusy(false)
    }
  }

  const knownWidthInput = useRef<HTMLInputElement>(null)
  // The popup shows once per photo; ScanView remounts for each new photo.
  const [calibrationDismissed, setCalibrationDismissed] = useState(false)
  const [knownWidth, setKnownWidth] = useState('')
  const defaultScaleMethod = view === 'top' ? 'ai' : 'reference'
  type ScaleMethod = 'reference' | 'width' | 'ai'
  const [scaleMethod, setScaleMethod] = useState<ScaleMethod>(defaultScaleMethod)
  // The method in use before a known size was typed, restored when the field is cleared.
  const [methodBeforeWidth, setMethodBeforeWidth] = useState<ScaleMethod>(defaultScaleMethod)

  useEffect(() => {

    setVirtualScale(null)
    setVirtualError('')

    if (view !== 'top' || !mask || !geometry || scaleMethod !== 'ai') {
      setVirtualBusy(false)
      return
    }

    const controller = new AbortController()

    setVirtualBusy(true)

    const deadline = setTimeout(() => {
      controller.abort()
      setVirtualError('Automatic size estimate timed out.')
      setVirtualBusy(false)
    }, 120_000)

    const timer = setTimeout(() => {

      estimateAutomaticScale(
        source,
        mask,
        geometry,
        controller.signal
      )
        .then(data => {
          if (!controller.signal.aborted) {
            setVirtualScale(data)
          }
        })
        .catch(error => {
          if (!controller.signal.aborted) {
            setVirtualError(String(error))
          }
        })
        .finally(() => {
          clearTimeout(deadline)
          if (!controller.signal.aborted) {
            setVirtualBusy(false)
          }
        })

    }, 500)

    return () => {
      clearTimeout(timer)
      clearTimeout(deadline)
      controller.abort()
    }

  }, [source, mask, geometry, view, virtualRetry, scaleMethod])

  const [reference, setReference] = useState('')
  const [refPoints, setRefPoints] = useState<Point[]>([])
  const [anchors, setAnchors] = useState<Point[]>([])
  const [guided, setGuided] = useState(false)

  const request = useRef(0)

  async function detect(
    point?: Point,
  ) {

    const id = ++request.current

    setBusy(true)
    setError('')
    setGuided(false)

    try {

      if (view === 'top') {

        const data = await yoloSegment(
          source,
          message => {
            if (id === request.current) setStatus(message)
          },
          point,
          undefined,
          guidedCapture,
        )

        if (id !== request.current) return

        setShow(true)
        setMask(data.mask)
        setOriginalMask(data.mask)
        setHistory([])
        setConfidence(data.score)

        setStatus('Nail found ✓')

      } else {

        setStatus('Tracing curve…')

        const data = await detectAutomaticProfile(source, view, message => {
          if (id === request.current) setStatus(message)
        })
        if (id !== request.current) return
        setProfile(data.profile)
        setAnchors(data.anchors)
        setGuided(true)
        setShow(true)
        setStatus('Curve set ✓')

      }

    } catch (e) {

      if (id !== request.current) return

      setError(e instanceof Error ? e.message : String(e))
      setStatus(view === 'top' ? 'Tap the nail'
        : view === 'side' ? 'Tap cuticle, tip, then the top' : 'Tap both edges, then the top')

    } finally {

      if (id === request.current) setBusy(false)
    }
  }

  useEffect(() => {
    void detect()

    return () => {
      request.current++
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source])

  useEffect(() => {

    let active = true

    setGeometry(null)

    if (mask && view === 'top') {

      // Preserve the user's edited selection.
      analyzeNail(mask, false, 'upright')
        .then(data => {
          if (active) {
            setGeometry(data)
            setError('')
          }
        })
        .catch(e => {
          if (active) setError(String(e))
        })
    }

    return () => {
      active = false
    }

  }, [mask, view])

  function editMask(next: string) {

    setHistory(old => [...old, mask].slice(-12))
    setMask(next)
    setStatus('Selection updated')
    setError('')
  }

  function undo() {

    if (!history.length) return

    setMask(history[history.length - 1])
    setHistory(old => old.slice(0, -1))
  }

  /** Back to the automatic result: the first detection, or a fresh one if that failed. */
  function reset() {
    setError('')
    if (view === 'top') {
      setBedPoints(undefined)
      if (originalMask) {
        if (mask !== originalMask) editMask(originalMask)
        setStatus('Nail found ✓')
      } else {
        void detect()
      }
      return
    }
    setAnchors([])
    setProfile(null)
    void detect()
  }

  const [imageSize, setImageSize] = useState({
    w: 0,
    h: 0,
  })

  useEffect(() => {

    const image = new Image()
    image.onload = () => setImageSize({
      w: image.naturalWidth,
      h: image.naturalHeight,
    })

    image.src = source

  }, [source])

  /** What a press on the photo is moving, if it started on a handle. */
  const dragging = useRef<{ kind: 'bed' | 'anchor'; index: number } | null>(null)
  const hitRadius = Math.max(imageSize.w, imageSize.h) * 0.05

  function moveBed(index: number, point: Point) {
    if (!bedAxis) return
    const other = bedAxis[1 - index]
    if (Math.abs(point.y - other.y) < 1) return
    const aligned = { x: other.x, y: point.y }
    setBedPoints(index === 0 ? [aligned, other] : [other, aligned])
  }

  function moveAnchor(index: number, point: Point) {
    const next = anchors.map((anchor, i) => i === index ? point : anchor)
    try {
      setProfile(fitGuidedProfile(next[0], next[1], next[2], imageSize.w, imageSize.h))
      setAnchors(next)
      setError('')
    } catch {
      // Keep the last curve that fit while the point is being dragged.
    }
  }

  function selectPoint(point: Point, phase: PointerPhase) {

    if (phase === 'up') {
      if (dragging.current) setStatus(dragging.current.kind === 'bed' ? 'Length updated' : 'Curve set ✓')
      dragging.current = null
      return
    }

    if (phase === 'move') {
      const drag = dragging.current
      if (drag?.kind === 'bed') moveBed(drag.index, point)
      else if (drag) moveAnchor(drag.index, point)
      return
    }

    if (tool === 'calibrate') {

      const next = refPoints.length === 2 ? [point] : [...refPoints, point]
      setRefPoints(next)
      if (next.length === 2) {
        setTool(defaultTool)
        setStatus(Number(reference) > 0 ? 'Scale set ✓' : 'Enter the reference length')
      } else {
        setStatus('Tap the other end')
      }

    } else if (view === 'top' && tool === 'auto') {

      const near = show && bedAxis
        ? bedAxis.findIndex(end => Math.hypot(point.x - end.x, point.y - end.y) < hitRadius)
        : -1
      if (near >= 0) {
        dragging.current = { kind: 'bed', index: near }
        return
      }
      void detect(point)

    } else if (view !== 'top' && tool === 'curve') {

      if (guided && anchors.length === 3) {
        const distance = (anchor: Point) => Math.hypot(point.x - anchor.x, point.y - anchor.y)
        const nearest = anchors.reduce((best, anchor, index) =>
          distance(anchor) < distance(anchors[best]) ? index : best, 0)
        dragging.current = { kind: 'anchor', index: nearest }
        moveAnchor(nearest, point)
        return
      }
      if (anchors.length < 2) {
        const next = [...anchors, point]
        setAnchors(next)
        setGuided(false)
        setError('')
        setProfile(null)
        setStatus(next.length === 2 ? 'Tap the top of the curve' : view === 'side' ? 'Tap the tip' : 'Tap the other edge')
        return
      }

      try {
        const next = fitGuidedProfile(anchors[0], anchors[1], point, imageSize.w, imageSize.h)
        setAnchors([...anchors, point])
        setProfile(next)
        setGuided(true)
        setError('')
        setStatus('Curve set ✓')
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error))
      }
    }
  }

  const referencePixels =
    refPoints.length === 2
      ? Math.hypot(
          refPoints[1].x - refPoints[0].x,
          refPoints[1].y - refPoints[0].y
        )
      : 0

  const referenceMM = Number(reference)

  const referenceScale =
    referencePixels > 10 &&
    Number.isFinite(referenceMM) &&
    referenceMM > 0
      ? referenceMM / referencePixels
      : 0

  const markedCurve = view !== 'top' && guided ? profile : null
  const measuredSpan = Number(knownWidth)
  const spanPixels = view === 'top' ? geometry?.maxWidthPixels : markedCurve?.chordPixels
  const widthScale = spanPixels && Number.isFinite(measuredSpan) && measuredSpan > 0 ? measuredSpan / spanPixels : 0

  const selectedComparison = appliedCandidate ? comparisons[appliedCandidate] : undefined
  const activeCandidate = selectedComparison?.mask === mask ? selectedComparison : undefined
  const aiScale = activeCandidate?.data.mmPerPixel ?? virtualScale?.data.mmPerPixel ?? 0
  const rejectedEstimate = Boolean(geometry && (virtualScale || activeCandidate) && !usableNailScale(geometry, aiScale))

  const enteredScale =
    scaleMethod === 'ai'
      ? rejectedEstimate ? 0 : aiScale
      : scaleMethod === 'width'
        ? widthScale
        : referenceScale

  const automaticProfileScale = markedCurve && estimatedChordMM && enteredScale <= 0
    ? estimatedChordMM / markedCurve.chordPixels : 0
  const mmPerPixel = enteredScale || automaticProfileScale
  const calibrated = Number.isFinite(mmPerPixel) && mmPerPixel > 0
  const fromMarker = scaleMethod === 'ai' && !activeCandidate && Boolean(virtualScale && isPhotoMarker(virtualScale.model))

  useEffect(() => {
    const result: ScanResult = { source, outlineDetected: view === 'top' && Boolean(geometry), curveSet: Boolean(markedCurve), profileEstimated: automaticProfileScale > 0 }
    if (calibrated && view === 'top' && geometry) {
      result.outline = { measurement: { ...geometry, lengthPixels: bedLength }, mmPerPixel, method: fromMarker ? 'reference' : scaleMethod }
    }
    if (calibrated && view !== 'top' && guided && profile?.heightSamplesPixels) {
      result.risePixels = profile.risePixels
      result.profile = {
        chordMM: profile.chordPixels * mmPerPixel,
        riseMM: profile.risePixels * mmPerPixel,
        samplesMM: profile.heightSamplesPixels.map(height => height * mmPerPixel),
      }
    }
    setResults(previous => ({ ...previous, [view]: result }))
  }, [automaticProfileScale, bedLength, calibrated, fromMarker, geometry, guided, markedCurve, mmPerPixel, profile, scaleMethod, setResults, source, view])

  const needsScale = view === 'top' && Boolean(geometry) && !calibrated
  const calibrationNeeded = active && needsScale && !virtualBusy && Boolean(rejectedEstimate || virtualError) && !calibrationDismissed

  function openScaleOptions() {
    setPanelOpen(true)
    requestAnimationFrame(() => knownWidthInput.current?.focus())
  }

  function tapReference() {
    setScaleMethod('reference')
    setKnownWidth('')
    setRefPoints([])
    setTool('calibrate')
    setShow(true)
    setStatus('Tap one end of the reference')
  }

  const measure = (pixels: number, area = false) => {
    const value = formatPhotoMeasurement(pixels, unit, mmPerPixel, area)
    return value === '—' ? value : `${value} ${unit}${area ? '²' : ''}`
  }

  const rows: NumberRow[] = view === 'top'
    ? geometry
      ? [
          { label: 'Length', value: measure(bedLength), color: LENGTH_COLOR },
          { label: 'Width', value: measure(geometry.maxWidthPixels), color: WIDTH_COLOR },
        ]
      : []
    : markedCurve
      ? [
          view === 'front'
            ? { label: 'Width', value: measure(markedCurve.chordPixels), color: WIDTH_COLOR }
            : { label: 'Length', value: measure(markedCurve.chordPixels), color: LENGTH_COLOR },
          { label: 'Arch', value: measure(markedCurve.risePixels), color: ARCH_COLOR },
        ]
      : []

  const scaleSource = calibrated
    ? automaticProfileScale > 0 ? 'From the top photo'
      : scaleMethod === 'width' ? 'From known size ✓'
        : scaleMethod === 'reference' ? 'From reference ✓'
          : fromMarker ? 'From marker ✓'
            : 'Estimated · check fit'
    : virtualBusy ? 'Measuring…' : 'Not set'

  const shownStatus = error
    || (tool === 'calibrate' ? (refPoints.length === 1 ? 'Tap the other end' : 'Tap one end of the reference') : '')
    || (view === 'top' && virtualBusy && !calibrated ? 'Measuring size…' : '')
    || (needsScale && !virtualBusy ? 'Size unknown' : '')
    || status

  const aspect = imageSize.w && imageSize.h ? imageSize.w / imageSize.h : 0
  const photoBox: CSSProperties = aspect
    ? { width: `min(100cqw, ${aspect} * 100cqh)`, aspectRatio: `${aspect}` }
    : { width: '100%', height: '100%' }

  return (
    <div className="absolute inset-0">

      {/* The photo fills the view like the live camera; the card, hint and buttons float over it. */}
      <div className="absolute inset-0 grid place-items-center [container-type:size]">
        <div className="relative" style={photoBox}>

          <MaskEditor
            source={source}
            mask={mask}
            mode={
              tool === 'add' || tool === 'erase'
                ? tool
                : tool === 'auto'
                  ? 'auto'
                  : 'point'
            }
            brush={brush}
            show={show}
            busy={busy}
            onMask={editMask}
            onPoint={selectPoint}
          />

          {imageSize.w > 0 && (
            <svg
              viewBox={`0 0 ${imageSize.w} ${imageSize.h}`}
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >

              {show && view === 'top' && scaleMethod === 'ai' && virtualScale?.data.placement?.aligned && (
                <polyline aria-label="Printed finger placement guide"
                  points={virtualScale.data.placement.points.map(([x, y]) => `${x},${y}`).join(' ')}
                  fill="none" stroke="#596d83" strokeWidth="1.5" strokeDasharray="4 4"
                  vectorEffect="non-scaling-stroke" />
              )}

              {show && geometry && view === 'top' && tool === 'auto' && [
                { section: geometry.widestSection, label: 'Maximum width', color: WIDTH_COLOR },
                { section: geometry.narrowestSection, label: 'Narrowest width', color: '#573486' },
              ].map(({ section, label, color }) => (
                <line key={label} x1={section.start.x} y1={section.start.y}
                  x2={section.end.x} y2={section.end.y} stroke={color}
                  strokeWidth="3" strokeDasharray={color === WIDTH_COLOR ? undefined : '4 3'}
                  vectorEffect="non-scaling-stroke">
                  <title>{label}</title>
                </line>
              ))}

              {show && bedAxis && geometry && view === 'top' && tool === 'auto' && (
                <>
                  <line
                    x1={bedAxis[0].x} y1={bedAxis[0].y}
                    x2={bedAxis[1].x} y2={bedAxis[1].y}
                    stroke={LENGTH_COLOR} strokeWidth="3" vectorEffect="non-scaling-stroke"
                  />
                  {bedAxis.map((point, index) => (
                    <circle key={index} cx={point.x} cy={point.y} r={Math.max(imageSize.w, imageSize.h) * 0.008}
                      fill={LENGTH_COLOR} stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke">
                      <title>{index === 0 ? 'Cuticle' : 'End of nail bed'}</title>
                    </circle>
                  ))}
                </>
              )}

              {show && profile && view !== 'top' && (
                <>
                  <polyline
                    points={profile.points.map(p => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke={ARCH_COLOR}
                    strokeWidth="3"
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={profile.points[0].x}
                    y1={profile.points[0].y}
                    x2={profile.points.at(-1)!.x}
                    y2={profile.points.at(-1)!.y}
                    stroke="white"
                    strokeDasharray="5 4"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}

              {refPoints.length === 2 && (
                <line
                  x1={refPoints[0].x}
                  y1={refPoints[0].y}
                  x2={refPoints[1].x}
                  y2={refPoints[1].y}
                  stroke="#329f78"
                  strokeWidth="3"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {refPoints.map((p, i) => (
                <circle
                  key={`ref-${i}`}
                  cx={p.x}
                  cy={p.y}
                  r={imageSize.w * 0.006}
                  fill="#329f78"
                  stroke="white"
                />
              ))}

              {show && anchors.map((p, i) => {
                const badge = Math.max(7, Math.min(imageSize.w, imageSize.h) * 0.022)
                return (
                  <g key={`anchor-${i}`}>
                    <circle cx={p.x} cy={p.y} r={badge * 0.35} fill={ARCH_COLOR} stroke="white" />
                    <circle cx={p.x} cy={p.y - badge * 1.55} r={badge} fill="#1b2a4a" />
                    <text x={p.x} y={p.y - badge * 1.55} textAnchor="middle"
                      dominantBaseline="central" fontSize={badge * 1.3} fontWeight="700" fill="white">
                      {i + 1}
                    </text>
                  </g>
                )
              })}

            </svg>
          )}
        </div>
      </div>

      {rows.length > 0 && <NumbersCard rows={rows} unit={unit} onUnit={setUnit} />}

      {shownStatus && <StatusChip tone={error ? 'error' : 'default'}>{shownStatus}</StatusChip>}

      <ControlBar>
        <IconButton label="Rotate left" onClick={() => onRotate(-90)}><Icon name="rotateLeft" /></IconButton>
        <IconButton label="Retake" onClick={onRetake}><Icon name="retake" /></IconButton>
        <IconButton label="Adjust" pressed={panelOpen} onClick={() => setPanelOpen(open => !open)}><Icon name="adjust" /></IconButton>
        <IconButton label="Rotate right" onClick={() => onRotate(90)}><Icon name="rotateRight" /></IconButton>
      </ControlBar>

      {panelOpen && (
        <SlideOver title="Adjust" onClose={() => setPanelOpen(false)}>

          {view === 'top' ? (
            <PanelSection title="Selection">
              <div className="grid grid-cols-3 gap-1.5">
                {([['auto', 'Auto', WandSparkles], ['add', 'Add', Paintbrush], ['erase', 'Erase', Eraser]] as const).map(([value, label, ToolIcon]) => (
                  <button key={value} type="button" disabled={busy} aria-pressed={tool === value}
                    onClick={() => {
                      setTool(value)
                      setShow(true)
                    }}
                    className={tool === value ? 'y2k-gloss inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full text-sm font-semibold' : pill}>
                    <ToolIcon aria-hidden className={`size-4 shrink-0 ${tool === value ? 'text-steel' : ''}`} />
                    {tool === value ? <span className="y2k-chrome-label">{label}</span> : label}
                  </button>
                ))}
              </div>
              {(tool === 'add' || tool === 'erase') && (
                <label className="mt-3 flex items-center gap-3 text-sm text-navy-500">
                  Brush
                  <input type="range" min="2" max="40" value={brush}
                    onChange={e => setBrush(Number(e.target.value))}
                    className="flex-1 accent-baby-500" />
                </label>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <IconButton label="Undo" className="size-11" disabled={!history.length || busy} onClick={undo}>
                  <Icon name="undo" className="size-5" />
                </IconButton>
                <button type="button" className={pill} disabled={busy} onClick={reset}><RotateCcw aria-hidden className="size-4 shrink-0" />Reset</button>
                <label className="ml-auto flex items-center gap-2 text-sm text-navy-500">
                  <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)}
                    className="size-4.5 accent-baby-500" />
                  Overlay
                </label>
              </div>
            </PanelSection>
          ) : (
            <PanelSection title="Curve">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={pill} disabled={busy} onClick={reset}><RotateCcw aria-hidden className="size-4 shrink-0" />Reset</button>
                <label className="ml-auto flex items-center gap-2 text-sm text-navy-500">
                  <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)}
                    className="size-4.5 accent-baby-500" />
                  Overlay
                </label>
              </div>
            </PanelSection>
          )}

          <PanelSection title="Scale">
            <p className={`mb-3 inline-flex rounded-full px-3 py-1 text-xs font-bold ${
              calibrated ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
            }`}>
              {scaleSource}
            </p>
            <label className="block text-sm text-navy-500">
              {view === 'side' ? 'Known length' : 'Known width'}
              <span className="mt-1 flex items-center gap-2">
                <input ref={knownWidthInput} type="number" inputMode="decimal" min="0.1" step="any"
                  value={knownWidth} placeholder="mm"
                  onChange={event => {
                    const value = event.target.value
                    setKnownWidth(value)
                    if (Number(value) > 0) {
                      if (scaleMethod !== 'width') setMethodBeforeWidth(scaleMethod)
                      setScaleMethod('width')
                    } else if (value === '' && scaleMethod === 'width') {
                      setScaleMethod(methodBeforeWidth)
                    }
                  }}
                  className="h-11 min-w-0 flex-1 rounded-xl border border-chrome bg-white px-3 text-base text-navy-700" />
                mm
              </span>
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={pill} onClick={tapReference}><Pointer aria-hidden className="size-4 shrink-0" />Tap a reference</button>
              {view === 'top' && (scaleMethod !== 'ai' || rejectedEstimate || virtualError) && !virtualBusy && (
                <button type="button" className={pill} disabled={!mask} onClick={() => {
                  setScaleMethod('ai')
                  setKnownWidth('')
                  setAppliedCandidate(undefined)
                  setVirtualRetry(value => value + 1)
                }}><RefreshCw aria-hidden className="size-4 shrink-0" />Estimate again</button>
              )}
            </div>
            {(tool === 'calibrate' || refPoints.length > 0) && (
              <label className="mt-3 block text-sm text-navy-500">
                Reference length
                <span className="mt-1 flex items-center gap-2">
                  <input type="number" inputMode="decimal" min="0.1" step="0.1" value={reference}
                    onChange={e => setReference(e.target.value)} placeholder="mm"
                    className="h-11 min-w-0 flex-1 rounded-xl border border-chrome bg-white px-3 text-base text-navy-700" />
                  mm
                </span>
              </label>
            )}
            {view === 'top' && markerSupported && (
              <p className="mt-3 text-xs text-navy-500">
                Print a marker:{' '}
                {markerDownloads.map(({ label, file }, index) => (
                  <span key={file}>
                    {index > 0 && ' · '}
                    <a className="font-semibold text-navy-600 underline" href={import.meta.env.BASE_URL + file} download>{label}</a>
                  </span>
                ))}
              </p>
            )}
          </PanelSection>

          {(geometry || markedCurve) && (
            <PanelSection title="More numbers">
              <dl className="space-y-1 text-sm text-navy-500">
                {geometry && view === 'top' && (
                  <>
                    <div className="flex justify-between"><dt>Narrowest width</dt><dd className="font-semibold text-navy-700">{measure(geometry.minInteriorWidthPixels)}</dd></div>
                    <div className="flex justify-between"><dt>Area</dt><dd className="font-semibold text-navy-700">{measure(geometry.areaPixels, true)}</dd></div>
                  </>
                )}
                {markedCurve && (
                  <div className="flex justify-between"><dt>Arc length</dt><dd className="font-semibold text-navy-700">{measure(markedCurve.arcPixels)}</dd></div>
                )}
              </dl>
              {geometry && view === 'top' && (
                <svg viewBox="0 0 300 85" className="mt-2 w-full" role="img" aria-label="Width from cuticle to tip">
                  <path d="M10 5 V75 H290" stroke="#c9d6e3" fill="none" />
                  <polyline
                    points={geometry.widths.map(
                      p => `${10 + p.position * 280},${75 - p.widthPixels / Math.max(1, geometry.maxWidthPixels) * 65}`
                    ).join(' ')}
                    fill="none"
                    stroke={ARCH_COLOR}
                    strokeWidth="2"
                  />
                </svg>
              )}
            </PanelSection>
          )}

          <details className="border-t border-chrome pt-3 text-xs text-navy-500">
            <summary className="cursor-pointer font-pixel text-lg uppercase tracking-[0.2em] text-navy-400">Developer</summary>
            <pre className="mt-2 overflow-auto">
              {JSON.stringify({
                confidence, calibrated, virtualScale, virtualError, rejectedEstimate,
                mmPerPixel, maskEdited: history.length > 0, axisRatio: geometry?.axisRatio,
                profileEdgeStrength: profile?.edgeStrength,
              }, null, 2)}
            </pre>
            {view === 'top' && (
              <>
                {geometry && mask && (
                  <div className="my-2 rounded-xl border border-chrome bg-white p-3">
                    <h4 className="font-semibold">Compare metric models on this photo</h4>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <select aria-label="Candidate depth model" value={candidate} disabled={candidateBusy}
                        onChange={event => {
                          setCandidate(event.target.value as typeof candidate)
                          setCandidateFile(undefined)
                          setCandidateError('')
                        }}>
                        <option value="base">MoGe-2 Base</option>
                        <option value="indoor">Depth Anything V2 Metric Indoor Small</option>
                        <option value="apple">Apple Depth Pro</option>
                        <option value="uni">UniDepth V2 Small</option>
                      </select>
                      <input key={candidate} type="file" accept=".onnx" aria-label="Local ONNX checkpoint"
                        disabled={candidateBusy} onChange={event => setCandidateFile(event.target.files?.[0])} />
                      {candidate === 'indoor' && <input type="number" min="1" value={candidateFocal}
                        aria-label="Camera focal length in photo pixels" placeholder="Focal length (px)"
                        onChange={event => setCandidateFocal(event.target.value)} />}
                      <button type="button" className={pill} disabled={candidateBusy || !candidateFile || virtualBusy}
                        onClick={() => void compareCandidate()}><Play aria-hidden className="size-4 shrink-0" />{candidateBusy ? 'Running comparison…' : 'Run comparison'}</button>
                    </div>
                    {candidateError && <p role="status" className="mt-2">{candidateError}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input type="number" min="0.1" step="0.1" value={actualLength} aria-label="Measured nail length in millimeters"
                        placeholder="Caliper length (mm)" onChange={event => setActualLength(event.target.value)} />
                      <input type="number" min="0.1" step="0.1" value={actualWidth} aria-label="Measured nail width in millimeters"
                        placeholder="Caliper width (mm)" onChange={event => setActualWidth(event.target.value)} />
                    </div>
                    {[
                      ...(virtualScale ? [{ model: 'automatic' as const, mask, data: virtualScale.data }] : []),
                      ...Object.values(comparisons).filter(result => result.mask === mask),
                    ].map(({ model, data }) => {
                      const usable = usableNailScale(geometry, data.mmPerPixel)
                      const length = bedLength * data.mmPerPixel
                      const width = geometry.maxWidthPixels * data.mmPerPixel
                      return <div key={model} className="mt-2 border-t border-chrome pt-2">
                        <p>
                          {model === 'automatic' ? virtualScale?.model : candidateNames[model]} · {length.toFixed(2)} × {width.toFixed(2)} mm · {(data.durationMs / 1000).toFixed(1)} s
                          {usable ? '' : ' · outside the allowed range'}
                        </p>
                        {(Number(actualLength) > 0 || Number(actualWidth) > 0) && <p>
                          {Number(actualLength) > 0 && `Length error ${Math.abs(length - Number(actualLength)).toFixed(2)} mm. `}
                          {Number(actualWidth) > 0 && `Width error ${Math.abs(width - Number(actualWidth)).toFixed(2)} mm.`}
                        </p>}
                        <button type="button" className={pill + ' mt-1'} disabled={model === 'automatic' ? !activeCandidate : !usable || activeCandidate?.model === model}
                          onClick={() => {
                            setAppliedCandidate(model === 'automatic' ? undefined : model)
                            setScaleMethod('ai')
                          }}><Check aria-hidden className="size-4 shrink-0" />{model === 'automatic' ? 'Restore automatic estimate' : 'Use estimate in measurements'}</button>
                      </div>
                    })}
                  </div>
                )}
                <div className="my-2 rounded-xl border border-chrome bg-white p-3">
                  <h4 className="font-semibold">Compare nail segmentation</h4>
                  <select aria-label="Candidate segmentation model" value={outlineModel} disabled={outlineBusy}
                    onChange={event => {
                      setOutlineModel(event.target.value as typeof outlineModel)
                      setOutlineCandidate(undefined)
                      setOutlineError('')
                    }}>
                    <option value="unet">Nail U-Net</option>
                    <option value="yolo">Alternative nail YOLO</option>
                  </select>
                  <input className="mt-2" type="file" accept=".onnx" aria-label="Local segmentation ONNX checkpoint"
                    disabled={!mask || outlineBusy || virtualBusy} onChange={event => {
                      const file = event.target.files?.[0]
                      if (file) void compareOutline(file)
                      event.target.value = ''
                    }} />
                  {outlineBusy && <p role="status">Running segmentation…</p>}
                  {outlineError && <p role="status">{outlineError}</p>}
                  {outlineCandidate?.reference === mask && outlineCandidate && (
                    <div className="mt-2">
                      <p>{(outlineCandidate.result.agreement * 100).toFixed(1)}% overlap with current selection · {(outlineCandidate.result.duration / 1000).toFixed(2)} s</p>
                      <button type="button" className={pill + ' mt-1'} onClick={() => editMask(outlineCandidate.result.mask)}><Check aria-hidden className="size-4 shrink-0" />Use candidate selection</button>
                    </div>
                  )}
                </div>
              </>
            )}
          </details>
        </SlideOver>
      )}

      <ConfirmDialog
        open={calibrationNeeded}
        tone="default"
        title="Calibration needed"
        hideCancel
        closeOnBackdrop={false}
        secondaryLabel="Enter size"
        secondaryIcon={Ruler}
        confirmLabel="Retake photo"
        confirmIcon={Camera}
        onCancel={() => setCalibrationDismissed(true)}
        onSecondary={() => {
          setCalibrationDismissed(true)
          openScaleOptions()
        }}
        onConfirm={() => {
          setCalibrationDismissed(true)
          onRetake()
        }}
      >
        {markerSupported ? (
          <div className="mt-3 text-left text-sm text-navy-600">
            <p>Print a marker at 100%, place it beside your nail and retake.</p>
            <ul className="mt-3 space-y-2">
              {[
                { label: '30 mm marker', files: [['calibration-marker-30mm.svg', 'SVG'], ['calibration-marker-30mm-a4.pdf', 'PDF · A4']] },
                { label: '1¼ in marker', files: [['calibration-marker-1.25in.svg', 'SVG'], ['calibration-marker-1.25in-letter.pdf', 'PDF · Letter']] },
              ].map(({ label, files }) => (
                <li key={label} className="flex items-center justify-between gap-2 rounded-xl border border-chrome bg-white/80 px-3 py-2">
                  <span className="font-semibold">{label}</span>
                  <span className="flex gap-1.5">
                    {files.map(([file, format]) => (
                      <a key={file} className="rounded-full border border-chrome bg-white px-3 py-1 text-xs font-semibold"
                        href={import.meta.env.BASE_URL + file} download>{format}</a>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-3 text-sm text-navy-600">Retake the photo or enter the nail width.</p>
        )}
      </ConfirmDialog>
    </div>
  )
}
