/** Every consequential action asks first and names its consequence. */

import { useState, type ReactNode, type RefObject } from 'react'

import { Button } from './Button'
import { Dialog } from './Dialog'
import { Field } from './Field'
import { TextInput } from './inputs'

export interface ConfirmDialogProps {
  title: ReactNode
  /** What will happen, in plain words. */
  consequence: ReactNode
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  /** The confirm button stays off until this exact text is typed. */
  typeToConfirm?: string
  /** The confirm button stays off until this box is ticked. */
  requiredCheck?: ReactNode
  busy?: boolean
  error?: ReactNode
  onConfirm: () => void
  onCancel: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}

export function ConfirmDialog({
  title,
  consequence,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  typeToConfirm,
  requiredCheck,
  busy = false,
  error,
  onConfirm,
  onCancel,
  returnFocusRef,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('')
  const [checked, setChecked] = useState(false)
  const ready = (typeToConfirm === undefined || typed.trim() === typeToConfirm) && (requiredCheck === undefined || checked)

  return (
    <Dialog
      role="alertdialog"
      title={title}
      onClose={onCancel}
      busy={busy}
      returnFocusRef={returnFocusRef}
      onSubmit={() => {
        if (ready && !busy) onConfirm()
      }}
      footer={
        <>
          <Button onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button type="submit" variant={danger ? 'danger-solid' : 'primary'} busy={busy} disabled={!ready}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div>{consequence}</div>
      {typeToConfirm !== undefined && (
        <Field label={<>Type <span className="mono">{typeToConfirm}</span> to confirm</>}>
          <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
      )}
      {requiredCheck !== undefined && (
        <label className="ui-check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>{requiredCheck}</span>
        </label>
      )}
      {error && (
        <p className="ui-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
