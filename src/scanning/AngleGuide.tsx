type View = 'top' | 'front' | 'side'

export default function AngleGuide({
  view,
}: {
  view: View
}) {
  const instructions = {
    top: 'Face your nail directly toward the camera.',
    front: 'Point your fingertip toward the camera.',
    side: 'Turn your finger sideways by 90°.',
  }

  return (
    <div className="mx-auto mb-4 flex max-w-sm items-center justify-center gap-4 rounded-2xl border border-chrome bg-white/50 px-4 py-3">

      <svg
        viewBox="0 0 100 85"
        className="h-20 w-24 shrink-0"
        aria-hidden="true"
      >
        {view === 'top' && (
          <>
            <rect
              x="30" y="5"
              width="40" height="80"
              rx="19" fill="#89cff0"
            />
            <path
              d="M37 49 V24 Q37 12 50 12 Q63 12 63 24 V49 Q50 59 37 49Z"
              fill="#fbe1da"
              stroke="#3d5a8a"
              strokeWidth="1.3"
            />
            <path
              d="M22 22 V7 H36 M78 22 V7 H64"
              fill="none"
              stroke="#3d5a8a"
              strokeWidth="1.5"
            />
          </>
        )}

        {view === 'front' && (
          <>
            <ellipse
              cx="50" cy="52"
              rx="39" ry="25"
              fill="#89cff0"
            />
            <path
              d="M15 40 Q50 3 85 40"
              fill="none"
              stroke="#3d5a8a"
              strokeWidth="8"
            />
            <path
              d="M15 39 Q50 2 85 39"
              fill="none"
              stroke="#fbe1da"
              strokeWidth="5"
            />
            <path
              d="M15 41 H85"
              stroke="#3d5a8a"
              strokeDasharray="3 3"
            />
          </>
        )}

        {view === 'side' && (
          <>
            <path
              d="M4 43 Q32 43 65 39 Q96 39 96 57 Q96 76 68 76 H4Z"
              fill="#89cff0"
            />
            <path
              d="M37 41 Q66 22 95 47"
              fill="none"
              stroke="#3d5a8a"
              strokeWidth="7"
            />
            <path
              d="M37 40 Q66 21 95 46"
              fill="none"
              stroke="#fbe1da"
              strokeWidth="4"
            />
          </>
        )}
      </svg>

      <p className="max-w-48 text-sm font-semibold leading-snug text-navy-500">
        {instructions[view]}
      </p>

    </div>
  )
}
