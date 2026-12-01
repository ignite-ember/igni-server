/**
 * The igni mark: the cat on its orange tile, without eyes (the faced cat
 * is only the desktop app's OS icon). Served as /favicon.svg, the same
 * file the browser tab uses, and never inlined.
 */
export function IgniLogo({ size = 48, label = 'igni' }: { size?: number; label?: string }) {
  return <img src="/favicon.svg" width={size} height={size} alt={label} style={{ display: 'block', flexShrink: 0 }} />
}
