/** Shows where the router is, for a test to read after a page navigates. */

import { useLocation } from 'react-router-dom'

export function Where() {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{`${pathname}${search}`}</p>
}
