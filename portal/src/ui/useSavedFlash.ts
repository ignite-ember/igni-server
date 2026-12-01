import { useCallback, useEffect, useRef, useState } from 'react'

/** A flag that turns on for `ms` after `flash()`, for the inline "Saved" tick. */
export function useSavedFlash(ms = 2000): [boolean, () => void] {
  const [shown, setShown] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const flash = useCallback(() => {
    clearTimeout(timer.current)
    setShown(true)
    timer.current = setTimeout(() => setShown(false), ms)
  }, [ms])
  return [shown, flash]
}
