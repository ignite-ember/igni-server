import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import client from '../../../api/client'
import type { AuditChainReport } from '../../../types'
import { AuditChainCheck } from '../AuditChainCheck'

function renderCheck() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <AuditChainCheck />
    </QueryClientProvider>,
  )
}

const INTACT: AuditChainReport = {
  intact: true,
  verified: 1200,
  first_seq: 1,
  head_seq: 1200,
  head_hash: 'ab'.repeat(32),
  checkpoint_seq: null,
  broken: null,
}

describe('verifying the audit trail', () => {
  it('walks the chain only when asked', async () => {
    const get = vi.spyOn(client, 'get').mockResolvedValue({ data: INTACT } as never)

    renderCheck()

    expect(get).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }))
    expect(get).toHaveBeenCalledWith('/portal/audit-events/verify')
  })

  it('says how far an intact trail goes and shows the hash to keep', async () => {
    vi.spyOn(client, 'get').mockResolvedValue({ data: { ...INTACT, first_seq: 301, checkpoint_seq: 300 } } as never)

    renderCheck()
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }))

    expect(await screen.findByText('Intact')).toBeInTheDocument()
    expect(screen.getByText(/1,200 events, #301 to #1,200/)).toBeInTheDocument()
    expect(screen.getByText(/Retention removed events up to #300/)).toBeInTheDocument()
    expect(screen.getByText('ab'.repeat(32))).toBeInTheDocument()
  })

  it('names where a broken trail breaks and how', async () => {
    vi.spyOn(client, 'get').mockResolvedValue({
      data: { ...INTACT, intact: false, verified: 56, head_seq: 56, broken: { seq: 57, event_id: 'e-57', reason: 'altered' } },
    } as never)

    renderCheck()
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }))

    expect(await screen.findByText('The trail breaks at event #57')).toBeInTheDocument()
    expect(screen.getByText(/contents were changed after it was written/)).toBeInTheDocument()
    expect(screen.getByText(/The 56 events before it verify/)).toBeInTheDocument()
    expect(screen.getByText('e-57')).toBeInTheDocument()
    expect(screen.queryByText('Intact')).not.toBeInTheDocument()
  })

  it('says so when the check itself fails', async () => {
    vi.spyOn(client, 'get').mockRejectedValue(new Error('network down'))

    renderCheck()
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }))

    expect(await screen.findByText('Could not verify the trail')).toBeInTheDocument()
  })
})
