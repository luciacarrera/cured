import { lazy, Suspense, useEffect, useRef, useState, type PointerEvent } from 'react'
import AngleGuide from './AngleGuide'
import ScanView, { type ScanResults, type View } from './ScanView'
import { ControlBar, Icon, IconButton, Shutter, StatusChip, type ScanUnit } from './scanUi'
import type { MeasuredNail } from './nailShell'
import { HandsMiniIcon } from '../components/HandsMiniIcon'
import { ScanProgress } from '../components/ScanProgress'
import { fingerInfo, type FingerInfo } from '../data/fingers'
import type { FingerId } from '../types'
import { ArrowRight, Check, Eye, Plus, Ruler, SkipForward, type LucideIcon, ZoomOut } from 'lucide-react'

const NailShellPreview = lazy(() => import('./NailShellPreview'))

type Step = View | 'review'

type Photos = Partial<Record<View, string>>

const views: View[] = ['top', 'front', 'side']

const stepLabels: Record<Step, string> = { top: 'Top', front: 'Front', side: 'Side', review: 'Review' }

/**
 * Whether the person is scanning with the camera (rather than uploads), so the
 * scanner for the next nail can switch it back on without another tap.
 */
let keepCameraOn = false

/**
 * Phones and iPads use the back camera, which shows the scene the right way
 * round, so the preview starts unmirrored there. A computer's webcam faces the
 * person, so it starts mirrored like a mirror would.
 */
const MIRROR_BY_DEFAULT = !window.matchMedia('(pointer: coarse)').matches

const primary =
  'y2k-gloss flex min-h-14 items-center justify-center gap-2 rounded-full px-6 font-display text-lg font-semibold transition disabled:opacity-50'

const secondary =
  'flex min-h-12 items-center justify-center gap-2 rounded-full border border-chrome bg-white/70 px-5 font-display text-base font-medium text-navy-500 transition hover:bg-white'

