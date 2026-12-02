import { useSearchParams } from 'react-router-dom'

/** The header tab kept in `?tab=`, so it survives a reload and can be linked; the default leaves the URL bare. */
export function useTabParam<V extends string>(allowed: readonly V[], fallback: V): [V, (next: V) => void] {
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab') as V | null
  const value = asked && allowed.includes(asked) ? asked : fallback
  const set = (next: V) => {
    const p = new URLSearchParams(params)
    if (next === fallback) p.delete('tab')
    else p.set('tab', next)
    setParams(p, { replace: true })
  }
  return [value, set]
}
