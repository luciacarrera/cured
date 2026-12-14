type View = 'top' | 'front' | 'side'

const hints: Record<View, string> = {
  top: 'Cuticle to tip in frame',
  front: 'Fingertip to camera',
  side: 'Finger sideways',
}

/** How to hold the finger for this photo: a small drawing and a few words, in the camera view's corner. */
export default function AngleGuide({ view }: { view: View }) {
  return (
    <div className="y2k-glass pointer-events-none absolute left-4 top-4 z-10 flex items-center gap-2.5 rounded-2xl py-1.5 pl-2 pr-4">
      <svg viewBox="0 0 100 85" className="h-11 w-13 shrink-0" aria-hidden="true">
        {view === 'top' && (
          <>
            <rect x="30" y="5" width="40" height="80" rx="19" fill="#89cff0" />
            <path d="M37 49 V24 Q37 12 50 12 Q63 12 63 24 V49 Q50 59 37 49Z" fill="#fbe1da" stroke="#3d5a8a" strokeWidth="1.3" />
            <path d="M22 22 V7 H36 M78 22 V7 H64" fill="none" stroke="#3d5a8a" strokeWidth="1.5" />
          </>
        )}
        {view === 'front' && (
          <>
            <ellipse cx="50" cy="52" rx="39" ry="25" fill="#89cff0" />
            <path d="M15 40 Q50 3 85 40" fill="none" stroke="#3d5a8a" strokeWidth="8" />
            <path d="M15 39 Q50 2 85 39" fill="none" stroke="#fbe1da" strokeWidth="5" />
            <path d="M15 41 H85" stroke="#3d5a8a" strokeDasharray="3 3" />
          </>
        )}
        {view === 'side' && (
          <>
            <path d="M4 43 Q32 43 65 39 Q96 39 96 57 Q96 76 68 76 H4Z" fill="#89cff0" />
            <path d="M37 41 Q66 22 95 47" fill="none" stroke="#3d5a8a" strokeWidth="7" />
            <path d="M37 40 Q66 21 95 46" fill="none" stroke="#fbe1da" strokeWidth="4" />
          </>
        )}
      </svg>
      <p className="text-[15px] font-bold leading-tight text-navy-500">{hints[view]}</p>
    </div>
  )
}
