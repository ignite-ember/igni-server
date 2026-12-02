/** Inline SVG icons on a 16px grid, 1.6 stroke, in `currentColor` — the igni app's icon style. */

import type { ReactNode } from 'react'

const PATHS = {
  home: (
    <>
      <path d="M2.5 7.2 8 2.6l5.5 4.6" />
      <path d="M3.8 6.3v6.9h3V9.6h2.4v3.6h3V6.3" />
    </>
  ),
  person: (
    <>
      <circle cx="8" cy="5.4" r="2.6" />
      <path d="M2.8 13.6c.6-2.6 2.7-4 5.2-4s4.6 1.4 5.2 4" />
    </>
  ),
  people: (
    <>
      <circle cx="6" cy="5.6" r="2.2" />
      <path d="M1.8 13.4c.5-2.3 2.2-3.6 4.2-3.6s3.7 1.3 4.2 3.6" />
      <path d="M10.6 3.6a2.2 2.2 0 0 1 0 4.1" />
      <path d="M11.9 9.9c1.2.4 2 1.6 2.3 3.5" />
    </>
  ),
  stack: (
    <>
      <path d="M8 2.2 14 5.2 8 8.2 2 5.2z" />
      <path d="m2 8 6 3 6-3" />
      <path d="m2 10.8 6 3 6-3" />
    </>
  ),
  sparkle: (
    <>
      <path d="M8 1.8c.4 2.9 1.6 4.2 4.6 4.6-3 .4-4.2 1.7-4.6 4.6-.4-2.9-1.6-4.2-4.6-4.6 3-.4 4.2-1.7 4.6-4.6z" />
      <path d="M12.6 10.6c.2 1.2.7 1.8 1.9 2-1.2.2-1.7.8-1.9 2-.2-1.2-.7-1.8-1.9-2 1.2-.2 1.7-.8 1.9-2z" />
    </>
  ),
  grid: (
    <>
      <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1" />
      <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1" />
      <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1" />
      <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1" />
    </>
  ),
  gauge: (
    <>
      <path d="M2.4 11.6a5.8 5.8 0 1 1 11.2 0" />
      <path d="M8 10.2 10.6 6.4" />
      <circle cx="8" cy="10.6" r=".9" />
    </>
  ),
  box: (
    <>
      <path d="M8 1.9 13.6 4.8v6.4L8 14.1 2.4 11.2V4.8z" />
      <path d="M2.6 4.9 8 7.8l5.4-2.9M8 7.8v6.1" />
    </>
  ),
  terminal: (
    <>
      <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.4" />
      <path d="m4.6 6.2 2 1.8-2 1.8M8.4 10.2h3" />
    </>
  ),
  clockSync: (
    <>
      <path d="M13.4 8A5.4 5.4 0 1 1 11.6 4" />
      <path d="M13.6 2.4v2.8h-2.8" />
      <path d="M8 5.2V8l1.8 1.4" />
    </>
  ),
  refresh: (
    <>
      <path d="M13.2 8a5.2 5.2 0 1 1-1.6-3.8" />
      <path d="M13.4 2.4v2.8h-2.8" />
    </>
  ),
  key: (
    <>
      <circle cx="5.4" cy="10.6" r="2.8" />
      <path d="m7.4 8.6 5.8-5.8M11.2 4.8l1.6 1.6M9.6 6.4l1.2 1.2" />
    </>
  ),
  scale: (
    <>
      <path d="M8 2v11.6M4.4 13.6h7.2M3 4.4h10" />
      <path d="m3 4.4-1.8 4.2a2 2 0 0 0 3.6 0zM13 4.4l-1.8 4.2a2 2 0 0 0 3.6 0z" />
    </>
  ),
  building: (
    <>
      <path d="M3 13.8V2.6h6.4v11.2M9.4 6.2H13v7.6M1.8 13.8h12.4" />
      <path d="M5.2 5h2M5.2 7.6h2M5.2 10.2h2M11 8.6v.1M11 11v.1" />
    </>
  ),
  shield: <path d="M8 1.8 13.2 3.8v4c0 3.1-2.2 5.4-5.2 6.4-3-1-5.2-3.3-5.2-6.4v-4z" />,
  crown: (
    <>
      <path d="m2.2 5.2 3 2.6L8 3.4l2.8 4.4 3-2.6-1.2 6.8H3.4z" />
      <path d="M3.4 13.4h9.2" />
    </>
  ),
  puzzle: (
    <path d="M6 2.4h-.1c-.8 0-1.4.6-1.4 1.4v.8H2.4v3.2h.8a1.4 1.4 0 0 1 0 2.8h-.8v3h3.2v-.8a1.4 1.4 0 0 1 2.8 0v.8h3.2v-3.2h.8a1.4 1.4 0 0 0 0-2.8h-.8V4.6H8.4v-.8c0-.8-.6-1.4-1.4-1.4z" />
  ),
  plug: (
    <>
      <path d="M5.6 1.8v3M10.4 1.8v3M3.6 4.8h8.8v2.6a4.4 4.4 0 0 1-8.8 0z" />
      <path d="M8 11.8v2.4" />
    </>
  ),
  meter: (
    <>
      <rect x="2" y="2.4" width="12" height="11.2" rx="1.6" />
      <path d="M5 10.6V8.4M8 10.6V5.4M11 10.6V7" />
    </>
  ),
  docCheck: (
    <>
      <path d="M9.4 1.8H4.2c-.7 0-1.2.5-1.2 1.2v10c0 .7.5 1.2 1.2 1.2h7.6c.7 0 1.2-.5 1.2-1.2V5.4z" />
      <path d="M9.2 1.9v3.7h3.7M5.6 9.6l1.6 1.6 3.2-3.2" />
    </>
  ),
  arrowUp: <path d="M8 13V3M4 7l4-4 4 4" />,
  arrowDown: <path d="M8 3v10M4 9l4 4 4-4" />,
  arrowLeft: <path d="M13 8H3M7 4 3 8l4 4" />,
  slash: (
    <>
      <circle cx="8" cy="8" r="5.6" />
      <path d="m4 12 8-8" />
    </>
  ),
  dot: <circle cx="8" cy="8" r="2.4" fill="currentColor" />,
  play: <path d="M5 3.2v9.6L12.6 8z" />,
  expand: <path d="M2.8 6V2.8H6M10 2.8h3.2V6M13.2 10v3.2H10M6 13.2H2.8V10" />,
  collapse: <path d="M6 2.8V6H2.8M13.2 6H10V2.8M10 13.2V10h3.2M2.8 10H6v3.2" />,
  chevronDown: <path d="m4 6 4 4 4-4" />,
  chevronUp: <path d="m4 10 4-4 4 4" />,
  chevronRight: <path d="m6 4 4 4-4 4" />,
  chevronUpDown: <path d="m5 6 3-3 3 3M5 10l3 3 3-3" />,
  check: <path d="m3.2 8.4 3 3 6.6-6.8" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  plus: <path d="M8 3v10M3 8h10" />,
  more: (
    <>
      <circle cx="3.6" cy="8" r=".6" />
      <circle cx="8" cy="8" r=".6" />
      <circle cx="12.4" cy="8" r=".6" />
    </>
  ),
  external: (
    <>
      <path d="M9.4 2.6h4v4M13.2 2.8 7.6 8.4" />
      <path d="M12 9.6v2.8c0 .7-.5 1.2-1.2 1.2H3.6c-.7 0-1.2-.5-1.2-1.2V5.2c0-.7.5-1.2 1.2-1.2h2.8" />
    </>
  ),
  copy: (
    <>
      <rect x="5.4" y="5.4" width="8.2" height="8.2" rx="1.4" />
      <path d="M10.6 5.2V3.6c0-.7-.5-1.2-1.2-1.2H3.6c-.7 0-1.2.5-1.2 1.2v5.8c0 .7.5 1.2 1.2 1.2h1.6" />
    </>
  ),
  eye: (
    <>
      <path d="M1.6 8s2.4-4.6 6.4-4.6S14.4 8 14.4 8s-2.4 4.6-6.4 4.6S1.6 8 1.6 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M2.4 2.4 13.6 13.6" />
      <path d="M6.6 3.6A6.6 6.6 0 0 1 8 3.4c4 0 6.4 4.6 6.4 4.6a12 12 0 0 1-1.8 2.4M10.4 11.9A6 6 0 0 1 8 12.6C4 12.6 1.6 8 1.6 8a12.6 12.6 0 0 1 2.6-3.1" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 7.2v3.8M8 5v.1" />
    </>
  ),
  alert: (
    <>
      <path d="M7 2.6c.4-.8 1.6-.8 2 0l5.2 9.6c.4.8-.2 1.6-1 1.6H2.8c-.8 0-1.4-.8-1-1.6z" />
      <path d="M8 6.2v3.2M8 11.6v.1" />
    </>
  ),
  lock: (
    <>
      <rect x="3" y="7" width="10" height="7" rx="1.4" />
      <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" />
    </>
  ),
  signOut: (
    <>
      <path d="M6.4 13.6H3.6c-.7 0-1.2-.5-1.2-1.2V3.6c0-.7.5-1.2 1.2-1.2h2.8" />
      <path d="M10.4 11.2 13.6 8l-3.2-3.2M13.4 8H6.2" />
    </>
  ),
  book: (
    <>
      <path d="M2.4 3.2c1.8-.8 3.8-.8 5.6.4v10c-1.8-1.2-3.8-1.2-5.6-.4z" />
      <path d="M13.6 3.2c-1.8-.8-3.8-.8-5.6.4v10c1.8-1.2 3.8-1.2 5.6-.4z" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M3.5 12.5l1.1-1.1M11.4 4.6l1.1-1.1" />
    </>
  ),
  moon: <path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z" />,
  monitor: (
    <>
      <rect x="1.8" y="2.6" width="12.4" height="8.4" rx="1.2" />
      <path d="M5.6 13.6h4.8M8 11v2.6" />
    </>
  ),
  trash: (
    <>
      <path d="M2.8 4.2h10.4M6.4 4.2V2.8h3.2v1.4M4 4.2l.6 9c0 .5.5.9 1 .9h4.8c.5 0 1-.4 1-.9l.6-9" />
    </>
  ),
  pencil: <path d="M10.6 2.6 13.4 5.4 5.8 13H3v-2.8z" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.4" />
      <path d="m10.4 10.4 3.4 3.4" />
    </>
  ),
  download: (
    <>
      <path d="M8 2.4v8M4.8 7.4 8 10.6l3.2-3.2M2.8 13.4h10.4" />
    </>
  ),
  upload: (
    <>
      <path d="M8 10.6v-8M4.8 5.6 8 2.4l3.2 3.2M2.8 13.4h10.4" />
    </>
  ),
  mail: (
    <>
      <rect x="1.8" y="3.2" width="12.4" height="9.6" rx="1.4" />
      <path d="m2.2 4 5.8 4.6L13.8 4" />
    </>
  ),
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: 'block', flexShrink: 0 }}
    >
      {PATHS[name]}
    </svg>
  )
}
