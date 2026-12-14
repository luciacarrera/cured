interface Props {
  rx: number
  ry: number
  /** Line weight, scaled to how big the hands are drawn. */
  strokeWidth?: number
}

/**
 * Greyed-out, struck-through nail drawn over a painted nail that isn't part of
 * a one-nail set. Centred on the nail; place it inside the nail's transform.
 */
export function LockedNail({ rx, ry, strokeWidth = 2 }: Props) {
  return (
    <g pointerEvents="none">
      <ellipse rx={rx} ry={ry} className="fill-steel" fillOpacity={0.45} />
      <line
        x1={-rx * 0.65}
        y1={ry * 0.7}
        x2={rx * 0.65}
        y2={-ry * 0.7}
        stroke="white"
        strokeOpacity={0.9}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
    </g>
  )
}
