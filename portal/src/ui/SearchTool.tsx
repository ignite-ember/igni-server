/** The header's search: an icon that opens into the app's pill field, and closes on Escape when empty. */

import { useState } from 'react'

import { Button } from './Button'
import { Icon } from './Icon'

export function SearchTool({ value, onChange, placeholder = 'Search' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [open, setOpen] = useState(value !== '')
  if (!open) {
    return <Button variant="icon" label="Search" icon={<Icon name="search" />} onClick={() => setOpen(true)} />
  }
  return (
    <label className="page-search">
      <Icon name="search" size={14} />
      <input
        className="page-search-input"
        autoFocus
        value={value}
        placeholder={placeholder}
        aria-label="Search"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onChange('')
            setOpen(false)
          }
        }}
      />
      {value && (
        <button type="button" className="page-search-clear" aria-label="Clear search" onClick={() => onChange('')}>
          <Icon name="close" size={12} />
        </button>
      )}
    </label>
  )
}
