import { Navigate, useLocation, useParams } from 'react-router-dom'

/**
 * An extension's old address under the Server menu's Extensions page,
 * sent on to its page under Extensions, keeping the query and hash. A
 * platform client opened there goes on again, from its new page, to
 * Platform.
 */
export function ExtensionMoved() {
  const { clientId = '' } = useParams<{ clientId: string }>()
  const { search, hash } = useLocation()
  return <Navigate to={`/extensions/${encodeURIComponent(clientId)}${search}${hash}`} replace />
}
