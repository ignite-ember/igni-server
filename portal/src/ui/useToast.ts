import { useContext } from 'react'

import { ToastContext } from './toastContext'

/** Show a toast for an async result ("Invite sent"). */
export function useToast() {
  return useContext(ToastContext)
}
