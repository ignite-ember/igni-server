import { Navigate, useLocation } from 'react-router-dom'

/** An old address, sent on to the page (and tab) it became, keeping its query (`?org=`) and hash. */
export function MovedTo({ to, tab }: { to: string; tab?: string }) {
  const { search, hash } = useLocation()
  const params = new URLSearchParams(search)
  if (tab) params.set('tab', tab)
  const query = params.toString()
  return <Navigate to={`${to}${query ? `?${query}` : ''}${hash}`} replace />
}
