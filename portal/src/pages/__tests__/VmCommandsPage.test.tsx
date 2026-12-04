/**
 * Run commands: one in your own workspace at once, one in someone else's or
 * in many after a confirm that names who is affected, and the history as
 * Commands / Batch jobs tabs whose rows open to the result.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { VmCommandsPage } from '../VmCommandsPage'
import { OVERVIEW } from '../../test/fixtures/vmProfiles'
import type { VmCommandRecord } from '../../types'
import { chooseOption, offered, optionsOf } from '../../test/chooseOption'

const FINISHED: VmCommandRecord = {
  command_id: 'c1',
  org_id: 'demo-org-001',
  producer: { kind: 'person', id: 'demo-user-001' },
  command: 'apt-get install -y jq',
  timeout_s: 600,
  job_id: null,
  wake: true,
  requested_by: { kind: 'person', id: 'demo-user-001', acting_as: 'producer' },
  state: 'finished',
  handed_to: 'node-1',
  created_at: '2026-10-26T10:00:00Z',
  handed_out_at: '2026-10-26T10:00:01Z',
  started_at: '2026-10-26T10:00:02Z',
  finished_at: '2026-10-26T10:00:05Z',
  exit_code: 0,
  output: '',
  error: null,
}

function serve() {
  server.use(
    http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [FINISHED] })),
    http.get('/v1/vm/jobs', () => HttpResponse.json({ jobs: [] })),
    http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [] })),
    http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
    http.get('/v1/portal/groups', () =>
      HttpResponse.json({ groups: [{ id: 'g-legal', name: 'Legal' }], total: 1 }),
    ),
  )
}

function member() {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'demo-user-001', email: 'm@x.io', full_name: 'M', role: 'member', org_id: 'demo-org-001', organizations: [] }),
    ),
  )
}

describe('VmCommandsPage', () => {
  test('the history says what ran where, who asked, and how it ended; a row opens to its output', async () => {
    serve()
    server.use(http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [{ ...FINISHED, output: 'jq is already the newest version' }] })))
    const user = userEvent.setup()
    renderWithProviders(<VmCommandsPage />)

    const feed = await screen.findByLabelText('Commands')
    expect(await within(feed).findByText('apt-get install -y jq')).toBeInTheDocument()
    const chip = within(feed).getByText('exit 0')
    expect(chip).toHaveAttribute('data-status', 'ok')
    expect(within(feed).getByText(/in their own workspace/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Output of apt-get install -y jq')).not.toBeInTheDocument()
    await user.click(within(feed).getByRole('button', { name: /apt-get install -y jq/ }))
    expect(screen.getByLabelText('Output of apt-get install -y jq')).toHaveTextContent('jq is already the newest version')
  })

  test('a queued command turns into its outcome without the page being opened again', async () => {
    serve()
    member()
    const answers: VmCommandRecord[] = [
      { ...FINISHED, state: 'queued', handed_to: null, handed_out_at: null, started_at: null, finished_at: null, exit_code: null },
      { ...FINISHED, state: 'running', finished_at: null, exit_code: null },
      FINISHED,
    ]
    let asked = 0
    server.use(http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [answers[Math.min(asked++, answers.length - 1)]] })))
    renderWithProviders(<VmCommandsPage />)

    const feed = await screen.findByLabelText('Commands')
    expect(await within(feed).findByText('queued')).toBeInTheDocument()
    expect(await within(feed).findByText('running', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(await within(feed).findByText('exit 0', {}, { timeout: 5000 })).toHaveAttribute('data-status', 'ok')
  }, 15_000)

  test('a history with nothing on its way is not asked again', async () => {
    serve()
    member()
    let asked = 0
    server.use(http.get('/v1/vm/commands', () => (asked++, HttpResponse.json({ commands: [FINISHED] }))))
    renderWithProviders(<VmCommandsPage />)

    expect(await screen.findByText('exit 0')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 3500))
    expect(asked).toBe(1)
  }, 10_000)

  test('a batch job opens to what it did in each workspace: who, how it ended, and the reply', async () => {
    serve()
    server.use(
      http.get('/v1/portal/me', () =>
        HttpResponse.json({ user_id: 'demo-user-001', email: 'a@x.io', full_name: 'Alex', role: 'admin', org_id: 'demo-org-001', organizations: [] }),
      ),
      http.get('/v1/portal/team', () =>
        HttpResponse.json({ members: [{ user_id: 'u-2', email: 'bob@x.io', full_name: 'Bob', role: 'member', status: 'active', created_at: '2026-01-01T00:00:00Z' }], total: 1 }),
      ),
      http.get('/v1/vm/jobs', () =>
        HttpResponse.json({
          jobs: [
            {
              job_id: 'j1',
              org_id: 'demo-org-001',
              scope: { kind: 'org', id: null },
              command: 'uname -a',
              timeout_s: 600,
              requested_by: { kind: 'person', id: 'demo-user-001', acting_as: 'org_admin' },
              created_at: '2026-10-26T10:00:00Z',
              cancelled_at: null,
              handed_out: 2,
              finished: 2,
            },
          ],
        }),
      ),
      http.get('/v1/vm/commands', ({ request }) => {
        const jobId = new URL(request.url).searchParams.get('job_id')
        if (jobId !== 'j1') return HttpResponse.json({ commands: [FINISHED] })
        return HttpResponse.json({
          commands: [
            { ...FINISHED, command_id: 'c-a', job_id: 'j1', command: 'uname -a', output: 'Linux vm-alex 6.8' },
            { ...FINISHED, command_id: 'c-b', job_id: 'j1', command: 'uname -a', producer: { kind: 'person', id: 'u-2' }, exit_code: 1, output: 'uname: boom' },
          ],
        })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<VmCommandsPage />)

    await user.click(await screen.findByRole('button', { name: /^Batch jobs/ }))
    const jobs = await screen.findByLabelText('Batch jobs')
    await within(jobs).findByText('uname -a')
    const opener = within(jobs).getAllByRole('button').find((b) => b.hasAttribute('aria-expanded'))!
    expect(opener).toHaveAttribute('aria-expanded', 'false')
    await user.click(opener)

    const runs = within(await screen.findByRole('list', { name: 'Runs of uname -a' }))
    const items = await runs.findAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('You')
    expect(within(items[0]).getByText('exit 0')).toHaveAttribute('data-status', 'ok')
    expect(within(items[0]).getByLabelText('Output in You')).toHaveTextContent('Linux vm-alex 6.8')
    expect(items[1]).toHaveTextContent('Bob')
    expect(within(items[1]).getByText('exit 1')).toHaveAttribute('data-status', 'broken')
    expect(within(items[1]).getByLabelText('Output in Bob')).toHaveTextContent('uname: boom')
  })

  test('a failed command is a red chip', async () => {
    serve()
    server.use(http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [{ ...FINISHED, exit_code: 2 }] })))
    renderWithProviders(<VmCommandsPage />)

    expect(await screen.findByText('exit 2')).toHaveAttribute('data-status', 'broken')
  })

  test('runs a command in my own workspace at once, without asking', async () => {
    serve()
    let sent: unknown = null
    server.use(
      http.post('/v1/vm/commands', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(FINISHED, { status: 202 })
      }),
    )
    renderWithProviders(<VmCommandsPage />)
    expect(await screen.findByTestId('when-line')).toHaveTextContent('Runs now, waking the workspace')
    await userEvent.type(screen.getByRole('textbox', { name: 'Command' }), 'echo hi')
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))

    await expect.poll(() => sent).toEqual({ producer: { kind: 'person', id: 'demo-user-001' }, command: 'echo hi' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(await screen.findByText('Queued')).toBeInTheDocument()
  })

  test('running in someone else’s workspace asks first and names them', async () => {
    serve()
    let sent: unknown = null
    server.use(
      http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [{ app_id: 'app-1', client_id: 'app-1', name: 'Review bot', owner_user_id: 'x', owner_email: null, thumbprint: 't', vm_profile_id: null, created_at: '2026-10-26T10:00:00Z' }] })),
      http.post('/v1/vm/commands', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(FINISHED, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<VmCommandsPage />)

    await user.click(await screen.findByRole('button', { name: 'One person or app' }))
    await offered('App: Review bot')
    await chooseOption(screen.getByRole('combobox', { name: 'Whose workspace' }), 'app:app-1')
    await user.type(screen.getByRole('textbox', { name: 'Command' }), 'echo hi')
    await user.click(screen.getByRole('button', { name: 'Run' }))

    const dialog = screen.getByRole('alertdialog', { name: "Run as admin on App Review bot's workspace?" })
    expect(sent).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Run' }))
    await expect.poll(() => sent).toEqual({ producer: { kind: 'app', id: 'app-1' }, command: 'echo hi' })
  })

  test('queues a job for a group after a confirm that names the group', async () => {
    serve()
    let sent: unknown = null
    server.use(
      http.post('/v1/vm/jobs', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ jobs: [] }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<VmCommandsPage />)

    await user.click(await screen.findByRole('button', { name: 'A group or profile' }))
    expect(screen.getByTestId('when-line')).toHaveTextContent('each workspace runs it the next time it wakes')
    await offered('Group: Legal')
    await chooseOption(screen.getByRole('combobox', { name: 'Group or profile' }), 'group:g-legal')
    await user.type(screen.getByRole('textbox', { name: 'Command' }), 'pip install x')
    await user.click(screen.getByRole('button', { name: 'Queue' }))

    const dialog = screen.getByRole('alertdialog', { name: 'Run as admin on every workspace in the group Legal?' })
    expect(sent).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Queue' }))
    await expect.poll(() => sent).toEqual({ scope: { kind: 'group', id: 'g-legal' }, command: 'pip install x' })
  })

  test('the whole organisation queues for this organisation only, after a confirm', async () => {
    serve()
    let sent: unknown = null
    server.use(http.post('/v1/vm/jobs', async ({ request }) => { sent = await request.json(); return HttpResponse.json({ jobs: [] }, { status: 202 }) }))
    const user = userEvent.setup()
    renderWithProviders(<VmCommandsPage />)

    await user.click(await screen.findByRole('button', { name: 'The whole organisation' }))
    await user.type(screen.getByRole('textbox', { name: 'Command' }), 'apt-get update')
    await user.click(screen.getByRole('button', { name: 'Queue' }))

    const dialog = screen.getByRole('alertdialog', { name: 'Run as admin on every workspace in this organisation?' })
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Queue' }))
    await expect.poll(() => sent).toEqual({ scope: { kind: 'org', id: null }, command: 'apt-get update' })
  })

  test.each([
    ['an org admin', false],
    ['a super admin', true],
  ])('%s never gets a target beyond this organisation', async (_who, superAdmin) => {
    serve()
    server.use(
      http.get('/v1/portal/me', () =>
        HttpResponse.json({ user_id: 'demo-user-001', email: 'a@x.io', full_name: 'A', role: 'admin', is_super_admin: superAdmin, org_id: 'demo-org-001', organizations: [] }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<VmCommandsPage />)

    const where = await screen.findByRole('group', { name: 'Where' })
    expect(within(where).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'My workspace',
      'One person or app',
      'A group or profile',
      'The whole organisation',
    ])
    await user.click(within(where).getByRole('button', { name: 'A group or profile' }))
    await offered('Group: Legal')
    const rows = await optionsOf(screen.getByRole('combobox', { name: 'Group or profile' }))
    expect(rows.map((r) => r.textContent)).toEqual(['Choose…', 'Group: Legal', ...OVERVIEW.profiles.map((p) => `Profile: ${p.name}`)])
    expect(screen.queryByText(/every organisation/i)).not.toBeInTheDocument()
  })

  test('Run says what is missing instead of sending nothing', async () => {
    serve()
    let sent = false
    server.use(http.post('/v1/vm/commands', () => { sent = true; return HttpResponse.json(FINISHED) }))
    renderWithProviders(<VmCommandsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Run' }))

    expect(screen.getByText('Type the command to run.')).toBeInTheDocument()
    expect(sent).toBe(false)
  })

  test('batch jobs are a split of the history, with cancel', async () => {
    serve()
    let cancelled = ''
    server.use(
      http.get('/v1/vm/jobs', () =>
        HttpResponse.json({ jobs: [{ job_id: 'j1', org_id: 'demo-org-001', scope: { kind: 'group', id: 'g-legal' }, command: 'pip install x', timeout_s: 600, requested_by: { kind: 'person', id: 'demo-user-001', acting_as: 'org_admin' }, created_at: '2026-10-26T10:00:00Z', cancelled_at: null, handed_out: 3, finished: 2 }] }),
      ),
      http.post('/v1/vm/jobs/:id/cancel', ({ params }) => { cancelled = String(params.id); return HttpResponse.json({}) }),
    )
    renderWithProviders(<VmCommandsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /^Batch jobs/ }))

    const feed = await screen.findByLabelText('Batch jobs')
    expect(await within(feed).findByText('Group: Legal · asked by You')).toBeInTheDocument()
    expect(within(feed).getByText('3 handed out · 2 finished')).toBeInTheDocument()
    expect(screen.queryByLabelText('Commands')).not.toBeInTheDocument()
    await userEvent.click(within(feed).getByRole('button', { name: 'Cancel pip install x' }))
    await expect.poll(() => cancelled).toBe('j1')
  })

  test('a member runs only in their own workspace and sees no batch jobs', async () => {
    serve()
    member()
    renderWithProviders(<VmCommandsPage />)

    expect(await screen.findByText('Run a command on your own cloud workspace, with full admin (root) rights.')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Where' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'A group or profile' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Batch jobs/ })).not.toBeInTheDocument()
  })

  test('nothing run yet says so', async () => {
    serve()
    server.use(http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [] })))
    renderWithProviders(<VmCommandsPage />)

    expect(await screen.findByText('Nothing has run yet')).toBeInTheDocument()
  })

  test('the command is a script: Enter is a new line, ⌘/Ctrl+Enter runs it, line breaks and all', async () => {
    serve()
    const sent: unknown[] = []
    server.use(
      http.post('/v1/vm/commands', async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(FINISHED, { status: 202 })
      }),
    )
    renderWithProviders(<VmCommandsPage />)
    const box = await screen.findByRole('textbox', { name: 'Command' })
    expect(box.tagName).toBe('TEXTAREA')
    expect(box).toHaveAttribute('rows', '1')

    await userEvent.type(box, 'set -e{Enter}apt-get update')
    expect(sent).toEqual([])
    expect(box).toHaveAttribute('rows', '2')
    expect(screen.queryByTestId('command-gutter')).not.toBeInTheDocument()

    await userEvent.type(box, '{Enter}apt-get install -y jq{Enter}jq --version')
    expect(box).toHaveAttribute('rows', '4')
    expect(screen.getByTestId('command-gutter')).toHaveTextContent('1234')

    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect.poll(() => sent).toEqual([
      { producer: { kind: 'person', id: 'demo-user-001' }, command: 'set -e\napt-get update\napt-get install -y jq\njq --version' },
    ])
    expect(screen.getByText(/to run · Enter is a new line/)).toBeInTheDocument()
  })

  test('⌘+Enter runs it too', async () => {
    serve()
    let sent: unknown = null
    server.use(
      http.post('/v1/vm/commands', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(FINISHED, { status: 202 })
      }),
    )
    renderWithProviders(<VmCommandsPage />)
    await userEvent.type(await screen.findByRole('textbox', { name: 'Command' }), 'uptime')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await expect.poll(() => sent).toEqual({ producer: { kind: 'person', id: 'demo-user-001' }, command: 'uptime' })
  })

  test('it grows to sixteen lines, then scrolls', async () => {
    serve()
    renderWithProviders(<VmCommandsPage />)
    const box = await screen.findByRole('textbox', { name: 'Command' })
    await userEvent.click(box)
    await userEvent.paste(Array.from({ length: 30 }, (_, i) => `echo ${i}`).join('\n'))
    expect(box).toHaveAttribute('rows', '16')
  })

  test('the limit: a counter near 16 KB, and a longer command is refused before sending', async () => {
    serve()
    const sent: unknown[] = []
    server.use(
      http.post('/v1/vm/commands', async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(FINISHED, { status: 202 })
      }),
    )
    renderWithProviders(<VmCommandsPage />)
    const box = await screen.findByRole('textbox', { name: 'Command' })
    expect(screen.getByText(/Runs as root with \/bin\/sh in each workspace · up to 16 KB/)).toBeInTheDocument()
    expect(screen.queryByText(/\/ 16,384/)).not.toBeInTheDocument()

    await userEvent.click(box)
    await userEvent.paste('x'.repeat(15360))
    expect(screen.getByText(/15,360 \/ 16,384/)).toBeInTheDocument()

    await userEvent.paste('x'.repeat(1025))
    expect(screen.getByText(/16,385 \/ 16,384/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText(/longer than 16 KB, the most the server takes/)).toBeInTheDocument()
    expect(sent).toEqual([])
  })

  test('a long command in the history shows its first three lines until opened', async () => {
    serve()
    const script = 'set -e\napt-get update\napt-get install -y jq\njq --version\necho done'
    server.use(http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [{ ...FINISHED, command: script }] })))
    renderWithProviders(<VmCommandsPage />)

    const feed = await screen.findByLabelText('Commands')
    const shown = await within(feed).findByText(/set -e/)
    expect(shown.textContent).toBe('set -e\napt-get update\napt-get install -y jq')
    await userEvent.click(within(feed).getByRole('button', { name: 'Show all 5 lines' }))
    expect(within(feed).getByText(/set -e/).textContent).toBe(script)
    await userEvent.click(within(feed).getByRole('button', { name: 'Show less' }))
    expect(within(feed).getByText(/set -e/).textContent).toBe('set -e\napt-get update\napt-get install -y jq')
  })

  test('a short command has no Show all', async () => {
    serve()
    server.use(http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [{ ...FINISHED, command: 'a\nb\nc' }] })))
    renderWithProviders(<VmCommandsPage />)
    const feed = await screen.findByLabelText('Commands')
    expect((await within(feed).findByText(/^a/)).textContent).toBe('a\nb\nc')
    expect(within(feed).queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument()
  })
})
