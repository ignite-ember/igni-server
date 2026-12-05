import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { ExtensionPriority as Priority } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { formatRelative } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { Icon } from '../../ui/Icon'
import { SavedTick } from '../../ui/SavedTick'
import { useSavedFlash } from '../../ui/useSavedFlash'
import './extensions.css'

/**
 * The priority order of extensions, highest first: when two want one
 * thing — a prompt, a section of one, a slash command — the higher one has
 * it, on every machine and in every organisation. Each move saves at once
 * with "Saved".
 */
export function ExtensionPriority() {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const order = useQuery({
    queryKey: ['extension-priority'],
    queryFn: () => client.get<Priority>('/portal/extension-priority').then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (ids: string[]) => client.put<Priority>('/portal/extension-priority', { order: ids }).then((r) => r.data),
    onSuccess: (next) => {
      queryClient.setQueryData(['extension-priority'], next)
      flash()
    },
  })
  const entries = order.data?.entries ?? []
  if (entries.length < 2) return null
  const ids = entries.map((entry) => entry.extension_id)
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids]
    const [moved] = next.splice(index, 1)
    next.splice(index + by, 0, moved)
    save.mutate(next)
  }
  return (
    <DetailSection
      title="Priority, highest first"
      actions={<SavedTick shown={saved} />}
      description={
        <>
          When two extensions want the same thing, the higher one has it on every machine. Prompt edits stack in this order,
          and igni asks their hooks in it.{' '}
          {order.data?.set_by
            ? `Set by ${order.data.set_by}${order.data.set_at ? `, ${formatRelative(order.data.set_at)}` : ''}.`
            : 'Nobody has set it, so it is the order they were approved in.'}
        </>
      }
    >
      {save.isError && <Banner title="Not saved">{refusalOf(save.error)}</Banner>}
      <ol className="priority-list" aria-label="Priority of extensions">
        {entries.map((entry, index) => (
          <li key={entry.extension_id} className="setting-row">
            <span className="setting-row-text">
              <span className="setting-row-label">{entry.name}</span>
              <span className="setting-row-hint">from {entry.service}</span>
            </span>
            <span className="setting-row-control">
              <Button
                variant="icon"
                size="sm"
                label={`Move ${entry.name} higher`}
                icon={<Icon name="arrowUp" />}
                disabled={index === 0 || save.isPending}
                onClick={() => move(index, -1)}
              />
              <Button
                variant="icon"
                size="sm"
                label={`Move ${entry.name} lower`}
                icon={<Icon name="arrowDown" />}
                disabled={index === entries.length - 1 || save.isPending}
                onClick={() => move(index, 1)}
              />
            </span>
          </li>
        ))}
      </ol>
    </DetailSection>
  )
}
