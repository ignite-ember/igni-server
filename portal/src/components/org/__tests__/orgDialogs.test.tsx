/** Creating, renaming and deleting an organisation, and deleting your own account. */
import { createRef } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'

import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { DeleteAccountDialog } from '../../account/DeleteAccountDialog'
import { CreateOrgDialog } from '../CreateOrgDialog'
import { DeleteOrgDialog } from '../DeleteOrgDialog'
import { RenameOrgDialog } from '../RenameOrgDialog'

const ref = createRef<HTMLButtonElement>()

describe('creating an organisation', () => {
  test('a name and a domain are required, said on submit, and nothing is sent', async () => {
    let posts = 0
    server.use(http.post('/v1/portal/organizations', () => { posts += 1; return HttpResponse.json({ id: 'o9' }) }))
    renderWithProviders(<CreateOrgDialog onClose={() => undefined} returnFocusRef={ref} />)
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByText('Give it a name')).toBeInTheDocument()
    expect(screen.getByText(/Add at least one domain/)).toBeInTheDocument()
    expect(posts).toBe(0)
  })

  test('sends the name and every domain typed', async () => {
    let body: unknown = null
    const onClose = vi.fn()
    server.use(http.post('/v1/portal/organizations', async ({ request }) => { body = await request.json(); return HttpResponse.json({ id: 'o9', display_name: 'Acme' }) }))
    renderWithProviders(<CreateOrgDialog onClose={onClose} returnFocusRef={ref} />)
    await userEvent.type(screen.getByLabelText('Organisation name'), 'Acme')
    await userEvent.type(screen.getByLabelText('Email domains'), 'acme.com, acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await expect.poll(() => body).toEqual({ display_name: 'Acme', domains: ['acme.com', 'acme.io'] })
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})

describe('renaming', () => {
  test('sends the new name; an unchanged one just closes', async () => {
    let body: unknown = null
    const onClose = vi.fn()
    server.use(http.patch('/v1/portal/organizations/o1', async ({ request }) => { body = await request.json(); return HttpResponse.json({}) }))
    renderWithProviders(<RenameOrgDialog orgId="o1" currentName="Acme" onClose={onClose} returnFocusRef={ref} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(body).toBeNull()
    const input = screen.getByLabelText('Organisation name')
    await userEvent.clear(input)
    await userEvent.type(input, 'Acme Ltd')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect.poll(() => body).toEqual({ display_name: 'Acme Ltd' })
  })
})

describe('deleting', () => {
  test('an organisation only once its name is typed', async () => {
    let deleted = false
    server.use(http.delete('/v1/portal/organizations/o1', () => { deleted = true; return HttpResponse.json({}) }))
    renderWithProviders(<DeleteOrgDialog orgId="o1" orgName="Acme" onClose={() => undefined} returnFocusRef={ref} />)
    const dialog = screen.getByRole('alertdialog', { name: 'Delete Acme?' })
    const button = within(dialog).getByRole('button', { name: 'Delete organisation' })
    expect(button).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText(/to confirm/), 'Acme')
    await userEvent.click(button)
    await expect.poll(() => deleted).toBe(true)
  })

  test('your account only once your address is typed; Cancel deletes nothing', async () => {
    let deleted = false
    const onClose = vi.fn()
    server.use(http.delete('/v1/portal/me', () => { deleted = true; return HttpResponse.json({}) }))
    renderWithProviders(<DeleteAccountDialog email="me@x.io" onClose={onClose} returnFocusRef={ref} />)
    const dialog = screen.getByRole('alertdialog', { name: 'Delete your account?' })
    expect(within(dialog).getByRole('button', { name: 'Delete account' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(deleted).toBe(false)
  })
})
