/** Holds the theme choice, writes it to <html>, and keeps Primer's colour mode in step. */

import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { BaseStyles, ThemeProvider } from '@primer/react'

import { ThemeContext } from './themeContext'
import { applyThemePreference, primerColorMode, readThemePreference, storeThemePreference, type ThemePreference } from './themePreference'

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
      <ThemeProvider colorMode={primerColorMode(preference)}>
        <BaseStyles>{children}</BaseStyles>
      </ThemeProvider>
    </ThemeContext.Provider>
  )
}
