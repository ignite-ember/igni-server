/** Deleting an organisation, and deleting your own account: each asks first. Creating and renaming are pages (NewOrganisationPage, OrganisationPage). */
import { createRef } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'

import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { DeleteAccountDialog } from '../../account/DeleteAccountDialog'
import { DeleteOrgDialog } from '../DeleteOrgDialog'

const ref = createRef<HTMLButtonElement>()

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
