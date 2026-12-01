export type MeterTone = 'ok' | 'attention' | 'broken'

/** Headroom as a tone: amber from 70%, red from 90%. */
export function meterTone(ratio: number): MeterTone {
  if (ratio >= 0.9) return 'broken'
  if (ratio >= 0.7) return 'attention'
  return 'ok'
}
