/** The rank pip on the corner of a person's tile, and the chip that echoes it. */

import { Icon } from '../../ui/Icon'
import { RANKS, type Rank } from './ranks'

export function RankPip({ rank }: { rank: Rank }) {
  const style = RANKS[rank]
  return (
    <span className="rank-pip" style={{ '--rank-hue': style.hue } as React.CSSProperties} role="img" aria-label={style.label} title={style.label} data-rank={rank}>
      <Icon name={style.icon} size={10} />
    </span>
  )
}

export function RankChip({ rank }: { rank: Rank }) {
  const style = RANKS[rank]
  if (!style.chip) return null
  return (
    <span className="hero-chip rank-chip" style={{ '--rank-hue': style.hue } as React.CSSProperties}>
      {style.chip}
    </span>
  )
}
