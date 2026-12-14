import AngleGuide from './AngleGuide'
import AutoDetection from './HybridDetection'

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'

type View = 'top' | 'front' | 'side'

type Photos = Partial<Record<View, string>>

const instructions: Record<View, string> = {
  top: 'Center one nail with the cuticle and tip visible.',
  front: 'Show the curve of your nail',
  side: 'Show the side profile',
}

const maxFrameScale = 1.4

/**
 * Whether the person is scanning with the camera (rather than uploads), so the
 * scanner for the next nail can switch it back on without another tap.
 */
let keepCameraOn = false

const primary =
  'y2k-gloss rounded-full px-7 py-3 font-display text-base font-semibold transition disabled:opacity-50'

const secondary =
  'rounded-full border border-chrome bg-white/60 px-5 py-3 font-display text-sm font-medium text-navy-500 transition hover:bg-white'

import type { MeasuredNail } from './nailShell'

export default function Scanner({ progress, onUseScan, onCancel }: {
  /** Shown under the header on every step, e.g. which finger is being scanned. */
  progress?: ReactNode
  onUseScan: (scan: MeasuredNail) => void
  onCancel: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const uploadRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ distance: number; scale: number; live: boolean } | null>(null)

  const [view, setView] = useState<View>('top')
  const [cameraOn, setCameraOn] = useState(false)
  const [mirrored, setMirrored] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [frameScale, setFrameScale] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState(false)

  const [cameraTop, setCameraTop] = useState(false)
  const [images, setImages] = useState<Photos>({})

  function pinchDistance() {
    const [first, second] = touches.current.values()
    return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0
  }

  function startPinch(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch' || touches.current.size >= 2) return
    event.currentTarget.setPointerCapture(event.pointerId)
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const distance = pinchDistance()
    if (distance > 0) {
      const live = cameraOn && !images[view]
      pinch.current = { distance, scale: live ? zoom : frameScale, live }
    }
  }

  function movePinch(event: PointerEvent<HTMLDivElement>) {
    if (!touches.current.has(event.pointerId)) return
    touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinch.current) {
      const { distance, scale, live } = pinch.current
      const nextScale = Math.max(1, scale * pinchDistance() / distance)
      if (live) setZoom(Math.min(2.5, nextScale))
      else setFrameScale(Math.min(maxFrameScale, nextScale))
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

    streamRef.current?.getTracks().forEach(
      track => track.stop()
    )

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
      const stream =
        await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        })

      if (request !== requestRef.current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }

      streamRef.current = stream

      if (!videoRef.current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }

      videoRef.current.srcObject = stream

      await videoRef.current.play()

      if (request === requestRef.current) {
        setCameraOn(true)
        keepCameraOn = true
      }
    } catch {
      if (request === requestRef.current) {
        stopCamera()
        setError('Camera unavailable. Try uploading a photo.')
      }
    } finally {
      if (request === requestRef.current) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    if (keepCameraOn) startCamera()
    // Only when this nail's scanner first appears.
  }, [])

  useEffect(() => {
    return () => {
      requestRef.current += 1

      streamRef.current?.getTracks().forEach(
        track => track.stop()
      )
    }
  }, [])

  function selectView(angle: View) {
    stopCamera()
    setError('')
    setReview(false)
    setView(angle)
  }

  function saveImage(image: string, angle: View, fromCamera = false) {
    if (angle === 'top') setCameraTop(fromCamera)
    // A new top photo can be a different finger.
    const updated = angle === 'top' ? { top: image } : { ...images, [angle]: image }

    setImages(updated)
    stopCamera()
    setError('')

    if (updated.top) setReview(true)
  }

  function capture() {
    const video = videoRef.current

    if (!video || !video.videoWidth) {
      return
    }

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

    saveImage(
      canvas.toDataURL('image/jpeg', 0.95),
      view,
      true
    )
  }

  function upload(file: File) {
    const angle = view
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

  
  async function rotateCapturedImage(degrees: number) {
    const selectedView = view
    const source = images[selectedView]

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

    ctx.drawImage(
      image,
      -image.naturalWidth / 2,
      -image.naturalHeight / 2
    )

    const rotated = canvas.toDataURL('image/png')

    setImages(old => {
      if (old[selectedView] !== source) return old

      return {
        ...old,
        [selectedView]: rotated,
      }
    })
  }

  function retake(angle: View = view) {
    stopCamera()
    setReview(false)
    setError('')
    setView(angle)

    setImages(previous => {
      const updated = { ...previous }
      delete updated[angle]
      return updated
    })
  }

  return (
    <main className="y2k-backdrop min-h-dvh">

      {/* Header */}

      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-2 sm:px-8">

        <h1 className="font-display text-4xl font-bold tracking-wide sm:text-5xl">
          <span
            className="y2k-chrome-text"
            data-text="Cured"
          >
            Cured
          </span>

          <span
            className="sparkle ml-2 text-xl"
            aria-hidden="true"
          >
            ✦
          </span>
        </h1>
        <button className={secondary} onClick={onCancel}>Cancel scan</button>

      </header>

      {progress}

      {!review && <div
        className="mx-auto w-full max-w-xl px-5 pb-5 md:max-w-[var(--capture-width)]"
        style={{
          '--capture-width': `${56 * frameScale}rem`,
          '--capture-proportional-height': `${75 * frameScale}cqw`,
          '--capture-height': `${43 + (frameScale - 1) * 40}dvh`,
          '--capture-height-wide': `${52 + (frameScale - 1) * 35}dvh`,
        } as CSSProperties}
      >

        {/* Front and side photos need angle help; the top photo is explained by the progress strip. */}
        {view !== 'top' && (
          <>
            <h2 className="text-center font-display text-2xl font-semibold text-navy-700">
              {`Add ${view} photo`}
            </h2>
            <AngleGuide view={view} />
          </>
        )}

{/* Camera */}

            <div className="y2k-glass rounded-3xl p-2.5 [container-type:inline-size]">

              <div
                className="relative grid h-[min(var(--capture-proportional-height),var(--capture-height))] w-full touch-none place-items-center overflow-hidden rounded-2xl border border-baby-200 bg-baby-100/70 md:h-[min(var(--capture-proportional-height),var(--capture-height-wide))]"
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
                    visibility:
                      cameraOn && !images[view]
                        ? 'visible'
                        : 'hidden',
                  }}
                />

                {images[view] ? (
                  <img
                    src={images[view]}
                    alt={`${view} nail photograph`}
                    className="absolute inset-0 h-full w-full object-contain"
                  />
                ) : (
                  <>

                    {/* Framing corners */}

                    <div className="pointer-events-none absolute inset-5">

                      <div className="absolute left-0 top-0 h-6 w-6 rounded-tl-md border-l-2 border-t-2 border-white" />

                      <div className="absolute right-0 top-0 h-6 w-6 rounded-tr-md border-r-2 border-t-2 border-white" />

                      <div className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-md border-b-2 border-l-2 border-white" />

                      <div className="absolute bottom-0 right-0 h-6 w-6 rounded-br-md border-b-2 border-r-2 border-white" />

                    </div>

                    {/* Angle-specific guide */}

                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">

                      {view === 'top' && (
                        <svg
                          viewBox="0 0 100 150"
                          className="h-40 w-28 sm:h-48 sm:w-32"
                          aria-hidden="true"
                        >
                          <path
                            d="M15 115 V45 Q15 10 50 10 Q85 10 85 45 V115 Q50 140 15 115 Z"
                            fill="none"
                            stroke="white"
                            strokeWidth="2"
                            strokeDasharray="6 5"
                          />

                          <path
                            d="M50 0 V145"
                            stroke="white"
                            strokeOpacity=".45"
                            strokeDasharray="4 5"
                          />
                        </svg>
                      )}

                      {view === 'front' && (
                        <svg
                          viewBox="0 0 160 90"
                          className="w-48 sm:w-56"
                          aria-hidden="true"
                        >
                          <path
                            d="M10 65 Q80 -25 150 65"
                            fill="none"
                            stroke="white"
                            strokeWidth="2"
                            strokeDasharray="6 5"
                          />

                          <path
                            d="M10 65 H150"
                            stroke="white"
                            strokeOpacity=".6"
                            strokeDasharray="4 5"
                          />
                        </svg>
                      )}

                      {view === 'side' && (
                        <svg
                          viewBox="0 0 160 90"
                          className="w-48 sm:w-56"
                          aria-hidden="true"
                        >
                          <path
                            d="M10 55 Q80 15 150 55"
                            fill="none"
                            stroke="white"
                            strokeWidth="2"
                            strokeDasharray="6 5"
                          />

                          <path
                            d="M10 55 H150"
                            stroke="white"
                            strokeOpacity=".6"
                            strokeDasharray="4 5"
                          />
                        </svg>
                      )}

                    </div>

                  </>
                )}

                {cameraOn && !images[view] && zoom > 1.01 && (
                  <button type="button" aria-label="Reset camera zoom"
                    className={`${secondary} absolute bottom-2 left-2 z-10`}
                    onClick={() => setZoom(1)}>
                    {zoom.toFixed(1)}× · Reset
                  </button>
                )}

                {cameraOn && !images[view] && (
                  <button
                    type="button"
                    aria-pressed={mirrored}
                    className={`${secondary} absolute bottom-2 right-2 z-10`}
                    onClick={() => setMirrored(value => !value)}
                  >
                    Mirror
                  </button>
                )}

                {loading && (
                  <div className="absolute inset-0 grid place-items-center bg-ice/70">
                    <span className="sparkle text-5xl">
                      ✦
                    </span>
                  </div>
                )}

              </div>

            </div>

            {/* Single instruction */}

            <p className="mt-4 text-center font-pixel text-xl text-navy-500">
              {images[view]
                ? 'Photo captured ✓'
                : cameraOn ? 'Pinch to zoom. Keep the reference in frame.' : instructions[view]}
            </p>

            {/* Controls */}

            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              {!cameraOn && (
                <button
                  type="button"
                  className={secondary}
                  onClick={() => setFrameScale(frameScale > 1.01 ? 1 : maxFrameScale)}
                >
                  {frameScale > 1.01 ? 'Reset frame size' : 'Enlarge frame'}
                </button>
              )}

              {images[view] ? (
                
<>
<button
  type="button"
  onClick={() => rotateCapturedImage(-90)}
  aria-label="Rotate left"
  title="Rotate left"
  className="rounded-full border border-chrome bg-white/70 p-3 text-2xl text-navy-500"
>
  ↶
</button>
<button
                  className={secondary}
                  onClick={() => retake()}
                  disabled={loading}
                >
                  Retake
                </button>
<button
  type="button"
  onClick={() => rotateCapturedImage(90)}
  aria-label="Rotate right"
  title="Rotate right"
  className="rounded-full border border-chrome bg-white/70 p-3 text-2xl text-navy-500"
>
  ↷
</button>
</>

              ) : cameraOn ? (
                <>
                  <button
                    className={primary}
                    onClick={capture}
                  >
                    <span className="y2k-chrome-label">
                      Capture
                    </span>
                  </button>

                  <button
                    className={secondary}
                    onClick={() => {
                      keepCameraOn = false
                      stopCamera()
                    }}
                  >
                    Stop
                  </button>
                </>
              ) : (
                <button
                  className={primary}
                  onClick={startCamera}
                  disabled={loading}
                >
                  <span className="y2k-chrome-label">
                    {loading ? 'Loading…' : 'Start camera'}
                  </span>
                </button>
              )}

              {/* Image upload icon */}

              <button
                className="grid h-12 w-12 place-items-center rounded-full border border-chrome bg-white/70 text-navy-500 transition hover:bg-white"
                title="Upload photo"
                aria-label="Upload photo"
                disabled={loading}
                onClick={() => uploadRef.current?.click()}
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect
                    x="3"
                    y="3"
                    width="18"
                    height="18"
                    rx="4"
                  />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="m3 17 5-5 4 4 4-6 5 6" />
                </svg>
              </button>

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

            {error && (
              <p
                role="alert"
                className="mt-3 text-center text-sm text-rose-600"
              >
                {error}
              </p>
            )}

            {images.top && (
              <div className="mt-3 text-center">
                <button className={secondary} disabled={loading} onClick={() => {
                  stopCamera()
                  setReview(true)
                }}>Back to scan</button>
              </div>
            )}
      </div>}

      {images.top && (
        <div hidden={!review} className="pb-3">
          <AutoDetection images={images} cameraTop={cameraTop} requestedView={view} visible={review} onCapture={selectView} onRetake={retake} onUseScan={onUseScan} />
        </div>
      )}
    </main>
  )
}
