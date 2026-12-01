import { createContext } from 'react'

import type { ThemePreference } from './themePreference'

export interface ThemeState {
  preference: ThemePreference
  setPreference: (preference: ThemePreference) => void
}

export const ThemeContext = createContext<ThemeState>({ preference: 'system', setPreference: () => undefined })
