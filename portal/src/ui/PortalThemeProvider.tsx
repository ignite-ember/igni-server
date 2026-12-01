/** Holds the theme choice and writes it to <html>. */

import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

import { ThemeContext } from './themeContext'
import { applyThemePreference, readThemePreference, storeThemePreference, type ThemePreference } from './themePreference'

export function PortalThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readThemePreference)

  useLayoutEffect(() => applyThemePreference(preference), [preference])

  const value = useMemo(
    () => ({
      preference,
      setPreference: (next: ThemePreference) => {
        storeThemePreference(next)
        setPreferenceState(next)
      },
    }),
    [preference],
  )

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  )
}
