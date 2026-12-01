import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// igni's tokens and base classes (the SDK's ui-css), then the portal's own
// additions and kit (the igni app's look).
import '@ignite-ember/ui-css'
import './ui/theme.css'
import './ui/kit.css'

import App from './App'
import { adoptLegacyKeys } from './auth/storageKeys'

// Before anything reads localStorage: carry a session stored under
// the pre-rename key names across, so the rename is not a logout.
adoptLegacyKeys()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
