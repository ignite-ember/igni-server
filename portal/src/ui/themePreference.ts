/** The person's theme choice: System (the OS decides), Light or Dark. Stored per browser. */

export type ThemePreference = 'system' | 'light' | 'dark'

export const THEME_STORAGE_KEY = 'igni_theme'

export function readThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    return 'system'
  }
}

/** Set `data-theme` on <html>; System removes it so the OS media query decides. */
export function applyThemePreference(preference: ThemePreference): void {
  const root = document.documentElement
  if (preference === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', preference)
}

export function storeThemePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
    else localStorage.setItem(THEME_STORAGE_KEY, preference)
  } catch {
    // Private windows may refuse storage; the choice then lasts the session.
  }
}

/** Primer's colour mode for the same choice, while Primer is still in use. */
export function primerColorMode(preference: ThemePreference): 'auto' | 'day' | 'night' {
  return preference === 'system' ? 'auto' : preference === 'light' ? 'day' : 'night'
}