export default function Scanner({ finger, fingers, scanned, onRedo, onUseScan, onCancel }: {
  finger: FingerId
  /** The set's nails, in scan order: all ten, or just one. */
  fingers: FingerInfo[]
  /** Nails already scanned in this set, in scan order. */
  scanned: number
  onRedo: () => void
  onUseScan: (scan: MeasuredNail) => void
  onCancel: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const uploadRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ distance: number; scale: number } | null>(null)

  const [step, setStep] = useState<Step>('top')
  const [cameraOn, setCameraOn] = useState(false)
  const [mirrored, setMirrored] = useState(MIRROR_BY_DEFAULT)
  const [zoom, setZoom] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [unit, setUnit] = useState<ScanUnit>('mm')

  const [cameraTop, setCameraTop] = useState(false)
  const [images, setImages] = useState<Photos>({})
  const [results, setResults] = useState<ScanResults>({})
  // Set by the Review step once the 3D nail builds; a scan that can't build isn't saved.
  const [built, setBuilt] = useState(false)

  const photoView = step !== 'review' && images[step] ? step : null
  const live = step !== 'review' && !images[step]

  // Results are kept per photo; one from a photo that has since been replaced doesn't count.
  const current = (view: View) => results[view]?.source === images[view] ? results[view] : undefined
  const outline = current('top')?.outline ?? null
  const front = current('front')?.profile ?? null
  const side = current('side')?.profile ?? null
  const outlineDetected = Boolean(current('top')?.outlineDetected)
  const ready = Boolean(outline && (front || side))
  const last = scanned === fingers.length - 1

  function pinchDistance() {
    const [first, second] = touches.current.values()
    return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0
  }

  function startPinch(event: PointerEvent<HTMLDivElement>) {
    if (!live || event.pointerType !== 'touch' || touches.current.size >= 2) return
    // Capturing a tap that starts on a button would swallow its click.
    if ((event.target as Element).closest('button, input')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const distance = pinchDistance()
    if (distance > 0) pinch.current = { distance, scale: zoom }
  }

  function movePinch(event: PointerEvent<HTMLDivElement>) {
    if (!touches.current.has(event.pointerId)) return
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinch.current) {
      const { distance, scale } = pinch.current
      setZoom(Math.min(2.5, Math.max(1, scale * pinchDistance() / distance)))
    }
  }

  function endPinch(event: PointerEvent<HTMLDivElement>) {
    if (touches.current.delete(event.pointerId)) pinch.current = null
  }

  function stopCamera() {
    requestRef.current += 1
    touches.current.clear()
    pinch.current = null
    setZoom(1)

    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null

    if (videoRef.current) {
      videoRef.current.srcObject = null
    }

    setCameraOn(false)
    setLoading(false)
  }

  async function startCamera() {
    stopCamera()
    setError('')
    setLoading(true)

    const request = requestRef.current

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })

      if (request !== requestRef.current || !videoRef.current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }

      streamRef.current = stream
      videoRef.current.srcObject = stream

      await videoRef.current.play()

      if (request === requestRef.current) {
        setCameraOn(true)
        keepCameraOn = true
      }
    } catch {
      if (request === requestRef.current) {
        stopCamera()
        setError('No camera. Upload a photo instead.')
      }
    } finally {
      if (request === requestRef.current) {
        setLoading(false)
      }
    }
  }

  // The camera runs only while a step is waiting for its photo.
  useEffect(() => {
    if (live && keepCameraOn) void startCamera()
    else if (!live) stopCamera()
    // Only when the step or its photo changes.
  }, [step, live])

  useEffect(() => {
    return () => {
      requestRef.current += 1
      streamRef.current?.getTracks().forEach(track => track.stop())
    }
  }, [])

  function goTo(next: Step) {
    setError('')
    setBuilt(false)
    setStep(next)
  }

  function saveImage(image: string, angle: View, fromCamera = false) {
    if (angle === 'top') setCameraTop(fromCamera)
    // A new top photo can be a different finger.
    setImages(previous => angle === 'top' ? { top: image } : { ...previous, [angle]: image })
    setError('')
  }

  function capture() {
    const video = videoRef.current

    if (!video || !video.videoWidth || step === 'review') return

    const canvas = document.createElement('canvas')

    // Match object-cover so the saved frame contains exactly what the guide shows.
    const aspect = video.clientWidth / video.clientHeight || video.videoWidth / video.videoHeight
    const cropWidth = Math.min(video.videoWidth, video.videoHeight * aspect) / zoom
    const cropHeight = Math.min(video.videoHeight, video.videoWidth / aspect) / zoom
    canvas.width = Math.round(cropWidth)
    canvas.height = Math.round(cropHeight)

    const context = canvas.getContext('2d')

    if (!context) return

    if (mirrored) {
      context.translate(canvas.width, 0)
      context.scale(-1, 1)
    }
    context.drawImage(video,
      (video.videoWidth - cropWidth) / 2, (video.videoHeight - cropHeight) / 2,
      cropWidth, cropHeight, 0, 0, canvas.width, canvas.height)

    saveImage(canvas.toDataURL('image/jpeg', 0.95), step, true)
  }

  function upload(file: File) {
    if (step === 'review') return
    const angle = step
    const reader = new FileReader()

    setError('')

    reader.onload = () => {
      const image = new Image()

      image.onload = () => {
        saveImage(reader.result as string, angle)
        setLoading(false)
      }

      image.onerror = () => {
        setError('Unsupported image. Try JPG or PNG.')
        setLoading(false)
      }

      image.src = reader.result as string
    }

    reader.onerror = () => {
      setError('Could not open this photo.')
      setLoading(false)
    }

    stopCamera()
    keepCameraOn = false
    setLoading(true)

    reader.readAsDataURL(file)
  }

  async function rotate(angle: View, degrees: number) {
    const source = images[angle]

    if (!source) return

    const image = new Image()
    image.src = source
    await image.decode()

    const canvas = document.createElement('canvas')

    canvas.width = image.naturalHeight
    canvas.height = image.naturalWidth

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate(degrees * Math.PI / 180)
    ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2)

    const rotated = canvas.toDataURL('image/png')

    setImages(old => old[angle] !== source ? old : { ...old, [angle]: rotated })
  }

  function retake(angle: View) {
    setError('')
    setStep(angle)
    setImages(previous => {
      const updated = { ...previous }
      delete updated[angle]
      return updated
    })
  }

  function saveNail() {
    if (!outline) return
    const length = outline.measurement.lengthPixels * outline.mmPerPixel
    const width = outline.measurement.maxWidthPixels * outline.mmPerPixel
    onUseScan({
      length,
      width,
      frontRise: front ? front.riseMM * width / front.chordMM : 0,
      sideRise: side?.riseMM ?? 0,
    })
  }

  const done: Record<Step, boolean> = { top: Boolean(outline), front: Boolean(front), side: Boolean(side), review: false }

  let primaryAction: { label: string; icon: LucideIcon; onClick: () => void; disabled?: boolean } | null = null
  let secondaryAction: { label: string; icon: LucideIcon; onClick: () => void } | null = null
  if (step === 'top' && photoView) primaryAction = { label: 'Next', icon: ArrowRight, onClick: () => goTo('front'), disabled: !outlineDetected }
  if (step === 'front' && photoView) {
    primaryAction = { label: 'Review', icon: Eye, onClick: () => goTo('review'), disabled: !ready }
    secondaryAction = { label: 'Add side', icon: Plus, onClick: () => goTo('side') }
  }
  if (step === 'side' && photoView) primaryAction = { label: 'Review', icon: Eye, onClick: () => goTo('review'), disabled: !ready }
  if (step === 'side' && live && ready) secondaryAction = { label: 'Skip side', icon: SkipForward, onClick: () => goTo('review') }
  if (step === 'review') primaryAction = { label: last ? 'Finish' : 'Next nail', icon: last ? Check : ArrowRight, onClick: saveNail, disabled: !ready || !built }

  const cameraStatus = error
    || (loading ? 'Starting camera…' : cameraOn ? 'Pinch to zoom' : 'Tap the shutter to start')

  const label = fingerInfo(finger).label

  return (
    <main className="flex h-full flex-col">

      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 sm:flex-nowrap sm:px-6">
        <h1 className="flex shrink-0 items-center font-display text-4xl font-bold tracking-wide">
          <span className="y2k-chrome-text" data-text="Cured">Cured</span>
          <span className="sparkle ml-1.5 text-lg" aria-hidden="true">✦</span>
        </h1>
        <HandsMiniIcon active={finger} done={fingers.slice(0, scanned).map(f => f.id)} decorative
          className="h-9 w-auto shrink-0" />
        <h2 className="min-w-0 truncate font-display text-3xl font-bold tracking-wide">
          <span className="y2k-chrome-text" data-text={label}>{label}</span>
        </h2>
        <div className="flex-1" />
        <IconButton label="Quit scanning" onClick={onCancel} className="sm:order-last"><Icon name="close" /></IconButton>
        <ScanProgress fingers={fingers} scanned={scanned} onRedo={onRedo} className="w-full sm:w-64" />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 sm:px-6 landscape:flex-row">

        {/* Camera, photo or 3D review */}
        <div className="y2k-glass min-h-0 flex-1 rounded-[30px] p-2.5">
          <div
            className="relative h-full touch-none overflow-hidden rounded-[22px] bg-baby-100/60"
            onPointerDown={startPinch}
            onPointerMove={movePinch}
            onPointerUp={endPinch}
            onPointerCancel={endPinch}
            onLostPointerCapture={endPinch}
          >
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="absolute inset-0 h-full w-full object-cover"
              style={{
                transform: `scale(${mirrored ? -zoom : zoom}, ${zoom})`,
                visibility: live && cameraOn ? 'visible' : 'hidden',
              }}
            />

            {live && (
              <>
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <CaptureGuide view={step} />
                </div>
                <AngleGuide view={step} />
                <StatusChip tone={error ? 'error' : 'default'}>{cameraStatus}</StatusChip>
                {cameraOn && zoom > 1.01 && (
                  <button type="button" onClick={() => setZoom(1)}
                    className="y2k-glass absolute right-4 top-4 z-10 flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold text-navy-500">
                    <ZoomOut aria-hidden className="size-4 shrink-0" />
                    {zoom.toFixed(1)}× · reset
                  </button>
                )}
                <ControlBar>
                  <IconButton label="Upload photo" disabled={loading} onClick={() => uploadRef.current?.click()}>
                    <Icon name="upload" />
                  </IconButton>
                  <Shutter label={cameraOn ? 'Take photo' : 'Start camera'} disabled={loading}
                    onClick={cameraOn ? capture : () => void startCamera()} />
                  <IconButton label="Mirror" pressed={mirrored} disabled={!cameraOn}
                    onClick={() => setMirrored(value => !value)}>
                    <Icon name="mirror" />
                  </IconButton>
                </ControlBar>
              </>
            )}

            {views.map(view => images[view] && (
              <div key={view} hidden={photoView !== view} className="absolute inset-0">
                <ScanView key={images[view]} source={images[view]} view={view}
                  guidedCapture={view === 'top' && cameraTop}
                  unit={unit} setUnit={setUnit} setResults={setResults}
                  active={photoView === view}
                  onRetake={() => retake(view)}
                  onRotate={degrees => void rotate(view, degrees)}
                  estimatedChordMM={outline && view !== 'top'
                    ? (view === 'front' ? outline.measurement.maxWidthPixels : outline.measurement.lengthPixels) * outline.mmPerPixel
                    : undefined} />
              </div>
            ))}

            {step === 'review' && outline && (
              <Suspense fallback={<StatusChip>Loading 3D…</StatusChip>}>
                <NailShellPreview outline={outline} front={front} side={side} unit={unit} setUnit={setUnit} onBuilt={setBuilt}
                  estimated={Boolean(current('front')?.profileEstimated || current('side')?.profileEstimated)} />
              </Suspense>
            )}

            <input
              ref={uploadRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={event => {
                const file = event.target.files?.[0]
                if (file) upload(file)
                event.target.value = ''
              }}
            />
          </div>
        </div>

        {/* Steps and what comes next */}
        <div className="flex shrink-0 gap-3 landscape:w-60 landscape:flex-col portrait:items-end">
          <nav aria-label="Photos for this nail"
            className="y2k-glass flex gap-1 rounded-3xl p-2 landscape:flex-col portrait:flex-1">
            {(['top', 'front', 'side', 'review'] as Step[]).map((item, index) => {
              const isCurrent = item === step
              // A new top photo clears the others, so they wait for it.
              const locked = item === 'review' ? !ready : item !== 'top' && !images.top
              return (
                <button key={item} type="button" disabled={locked} aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => goTo(item)}
                  className={`flex min-h-12 items-center gap-3 rounded-2xl px-3 text-left transition disabled:opacity-45 portrait:flex-1 ${
                    isCurrent ? 'y2k-gloss' : 'hover:bg-white/60'
                  }`}>
                  <span className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold ${
                    done[item] ? 'bg-baby-500 text-white' : isCurrent ? 'bg-white text-navy-600' : 'bg-navy-400/12 text-navy-500'
                  }`}>
                    {done[item] ? <Icon name="check" className="size-4" /> : index + 1}
                  </span>
                  <span className="flex-1 font-display text-lg font-semibold text-navy-700">{stepLabels[item]}</span>
                  {item === 'side' && <span className="font-pixel text-base text-navy-400">optional</span>}
                </button>
              )
            })}
          </nav>
          <div className="landscape:flex-1" />
          <div className="flex flex-col gap-2.5 portrait:flex-row portrait:items-center">
            {/* Review waits for the top photo's size, which is set on that step. */}
            {(step === 'front' || step === 'side') && images.top && !outline && (
              <button type="button" onClick={() => goTo('top')}
                className="flex items-center gap-1.5 text-sm font-semibold text-rose-700 underline underline-offset-2">
                <Ruler aria-hidden className="size-4 shrink-0" />
                Top photo needs a size
              </button>
            )}
            {secondaryAction && (
              <button type="button" className={secondary} onClick={secondaryAction.onClick}>
                <secondaryAction.icon aria-hidden className="size-4 shrink-0" />
                {secondaryAction.label}
              </button>
            )}
            {primaryAction && (
              <button type="button" className={primary} disabled={primaryAction.disabled} onClick={primaryAction.onClick}>
                <primaryAction.icon aria-hidden className="size-5 shrink-0 text-steel" />
                <span className="y2k-chrome-label">{primaryAction.label}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}

/** Dashed outline of where the nail should sit for each photo. */
function CaptureGuide({ view }: { view: View }) {
  const dashed = { fill: 'none', stroke: 'white', strokeWidth: 2, strokeDasharray: '6 5' }
  const faint = { stroke: 'white', strokeOpacity: 0.55, strokeDasharray: '4 5' }
  if (view === 'top') {
    return (
      <svg viewBox="0 0 100 150" className="h-52 w-36 sm:h-64 sm:w-44" aria-hidden="true">
        <path d="M15 115 V45 Q15 10 50 10 Q85 10 85 45 V115 Q50 140 15 115 Z" {...dashed} />
        <path d="M50 0 V145" {...faint} />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 160 90" className="w-56 sm:w-72" aria-hidden="true">
      <path d={view === 'front' ? 'M10 65 Q80 -25 150 65' : 'M10 55 Q80 15 150 55'} {...dashed} />
      <path d={view === 'front' ? 'M10 65 H150' : 'M10 55 H150'} {...faint} />
    </svg>
  )
}
