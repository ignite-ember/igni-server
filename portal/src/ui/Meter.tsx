/** A labelled bar with its value beside it, so a screen reader hears the number too. */

import type { CSSProperties } from 'react'

import './status.css'

import { meterTone, type MeterTone } from './meterTone'

export function Meter({
  label,
  readout,
  ratio,
  tone = meterTone(ratio),
  caption,
  spokenLabel = label,
}: {
  label: string
  readout: string
  ratio: number
  tone?: MeterTone
  caption?: string
  /** What a screen reader hears before the readout, when the label alone leans on what is around it. */
  spokenLabel?: string
}) {
  const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100)
  return (
    <div className="meter">
      <div className="meter-head">
        <span className="meter-label">{label}</span>
        <span className="meter-readout">{readout}</span>
      </div>
      <span className="meter-track">
        <span
          className={`meter-fill meter-fill--${tone}`}
          role="progressbar"
          aria-label={`${spokenLabel}: ${readout}`}
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          style={{ '--meter-width': `${pct}%` } as CSSProperties}
        />
      </span>
      {caption && <span className="meter-caption">{caption}</span>}
    </div>
  )
}
