import { formatMillimeters, formatPhotoMeasurement, type MeasurementUnit } from './measurementUnits'
import { compareNailUNet, selectionOverlap } from './nailCandidate'
import './scan-layout.css'
import { estimateAutomaticScale, evaluateDepthCandidate, isPhotoMarker } from './metricCandidates'
import { compareMoGeBase } from './virtualCalibration'
import { usableNailScale } from './virtualCalibration'
import type { VirtualCalibration } from './virtualCalibration'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'

import MaskEditor from './MaskEditor'
import { ConfirmDialog } from '../components/ConfirmDialog'
import type { Point } from './MaskEditor'

import { compareNailYOLO, yoloSegment } from './yoloNail'
import { detectAutomaticProfile, fitGuidedProfile } from './profileDetection'
import { analyzeNail } from './nailMeasurements'

import type { ProfileResult } from './profileDetection'
import type { NailMeasurements } from './nailMeasurements'
import type { CalibratedOutline, CalibratedProfile, MeasuredNail } from './nailShell'

const NailShellPreview = lazy(() => import('./NailShellPreview'))

type ScanResult = {
  source: string
  outline?: CalibratedOutline
  profile?: CalibratedProfile
  outlineDetected?: boolean
  curveSet?: boolean
  profileEstimated?: boolean
  risePixels?: number
}

type View = 'top' | 'front' | 'side'
type Unit = MeasurementUnit
type Tool = 'smart' | 'auto' | 'add' | 'erase' | 'calibrate' | 'curve' | 'bed'

const views: View[] = ['top', 'front', 'side']

const button =
  'rounded-full border border-chrome bg-white/80 px-4 py-2 text-sm font-semibold text-navy-500'

// The backend reads the printed markers; without it there is nothing to print.
const markerSupported = Boolean(import.meta.env.VITE_CURED_SCALE_ORIGIN || import.meta.env.DEV)
const markerDownloads = [
  { label: '30 mm marker', files: [['calibration-marker-30mm.svg', 'SVG'], ['calibration-marker-30mm-a4.pdf', 'PDF · A4']] },
  { label: '1¼ in marker', files: [['calibration-marker-1.25in.svg', 'SVG'], ['calibration-marker-1.25in-letter.pdf', 'PDF · Letter']] },
] as const

