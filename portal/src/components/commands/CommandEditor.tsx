/**
 * The command to run: a monospace field that starts at one line and grows
 * with the script, up to MAX_ROWS lines, then scrolls. Enter is a new line;
 * ⌘/Ctrl+Enter runs. Line numbers appear once it is a script, not a line.
 */

import { useRef, type KeyboardEvent } from 'react'

import { MAX_COMMAND, NEAR_LIMIT, NUMBERED_FROM, linesOf, rowsFor } from './commandText'
import './commands.css'

interface CommandEditorProps {
  value: string
  onChange: (value: string) => void
  /** ⌘/Ctrl+Enter. */
  onRun: () => void
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  placeholder?: string
}

export function CommandEditor({ value, onChange, onRun, placeholder, ...field }: CommandEditorProps) {
  const gutterRef = useRef<HTMLDivElement>(null)
  const count = linesOf(value).length
  const numbered = count >= NUMBERED_FROM

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      onRun()
    }
  }

  return (
    <div className={numbered ? 'command-editor command-editor--numbered' : 'command-editor'}>
      {numbered && (
        <div ref={gutterRef} className="command-gutter" aria-hidden="true" data-testid="command-gutter">
          {Array.from({ length: count }, (_, i) => (
            <span key={i}>{i + 1}</span>
          ))}
        </div>
      )}
      <textarea
        {...field}
        className="ui-textarea textarea--mono command-input"
        value={value}
        rows={rowsFor(value)}
        wrap="off"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop
        }}
      />
    </div>
  )
}

/** The quiet line under the editor; the counter only when the command nears the limit. */
export function CommandLimit({ value }: { value: string }) {
  const near = value.length >= NEAR_LIMIT
  return (
    <span className="command-limit">
      Runs as root with /bin/sh in each workspace · up to 16 KB
      {near && (
        <span className={value.length > MAX_COMMAND ? 'command-count command-count--over' : 'command-count'} aria-live="polite">
          {' · '}
          {value.length.toLocaleString('en-GB')} / {MAX_COMMAND.toLocaleString('en-GB')}
        </span>
      )}
    </span>
  )
}
