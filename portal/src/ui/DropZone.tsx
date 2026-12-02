/** A dashed area that takes a dropped file, or opens the picker. */

import { useRef, useState } from 'react'

import { Icon } from './Icon'

export function DropZone({ onFile, accept, label = 'Drop your file here, or choose a file' }: { onFile: (file: File) => void; accept?: string; label?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [active, setActive] = useState(false)
  return (
    <div
      className="drop-zone"
      data-active={active}
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          input.current?.click()
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setActive(true)
      }}
      onDragLeave={() => setActive(false)}
      onDrop={(e) => {
        e.preventDefault()
        setActive(false)
        const file = e.dataTransfer.files[0]
        if (file) onFile(file)
      }}
    >
      <Icon name="upload" />
      <span>{label}</span>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onFile(file)
          e.target.value = ''
        }}
      />
    </div>
  )
}
