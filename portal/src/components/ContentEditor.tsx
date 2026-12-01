import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { useDropzone } from 'react-dropzone'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { useThemePreference } from '../ui/useThemePreference'

import { CONTENT_EXTENSION, EDITOR_LANGUAGE } from '../lib/entryKinds'
import type { ContentType } from '../types'
import './ContentEditor.css'

// Monaco is bundled rather than fetched from a CDN (see lib/monaco.ts),
// which makes it the largest thing the portal ships. Loaded here, on the
// pages that edit an entry, rather than in the chunk every page needs.
const Editor = lazy(() => import('./MonacoEditor'))

/** Monaco's own theme for the portal's: dark unless the person or their system asks for light. */
function useEditorTheme(): 'vs' | 'vs-dark' {
  const { preference } = useThemePreference()
  if (preference !== 'system') return preference === 'light' ? 'vs' : 'vs-dark'
  const light = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
  return light ? 'vs' : 'vs-dark'
}

/**
 * The entry body, in Monaco, with room to work in.
 *
 * An agent prompt runs to hundreds of lines and a workflow is a program;
 * both were being written through a 380px window. Expanding takes the
 * editor to the whole viewport and back, and Escape collapses it —
 * anything that covers the page needs a way out that does not require
 * finding a button.
 *
 * Shared because the new-entry and edit-entry pages had the same Monaco
 * block, the same drop zone and the same options object, in two copies.
 */
export function ContentEditor({
  value,
  onChange,
  contentType,
  readOnly = false,
  error,
  action,
}: {
  value: string
  onChange: (next: string) => void
  contentType: ContentType
  readOnly?: boolean
  error?: string | null
  /** An extra control for the label row, such as "Load template". */
  action?: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const editorTheme = useEditorTheme()

  const onDrop = useCallback(
    (files: File[]) => {
      if (files.length === 0) return
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') onChange(reader.result)
      }
      reader.readAsText(files[0])
    },
    [onChange],
  )

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, multiple: false })

  useEffect(() => {
    if (!expanded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded])

  return (
    <div className="ui-field">
      <div className="field-label-row">
        <span className="ui-label">Content</span>
        <span className="field-label-action" style={{ display: 'inline-flex', gap: 'var(--space-4)', alignItems: 'center' }}>
          <span className="small faint">{readOnly ? 'Read-only.' : 'Drop a file to replace it, or edit below.'}</span>
          {action}
          <Button size="sm" variant="ghost" onClick={() => setExpanded((v) => !v)} icon={<Icon name={expanded ? 'collapse' : 'expand'} />}>
            {expanded ? 'Collapse' : 'Expand'}
          </Button>
        </span>
      </div>

      <div className={expanded ? 'content-editor content-editor--expanded' : 'content-editor'}>
        {expanded && (
          <div className="content-editor-bar">
            <strong className="small">Content</strong>
            <Button size="sm" onClick={() => setExpanded(false)} icon={<Icon name="collapse" />}>
              Collapse
            </Button>
          </div>
        )}

        {!readOnly && !expanded && (
          <div
            {...getRootProps()}
            className={`content-editor-drop${isDragActive ? ' content-editor-drop--active' : ''}`}
          >
            <input {...getInputProps()} />
            <Icon name="upload" size={20} />
            <span className="small muted">Click or drop a {CONTENT_EXTENSION[contentType]} file here</span>
          </div>
        )}

        <div className="content-editor-frame">
          <Suspense fallback={<div className="content-editor-loading">Loading editor…</div>}>
            <Editor
              height="100%"
              language={EDITOR_LANGUAGE[contentType]}
              value={value}
              onChange={(v) => onChange(v ?? '')}
              theme={editorTheme}
              options={{
                readOnly,
                minimap: { enabled: expanded },
                fontSize: 13,
                wordWrap: 'on',
                scrollBeyondLastLine: false,
                // Monaco does not observe its parent's size; without this
                // it collapses to a couple of pixels when the container
                // changes, which is exactly what expanding does.
                automaticLayout: true,
              }}
            />
          </Suspense>
        </div>
      </div>

      {error && (
        <p className="ui-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
