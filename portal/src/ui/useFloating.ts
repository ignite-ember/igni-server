/** Where a popup opened from a trigger sits: fixed to the viewport, so no clipping ancestor can cut it. */

import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

export interface FloatingOptions {
  /** Which edge of the trigger the popup lines up with. */
  align?: 'start' | 'end'
  /** Where it opens; it flips to the other side when that side has more room. */
  side?: 'below' | 'above'
  /** `min`: at least the trigger's width; `exact`: the trigger's width. */
  width?: 'auto' | 'min' | 'exact'
}

/** Above the dialog overlay (z-index 100), so a menu inside a dialog shows. */
export const FLOATING_Z = 120

const GAP = 6
const MARGIN = 8

/** Where it sits, kept beside the trigger while the page scrolls or resizes. */
export function useFloating(
  anchorRef: RefObject<HTMLElement | null>,
  floatingRef: RefObject<HTMLElement | null>,
  open: boolean,
  { align = 'end', side = 'below', width = 'auto' }: FloatingOptions = {},
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' })

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const anchor = anchorRef.current
      const floating = floatingRef.current
      if (!anchor || !floating) return
      const rect = anchor.getBoundingClientRect()
      const viewportWidth = document.documentElement.clientWidth
      const viewportHeight = document.documentElement.clientHeight
      const below = viewportHeight - rect.bottom - GAP - MARGIN
      const above = rect.top - GAP - MARGIN
      // Measure at the width it will have: unplaced, a CSS `min-width: 100%` makes it the page's width.
      if (width === 'min') floating.style.minWidth = `${rect.width}px`
      if (width === 'exact') floating.style.width = `${rect.width}px`
      const height = floating.scrollHeight
      const opensBelow = side === 'below' ? height <= below || below >= above : !(height <= above || above >= below)
      const room = Math.max(opensBelow ? below : above, 0)
      const shown = Math.min(height, room)
      const floatingWidth = width === 'exact' ? rect.width : Math.max(floating.offsetWidth, width === 'min' ? rect.width : 0)
      const wanted = align === 'end' ? rect.right - floatingWidth : rect.left
      const left = Math.min(Math.max(wanted, MARGIN), Math.max(viewportWidth - floatingWidth - MARGIN, MARGIN))
      setStyle({
        position: 'fixed',
        top: opensBelow ? rect.bottom + GAP : rect.top - GAP - shown,
        left,
        right: 'auto',
        bottom: 'auto',
        margin: 0,
        maxHeight: room,
        overflowY: 'auto',
        zIndex: FLOATING_Z,
        ...(width === 'exact' ? { width: rect.width, minWidth: 0, maxWidth: 'none' } : {}),
        ...(width === 'min' ? { minWidth: rect.width } : {}),
      })
    }
    place()
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(place)
    }
    window.addEventListener('scroll', later, true)
    window.addEventListener('resize', later)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', later, true)
      window.removeEventListener('resize', later)
      setStyle({ visibility: 'hidden' })
    }
  }, [open, anchorRef, floatingRef, align, side, width])

  return style
}