export default function HybridDetection({
  images,
  requestedView,
  cameraTop = false,
  visible = true,
  onCapture,
  onRetake,
  onUseScan,
}: {
  images: Partial<Record<View, string>>
  cameraTop?: boolean
  /** False while the scanner shows the camera instead of this review. */
  visible?: boolean
  requestedView?: View
  onCapture: (view: View) => void
  onRetake: (view: View) => void
  onUseScan: (scan: MeasuredNail) => void
}) {
  const [view, setView] = useState<View>('top')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [unit, setUnit] = useState<Unit>('mm')
  const [results, setResults] = useState<Partial<Record<View, ScanResult>>>({})
  const [visited, setVisited] = useState<View[]>(['top'])
  // A newly captured profile becomes the current review view.
  useEffect(() => {
    if (!requestedView || !images[requestedView]) return
    setView(requestedView)
    setVisited(previous => previous.includes(requestedView) ? previous : [...previous, requestedView])
  }, [images, requestedView])
  const outline = results.top?.source === images.top ? results.top?.outline ?? null : null
  const front = results.front?.source === images.front ? results.front?.profile ?? null : null
  const side = results.side?.source === images.side ? results.side?.profile ?? null : null

  const displayMillimeters = (value: number) => formatMillimeters(value, unit === 'px' ? 'mm' : unit)
  const outlineDetected = results.top?.source === images.top && results.top?.outlineDetected
  const measurementsReady = Boolean(outline && (front || side))
  const summaryRef = useRef<HTMLDetailsElement>(null)
  function describeProfile(profile: CalibratedProfile | null, angle: 'front' | 'side') {
    if (!profile) {
      if (!images[angle]) return 'Add photo'
      return results[angle]?.source === images[angle] && results[angle]?.curveSet
        ? 'Curve set · add scale' : 'Set curve'
    }
    const prefix = results[angle]?.profileEstimated ? 'Estimated arch' : 'Arch height'
    return `${prefix} ${displayMillimeters(profile.riseMM)} ${unit === 'px' ? 'mm' : unit}`
  }

  function changeView(next: View) {
    if (!images[next]) {
      onCapture(next)
      return
    }
    setView(next)
    setVisited(previous => previous.includes(next) ? previous : [...previous, next])
  }

  return (
    <section className="cured-workspace text-center">
      <div className="cured-review-actions mb-2 flex flex-wrap items-center justify-between gap-2">
        <details className="rounded-xl border border-chrome bg-white/60 px-2 py-1 text-left text-sm">
          <summary className="cursor-pointer">
            {view === 'top' ? '1. Top outline' : `2. ${view === 'front' ? 'Front' : 'Side'} curvature`}
          </summary>
          <p className="mt-1 text-xs text-navy-500">One profile is enough to preview. Add both to shape the curve in both directions.</p>
          <nav className="mt-2 flex flex-wrap gap-1" aria-label="Scan photos">
            {views.map(item => (
              <button key={item} type="button" aria-pressed={view === item}
                onClick={() => changeView(item)}
                className={button + ' ' + (view === item ? 'y2k-gloss' : '')}>
                {item === 'top' ? 'Top outline' : item === 'front' ? 'Front · Across the nail' : 'Side · Along the nail'}
              </button>
            ))}
          </nav>
          <ul className="mt-2 space-y-1 text-xs text-navy-500">
            <li>Across the nail · {describeProfile(front, 'front')}</li>
            <li>Along the nail · {describeProfile(side, 'side')}</li>
          </ul>
        </details>
        <div className="flex gap-1">
          <button className={button} onClick={() => onCapture(view)}>Change photo</button>
        </div>
      </div>
      {visited.map(item => images[item] && (
        <div key={item} hidden={view !== item}>
          <ScanView key={images[item]} source={images[item]} view={item} guidedCapture={item === 'top' && cameraTop}
            unit={unit} setUnit={setUnit} setResults={setResults}
            onRetake={item === 'top' ? () => onRetake('top') : undefined}
            active={visible && view === item}
            estimatedChordMM={outline && item !== 'top'
              ? (item === 'front' ? outline.measurement.maxWidthPixels : outline.measurement.lengthPixels) * outline.mmPerPixel
              : undefined} />
        </div>
      ))}
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {view === 'top' && outlineDetected && (
          <button className={button + ' y2k-gloss'} onClick={() => changeView('front')}>Next · Front curvature</button>
        )}
        {view !== 'top' && (
          <>
            <button className={button} onClick={() => changeView('top')}>Back to top outline</button>
            {view === 'front' && (
              <button className={button} onClick={() => changeView('side')}>Add side curvature</button>
            )}
            {measurementsReady && (
              <button className={button + ' y2k-gloss'} onClick={() => {
                if (!summaryRef.current) return
                summaryRef.current.open = true
                summaryRef.current.scrollIntoView({ block: 'start' })
              }}>Review measurements</button>
            )}
          </>
        )}
      </div>
      {(images.front || images.side) && !measurementsReady && (
        <p className="mt-2 text-sm text-navy-500" role="status">
          {outline ? 'Finish a curvature trace to review results.' : 'Final measurements need a physical scale from the top photo.'}
        </p>
      )}
      {measurementsReady && (
        <details ref={summaryRef} className="mt-2 rounded-2xl border border-chrome bg-white/60 p-2" onToggle={event => setPreviewOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-semibold">3. Measurements and 3D preview</summary>
          {previewOpen && outline && (
            <div className="mt-2 rounded-xl bg-white/60 p-3 text-left text-sm">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-semibold">Final measurements</h3>
                <MeasurementUnits unit={unit} setUnit={setUnit} />
              </div>
              <dl className="grid grid-cols-2 gap-2">
                <div><dt>Nail-bed length</dt><dd>{formatPhotoMeasurement(outline.measurement.lengthPixels, unit, outline.mmPerPixel)} {unit}</dd></div>
                <div><dt>Maximum width</dt><dd>{formatPhotoMeasurement(outline.measurement.maxWidthPixels, unit, outline.mmPerPixel)} {unit}</dd></div>
                <div><dt>Narrowest interior width</dt><dd>{formatPhotoMeasurement(outline.measurement.minInteriorWidthPixels, unit, outline.mmPerPixel)} {unit}</dd></div>
                {front && <div><dt>Front arch height</dt><dd>{unit === 'px' ? results.front?.risePixels?.toFixed(1) : formatMillimeters(front.riseMM, unit)} {unit}</dd></div>}
                {side && <div><dt>Side arch height</dt><dd>{unit === 'px' ? results.side?.risePixels?.toFixed(1) : formatMillimeters(side.riseMM, unit)} {unit}</dd></div>}
              </dl>
            </div>
          )}
          {previewOpen && (
            <Suspense fallback={<p className="mt-2 text-sm">Loading 3D preview…</p>}>
              <NailShellPreview outline={outline} front={front} side={side} unit={unit} onUseScan={onUseScan}
                estimatedProfile={Boolean(results.front?.profileEstimated || results.side?.profileEstimated)} />
            </Suspense>
          )}
        </details>
      )}
    </section>
  )
}

function MeasurementUnits({ unit, setUnit }: { unit: Unit; setUnit: (unit: Unit) => void }) {
  return (
    <select aria-label="Measurement units" value={unit}
      onChange={event => setUnit(event.target.value as Unit)}
      className="rounded-full border border-chrome bg-white px-2 py-1 text-sm">
      <option value="px">px</option>
      <option value="mm">mm</option>
      <option value="cm">cm</option>
      <option value="in">inches</option>
    </select>
  )
}

function ScanView({
  source,
  guidedCapture,
  view,
  unit,
  setUnit,
  setResults,
  estimatedChordMM,
  onRetake,
  active,
}: {
  onRetake?: () => void
  /** Whether this view is on screen; a modal opened while hidden would block the page. */
  active: boolean
  source: string
  guidedCapture: boolean
  estimatedChordMM?: number
  view: View
  unit: Unit
  setUnit: (unit: Unit) => void
  setResults: React.Dispatch<React.SetStateAction<Partial<Record<View, ScanResult>>>>
}) {

  const [mask, setMask] = useState<string>()
  const [originalMask, setOriginalMask] = useState<string>()

  const [geometry, setGeometry] =
    useState<NailMeasurements | null>(null)

  const [profile, setProfile] =
    useState<ProfileResult | null>(null)

  const [history, setHistory] =
    useState<(string | undefined)[]>([])

  const [tool, setTool] = useState<Tool>(
    'auto'
  )

  const [brush, setBrush] = useState(8)
  const [show, setShow] = useState(true)
  const [showLines, setShowLines] = useState(view === 'top')
  const [bedPoints, setBedPoints] = useState<[Point, Point]>()
  const [bedTarget, setBedTarget] = useState<0 | 1>(0)
  const bedAxis = bedPoints ?? geometry?.bedAxis
  const bedLength = bedAxis ? Math.abs(bedAxis[1].y - bedAxis[0].y) : 0

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState(view === 'top' ? 'Detecting nail…' : 'Set the nail curve when ready.')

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

  const scaleOptions = useRef<HTMLDetailsElement>(null)
  // The popup shows once per photo; ScanView remounts for each new photo.
  const [calibrationDismissed, setCalibrationDismissed] = useState(false)
  const [knownWidth, setKnownWidth] = useState('')
  const [scaleMethod, setScaleMethod] = useState<'reference' | 'width' | 'ai'>(view === 'top' ? 'ai' : 'reference')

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

        setStatus('Nail detected — refine if needed')

      } else {

        setStatus('Tracing nail profile…')

        const data = await detectAutomaticProfile(source, view, message => {
          if (id === request.current) setStatus(message)
        })
        if (id !== request.current) return
        setProfile(data.profile)
        setAnchors(data.anchors)
        setGuided(true)
        setShow(true)
        setStatus('Nail curve detected. Adjust if needed.')

      }

    } catch (e) {

      if (id !== request.current) return

      setError(e instanceof Error ? e.message : String(e))
      setStatus('Manual adjustment available')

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

  function selectPoint(point: Point) {

    if (tool === 'calibrate') {

      setRefPoints(old =>
        old.length === 2 ? [point] : [...old, point]
      )

    } else if (view === 'top' && tool === 'bed' && bedAxis) {
      const other = bedAxis[1 - bedTarget]
      if (Math.abs(point.y - other.y) < 1) return
      const aligned = { x: other.x, y: point.y }
      setBedPoints(bedTarget === 0 ? [aligned, other] : [other, aligned])
      setStatus(bedTarget === 0 ? 'Tap the end of the nail bed.' : 'Nail-bed length updated.')
      if (bedTarget === 0) setBedTarget(1)
    } else if (view === 'top' && tool === 'auto') {

      void detect(point)

    } else if (view !== 'top' && tool === 'curve') {

      if (guided && anchors.length === 3) {
        const distance = (anchor: Point) => Math.hypot(point.x - anchor.x, point.y - anchor.y)
        const nearest = anchors.reduce((best, anchor, index) =>
          distance(anchor) < distance(anchors[best]) ? index : best, 0)
        const next = anchors.map((anchor, index) => index === nearest ? point : anchor)
        try {
          setProfile(fitGuidedProfile(next[0], next[1], next[2], imageSize.w, imageSize.h))
          setAnchors(next)
          setError('')
          setStatus('Curve point updated.')
        } catch (error) {
          setError(error instanceof Error ? error.message : String(error))
        }
        return
      }
      if (anchors.length < 2) {
        const next = [...anchors, point]
        setAnchors(next)
        setGuided(false)
        setError('')
        setProfile(null)
        setStatus(next.length === 2 ? 'Tap the crown of the nail' : 'Tap the other nail edge')
        return
      }

      try {
        const next = fitGuidedProfile(anchors[0], anchors[1], point, imageSize.w, imageSize.h)
        setAnchors([...anchors, point])
        setProfile(next)
        setGuided(true)
        setError('')
        setStatus('Nail curve set')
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

  useEffect(() => {
    const result: ScanResult = { source, outlineDetected: view === 'top' && Boolean(geometry), curveSet: Boolean(markedCurve), profileEstimated: automaticProfileScale > 0 }
    if (calibrated && view === 'top' && geometry) {
      result.outline = { measurement: { ...geometry, lengthPixels: bedLength }, mmPerPixel, method: scaleMethod === 'ai' && !activeCandidate && virtualScale && isPhotoMarker(virtualScale.model) ? 'reference' : scaleMethod }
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
  }, [activeCandidate, automaticProfileScale, bedLength, calibrated, geometry, guided, markedCurve, mmPerPixel, profile, scaleMethod, setResults, source, view, virtualScale])

  const needsScale = view === 'top' && Boolean(geometry) && !calibrated
  const calibrationNeeded = active && needsScale && !virtualBusy && Boolean(rejectedEstimate || virtualError) && !calibrationDismissed
  const metrics: [string, number][] =
    view === 'top'
      ? geometry
        ? [
            ['Nail-bed length', bedLength],
            ['Maximum width', geometry.maxWidthPixels],
            ['Narrowest interior width', geometry.minInteriorWidthPixels],
            ['Width at 20%', geometry.proximalCandidateWidthPixels],
            ['Width at 80%', geometry.distalCandidateWidthPixels],
            ['Projected area', geometry.areaPixels],
          ]
        : []
      : guided && profile
        ? [
            ['Chord', profile.chordPixels],
            [view === 'front' ? 'Transverse arch height' : 'Longitudinal arch height', profile.risePixels],
            ['Arc length', profile.arcPixels],
          ]
        : []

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

  const tools: [Tool, string][] = view === 'top'
    ? [
        ['auto', 'Auto select'],
        
        ['add', '+ Add'],
        ['erase', '− Erase'],
        ['calibrate', 'Calibrate'],
      ]
    : [
        ['curve', 'Set nail curve'],
        ['calibrate', 'Calibrate'],
      ]

  return (
    <div className="cured-scan-layout grid gap-2 text-left">

      {/* Main editing viewport */}

      <div className="min-w-0 rounded-3xl border border-chrome bg-white/60 p-4">

        <div className="flex justify-center rounded-2xl bg-baby-100/40">

          <div className="relative inline-flex max-w-full">

            <MaskEditor
              source={source}
              mask={mask}
              mode={
                tool === 'add' || tool === 'erase' || tool === 'smart'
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

                {show && bedAxis && geometry && view === 'top' &&
                  (tool === 'auto' || tool === 'bed') && (
                  <>
                    <line
                      x1={bedAxis[0].x} y1={bedAxis[0].y}
                      x2={bedAxis[1].x} y2={bedAxis[1].y}
                      stroke="#942a52" strokeWidth="3" vectorEffect="non-scaling-stroke"
                    />
                    {bedAxis.map((point, index) => (
                      <circle key={index} cx={point.x} cy={point.y} r={imageSize.w * 0.009}
                        fill={tool === 'bed' && bedTarget === index ? 'white' : '#942a52'}
                        stroke="#942a52" strokeWidth="2" vectorEffect="non-scaling-stroke">
                        <title>{index === 0 ? 'Cuticle' : 'End of nail bed'}</title>
                      </circle>
                    ))}
                  </>
                )}

                {show && showLines && geometry && view === 'top' &&
                  (tool === 'auto' || tool === 'bed') && [
                    { section: geometry.widestSection, label: 'Maximum width', color: '#0b5974' },
                    { section: geometry.narrowestSection, label: 'Narrowest interior width', color: '#573486' },
                  ].map(({ section, label, color }) => (
                    <line key={label} x1={section.start.x} y1={section.start.y}
                      x2={section.end.x} y2={section.end.y} stroke={color}
                      strokeWidth="3" strokeDasharray={label === 'Maximum width' ? undefined : '4 3'}
                      vectorEffect="non-scaling-stroke">
                      <title>{label}</title>
                    </line>
                  ))}

                {show && profile && (guided || showLines) && view !== 'top' && (
                  <>

                    <polyline
                      points={profile.points.map(
                        p => `${p.x},${p.y}`
                      ).join(' ')}
                      fill="none"
                      stroke="#3a9ad9"
                      strokeWidth="3"
                      vectorEffect="non-scaling-stroke"
                    />

                    {(guided || showLines) && (
                      <line
                        x1={profile.points[0].x}
                        y1={profile.points[0].y}
                        x2={profile.points.at(-1)!.x}
                        y2={profile.points.at(-1)!.y}
                        stroke="white"
                        strokeDasharray="5 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}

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

                {anchors.map((p, i) => {
                  const badge = Math.max(7, Math.min(imageSize.w, imageSize.h) * 0.022)
                  return (
                    <g key={`anchor-${i}`}>
                      <circle cx={p.x} cy={p.y} r={badge * 0.35} fill="#3a9ad9" stroke="white" />
                      <circle cx={p.x} cy={p.y - badge * 1.55} r={badge} fill="#1b2a4a" />
                      <text x={p.x} y={p.y - badge * 1.55} textAnchor="middle"
                        dominantBaseline="central" fontSize={badge * 1.3} fontWeight="700" fill="white">
                        {i + 1}
                        <title>{i === 0 ? 'First endpoint' : i === 1 ? 'Second endpoint' : 'Crown'}</title>
                      </text>
                    </g>
                  )
                })}

              </svg>
            )}

          </div>

        </div>

        {view === 'top' && (
          <details className="mt-2 rounded-xl border border-chrome px-2 py-1 text-sm">
            <summary className="cursor-pointer font-semibold">Refine selection</summary>

        <div className="mt-2 flex flex-wrap justify-center gap-2">

          {tools.filter(([value]) => value !== 'calibrate').map(([value, label]) => (

            <button
              key={value}
              disabled={busy}
              onClick={() => {
                setTool(value)
                setShow(true)
              }}
              className={
                button +
                (tool === value ? ' y2k-gloss' : '')
              }
            >
              {label}
            </button>

          ))}

        </div>

        {(tool === 'add' || tool === 'erase' || tool === 'smart') && (
          <div className="mx-auto mt-4 max-w-sm">

            <div className="flex justify-between text-sm">
              <span>Brush size</span>
              <span>{brush} px</span>
            </div>

            <input
              type="range"
              min="2"
              max="40"
              value={brush}
              onChange={e => setBrush(Number(e.target.value))}
              className="mt-2 w-full accent-[#3a9ad9]"
            />

            <p className="mt-2 text-center text-xs text-navy-500">
              {tool === 'smart'
                ? 'Brush inside the nail to expand toward nearby edges.'
                : tool === 'add'
                ? 'Brush over missed nail areas.'
                : 'Brush over unwanted selected areas.'}
            </p>

          </div>
        )}

        <div className="mt-2 flex flex-wrap justify-center gap-2">

          {view === 'top' && (
            <>

              <button
                className={button}
                disabled={!history.length || busy}
                onClick={undo}
              >
                Undo
              </button>

              <button
                className={button}
                disabled={!originalMask || busy}
                onClick={() => {
                  if (originalMask) editMask(originalMask)
                }}
              >
                Reset mask
              </button>

              <button
                className={button}
                disabled={busy}
                onClick={() => {
                  setHistory(old =>
                    [...old, mask].slice(-12)
                  )

                  setMask(undefined)
                }}
              >
                Clear selection
              </button>

            </>
          )}

          <button
            className={button}
            disabled={busy}
            onClick={() => {
              setAnchors([])
              void detect()
            }}
          >
            Retry detection
          </button>
          <button className={button} onClick={() => setShow(value => !value)}>
            {show ? 'Hide overlay' : 'Show overlay'}
          </button>
          <button className={button} onClick={() => setShowLines(value => !value)}>
            {showLines ? 'Hide width lines' : 'Show width lines'}
          </button>
        </div>
          </details>
        )}
        {view !== 'top' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button className={button} disabled={busy} onClick={() => {
              setTool('curve')
              if (guided) {
                setStatus('Tap near a numbered point to adjust it.')
                return
              }
              setAnchors([])
              setGuided(false)
              setProfile(null)
              setShow(true)
              setError('')
              setStatus(view === 'side'
                ? 'Tap the cuticle, tip, then crown.'
                : 'Tap the left edge, right edge, then crown.')
            }}>{guided ? 'Adjust curve' : 'Set nail curve'}</button>
            <details className="text-xs">
              <summary className="cursor-pointer">Profile tools</summary>
              <button className={button} disabled={busy} onClick={() => {
                setAnchors([])
                setShow(true)
                setShowLines(true)
                void detect()
              }}>Retry automatic curve</button>
            </details>
          </div>
        )}

        <p role="status" className="mt-2 text-center text-sm text-navy-500">
          {status}
        </p>

        {error && (
          <p className="mt-2 text-center text-sm text-red-500">
            {error}
          </p>
        )}

      </div>

      {/* Measurement sidebar */}

      <aside className="cured-results rounded-3xl border border-chrome bg-white/70 p-4">

        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="font-display text-xl font-bold">Measurements</h3>
          <MeasurementUnits unit={unit} setUnit={setUnit} />
        </div>

        <p role="status" className="mb-2 text-xs text-navy-500">
          {calibrated
            ? automaticProfileScale > 0
              ? `Estimated from the top-view ${view === 'front' ? 'width' : 'length'} · check before printing`
              : scaleMethod === 'ai' && !activeCandidate && virtualScale && isPhotoMarker(virtualScale.model)
                ? virtualScale.data.placement?.aligned
                  ? `${virtualScale.model.replace(' photo', '')} calibrated · nail aligned with the print guide`
                  : virtualScale.data.placement
                    ? `${virtualScale.model.replace(' photo', '')} calibrated · if using the placement sheet, align the fingertip with the ticks`
                    : `${virtualScale.model.replace(' photo', '')} calibrated`
                : scaleMethod === 'ai' ? `${activeCandidate ? candidateNames[activeCandidate.model] : virtualScale?.model ?? 'AI'} estimate · check scale before printing` : 'Calibrated from your reference'
            : view !== 'top'
              ? markedCurve ? 'Enter the measured chord to see the curve dimensions.'
                : busy ? 'Finding the nail edge…' : 'If the automatic trace misses, set the two endpoints and crown.'
              : rejectedEstimate || virtualError
                ? 'Automatic scale unavailable. Enter a measured width or use a photo reference.'
                : virtualBusy ? 'Estimating the photo scale. Select px to view image measurements now.'
                  : geometry ? 'Enter a measured width or use a photo reference.' : 'Waiting for a nail outline.'}
        </p>

        <div className="cured-measurement-grid grid gap-2">

          {(view === 'top' ? metrics.slice(0, 3) : metrics).map(([label, value]) => (

            <div
              key={label}
              className="rounded-xl border border-chrome bg-white/70 p-3"
            >
              <p className="flex items-start gap-1.5 text-xs text-navy-500">
                {view === 'top' && <span aria-hidden="true" className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: label === 'Maximum width' ? '#0b5974' : label === 'Nail-bed length' ? '#942a52' : '#573486' }} />}
                {label}
              </p>

              <p className="mt-1 font-display text-xl text-navy-700">
                {formatPhotoMeasurement(value, unit, mmPerPixel, label === 'Projected area')}
              </p>

              <p className="text-xs">
                {unit}{label === 'Projected area' ? '²' : ''}
              </p>

            </div>

          ))}

        </div>

        {markedCurve && (
          <div className="mt-2 space-y-2 text-sm">
            <p className="text-navy-500">
              Arch height is {(100 * markedCurve.risePixels / markedCurve.chordPixels).toFixed(1)}% of the chord.
            </p>
            <label className="block font-semibold" htmlFor={`measured-${view}-chord`}>Measured chord (mm)</label>
            <p className="text-xs text-navy-500">Enter the real straight-line distance from point 1 to point 2 to replace the estimate.</p>
            <div className="flex items-center gap-2">
              <input id={`measured-${view}-chord`} type="number" min="0.01" step="0.01"
                value={knownWidth} placeholder="Enter chord in mm"
                className="min-w-0 flex-1 rounded-xl border border-chrome bg-white p-2"
                onChange={event => {
                  const value = event.target.value
                  setKnownWidth(value)
                  setScaleMethod(value === '' ? 'reference' : 'width')
                }} />
              <button className={button} onClick={() => {
                if (scaleOptions.current) scaleOptions.current.open = true
                setScaleMethod('reference')
                setRefPoints([])
                setTool('calibrate')
                setStatus('Tap two known reference points in this photo.')
              }}>Use photo reference</button>
            </div>
          </div>
        )}

        {geometry && (
          <div className="mt-2 text-sm">
            <button className={button} onClick={() => {
              if (tool === 'bed') {
                setTool('auto')
                setStatus(bedPoints ? 'Nail-bed length updated.' : 'Nail detected — refine if needed')
                return
              }
              setTool('bed')
              setShow(true)
              setBedTarget(0)
              setStatus('Tap the cuticle, then the end of the nail bed.')
            }}>{tool === 'bed' ? 'Done adjusting' : 'Adjust length endpoints'}</button>
            {bedPoints && <button className="ml-2 underline" onClick={() => {
              setBedPoints(undefined)
              setBedTarget(0)
              setStatus(tool === 'bed' ? 'Tap the cuticle, then the end of the nail bed.' : 'Automatic length restored.')
            }}>Reset length</button>}
            {tool === 'bed' && (
              <div className="mt-2 flex flex-wrap gap-1">
                {([0, 1] as const).map(index => (
                  <button key={index} className={button} aria-pressed={bedTarget === index}
                    onClick={() => {
                      setBedTarget(index)
                      setStatus(index === 0 ? 'Tap the cuticle.' : 'Tap the end of the nail bed.')
                    }}>
                    {index === 0 ? 'Cuticle' : 'End of nail bed'}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {geometry && (
          <details className="mt-2 text-sm">
            <summary className="cursor-pointer font-semibold">Width distribution</summary>
            <p className="mt-1 text-xs text-navy-500">The narrowest width is sampled between 15% and 85% of the outline length to exclude the rounded ends.</p>

            <svg viewBox="0 0 300 85" className="mt-2 w-full">

              <path
                d="M10 5 V75 H290"
                stroke="#c9d6e3"
                fill="none"
              />

              <polyline
                points={geometry.widths.map(
                  p => `${10 + p.position * 280},${
                    75 - p.widthPixels /
                    Math.max(1, geometry.maxWidthPixels) * 65
                  }`
                ).join(' ')}
                fill="none"
                stroke="#3a9ad9"
                strokeWidth="2"
              />

            </svg>

            <div className="flex justify-between text-xs">
              <span>Cuticle</span>
              <span>Tip</span>
            </div>

          </details>
        )}

        {geometry && view === 'top' && (needsScale || scaleMethod === 'width') && (
          <label className="my-3 block rounded-xl bg-baby-50 p-3 text-sm">
            Measured maximum nail width (mm)
            <input
              type="number" inputMode="decimal" min="0.1" step="any"
              placeholder="Enter width in mm" value={knownWidth}
              onChange={event => {
                const value = event.target.value
                setKnownWidth(value)
                if (Number(value) > 0) setScaleMethod('width')
              }}
              className="mt-1 block w-full rounded-xl border border-chrome bg-white p-2"
            />
          </label>
        )}

        {needsScale && markerSupported && (
          <p className="my-2 text-xs text-navy-500">
            {'Print a marker and retake: '}
            {markerDownloads.map(({ label, files }, index) => (
              <span key={label}>
                {index > 0 && ' · '}
                {label} (
                {files.map(([file, format], i) => (
                  <span key={file}>
                    {i > 0 && ', '}
                    <a className="font-semibold underline" href={import.meta.env.BASE_URL + file}
                      target="_blank" rel="noreferrer">{format.split(' ')[0]}</a>
                  </span>
                ))}
                )
              </span>
            ))}
          </p>
        )}

        <ConfirmDialog
          open={calibrationNeeded}
          tone="default"
          title="Calibration needed"
          hideCancel
          closeOnBackdrop={false}
          secondaryLabel="Enter scale manually"
          confirmLabel="Retake photo"
          onCancel={() => setCalibrationDismissed(true)}
          onSecondary={() => {
            setCalibrationDismissed(true)
            if (scaleOptions.current) {
              scaleOptions.current.open = true
              scaleOptions.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
            }
          }}
          onConfirm={() => {
            setCalibrationDismissed(true)
            onRetake?.()
          }}
        >
          {markerSupported ? (
            <div className="mt-3 text-left text-sm text-navy-600">
              <p>Print a marker at 100%, place it beside your nail and retake.</p>
              <ul className="mt-3 space-y-2">
                {markerDownloads.map(({ label, files }) => (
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

        {needsScale && !virtualBusy && (rejectedEstimate || virtualError) && (
          <button className={button + ' mt-2'} onClick={() => {
            if (scaleOptions.current) scaleOptions.current.open = true
            setScaleMethod('reference')
            setRefPoints([])
            setTool('calibrate')
            setStatus('Tap two known reference points in the photo')
          }}>Set scale from a reference</button>
        )}

        <details ref={scaleOptions} className="mt-2 border-t border-chrome pt-2 text-sm">
          <summary className="cursor-pointer font-semibold">Scale options</summary>
          {view === 'top' && (
            <button className={button + ' mt-2'} disabled={virtualBusy || !mask} onClick={() => {
              setScaleMethod('ai')
              setAppliedCandidate(undefined)
              setVirtualRetry(value => value + 1)
            }}>Retry AI estimate</button>
          )}

        {view === 'top' && (
          <div className="my-2 flex flex-wrap gap-2">
            <button
              className={button +
                (scaleMethod === 'reference' ? ' y2k-gloss' : '')}
              onClick={() => setScaleMethod('reference')}
            >
              Photo reference
            </button>

            <button
              className={button +
                (scaleMethod === 'width' ? ' y2k-gloss' : '')}
              onClick={() => setScaleMethod('width')}
            >
              Known nail width
            </button>
          </div>
        )}

        <p className="my-2 text-xs text-navy-500">
          Select two points on a known-size reference
          beside the nail.
        </p>

        <div className="flex items-center gap-2">

          <input
            type="number"
            min="0.1"
            step="0.1"
            value={reference}
            placeholder="Reference length"
            aria-label="Reference length in millimeters"
            onChange={e => setReference(e.target.value)}
            className="min-w-0 flex-1 rounded-xl border border-chrome bg-white p-2"
          />

          <span className="text-sm">mm</span>

        </div>

        <div className="mt-3 flex flex-wrap gap-2">

          <button
            className={button + ' y2k-gloss'}
            onClick={() => {
              setScaleMethod('reference')
              setRefPoints([])
              setTool('calibrate')
              setStatus('Select two known reference points')
            }}
          >
            Set reference
          </button>

          <button
            className={button}
            onClick={() => setRefPoints([])}
          >
            Reset
          </button>

        </div>

        <p className="mt-3 text-xs text-navy-500">

          {calibrated
            ? `Scale: ${mmPerPixel.toFixed(5)} mm/px`
            : tool === 'calibrate'
              ? `Select point ${refPoints.length === 1 ? '2' : '1'}`
              : 'Not calibrated'}

        </p>

        </details>

      </aside>

      <details className="cured-scan-developer text-xs text-navy-500">
        <summary className="cursor-pointer">Developer tools</summary>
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
                  <button className={button} disabled={candidateBusy || !candidateFile || virtualBusy}
                    onClick={() => void compareCandidate()}>{candidateBusy ? 'Running comparison…' : 'Run comparison'}</button>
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
                    <button className={button + ' mt-1'} disabled={model === 'automatic' ? !activeCandidate : !usable || activeCandidate?.model === model}
                      onClick={() => {
                        setAppliedCandidate(model === 'automatic' ? undefined : model)
                        setScaleMethod('ai')
                      }}>{model === 'automatic' ? 'Restore automatic estimate' : 'Use estimate in measurements'}</button>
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
                  <button className={button + ' mt-1'} onClick={() => editMask(outlineCandidate.result.mask)}>Use candidate selection</button>
                </div>
              )}
            </div>
          </>
        )}
      </details>


    </div>
  )
}
