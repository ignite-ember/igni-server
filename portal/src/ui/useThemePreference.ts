import { useContext } from 'react'

import { ThemeContext } from './themeContext'

export function useThemePreference() {
  return useContext(ThemeContext)
}
