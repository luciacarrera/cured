import { FINGERS, lockedFingers } from '../data/fingers'
import { HAND_ART, NAIL_SPOTS } from '../data/handArt'
import { useId } from 'react'
import { nailTint } from '../data/resinColors'
import { scannedNail, type NailBase } from '../three/loadNail'
import type { NailSet } from '../types'
import { previewPoint } from './HandsIllustration'
import { LockedNail } from './LockedNail'
import { ResinStripes, resinFill } from './ResinStripes'

/**
 * The painted hands cropped to the fingertips, with a set's charms drawn on
 * the nails. Charm dots are drawn larger than on the home screen so they still
 * read at card size.
 */
export function SetThumbnail({ set, nail }: { set: NailSet; nail: NailBase | null }) {
  const stripes = `${useId()}-stripes`
  const tint = nailTint(set.color, `url(#${stripes})`)
  const locked = lockedFingers(set)
  return (
    <svg
      viewBox={`-20 -20 ${HAND_ART.width + 40} ${((HAND_ART.width + 40) * 9) / 16}`}
      preserveAspectRatio="xMidYMin slice"
      className="h-full w-full"
      aria-hidden
      focusable={false}
    >
      <defs>
        <ResinStripes id={stripes} period={6} />
      </defs>
      <image href={HAND_ART.url} width={HAND_ART.width} height={HAND_ART.height} />
      {FINGERS.map(({ id }) => {
        const s = NAIL_SPOTS[id]
        const charms = set.designs[id] ?? []
        // A nail with its own shape (scanned, or given a tip) places charms on that shape.
        const scan = set.scans?.[id]
        const fingerNail = scan ? scannedNail(scan) : nail
        return (
          <g key={id} transform={`translate(${s.cx} ${s.cy}) rotate(${s.angle})`}>
            {tint && <ellipse rx={s.rx} ry={s.ry} {...tint} />}
            {locked.includes(id) && <LockedNail rx={s.rx} ry={s.ry} strokeWidth={3} />}
            {charms.length > 0 && (
              <ellipse
                rx={s.rx + 3}
                ry={s.ry + 3}
                fill="white"
                fillOpacity={tint ? 0 : 0.35}
                stroke="white"
                strokeWidth={3}
              />
            )}
            {fingerNail &&
              charms.map((c) => {
                const p = previewPoint(c, s, fingerNail)
                return (
                  <circle
                    key={c.id}
                    cx={p.x}
                    cy={p.y}
                    r={8 * c.scale}
                    fill={resinFill(c.color, stripes)}
                    stroke="#8a5a4a"
                    strokeOpacity={0.5}
                    strokeWidth={1.2}
                  />
                )
              })}
          </g>
        )
      })}
    </svg>
  )
}
