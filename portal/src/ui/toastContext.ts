import { createContext } from 'react'

export interface ToastInput {
  title: string
  body?: string
  tone?: 'success' | 'danger'
}

export const ToastContext = createContext<(toast: ToastInput) => void>(() => undefined)
