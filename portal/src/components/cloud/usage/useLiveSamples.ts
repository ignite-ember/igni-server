/** The live view's polls, kept as a rolling buffer of samples for the usage charts. */

import { useState } from 'react'

import type { CloudLiveRead } from '../live/useCloudLive'
import { appendSample, liveSample, type LiveSample } from './liveSeries'

/** The sample one read stands for: stamped with the cloud's report time, or the poll's when it gives none. */
function sampleOf(read: CloudLiveRead, updatedAt: number): LiveSample {
  return liveSample(read.live, read.live.reported_at ?? new Date(updatedAt || Date.now()).toISOString())
}

/** Every poll since the page opened, within `SAMPLE_KEEP_MS`; a repeated report adds nothing. */
export function useLiveSamples(read: CloudLiveRead | undefined, updatedAt: number): LiveSample[] {
  const [buf, setBuf] = useState<{ from: CloudLiveRead | undefined; samples: LiveSample[] }>(() => ({ from: read, samples: read ? [sampleOf(read, updatedAt)] : [] }))
  if (buf.from === read) return buf.samples
  const samples = read ? appendSample(buf.samples, sampleOf(read, updatedAt)) : buf.samples
  setBuf({ from: read, samples })
  return samples
}
