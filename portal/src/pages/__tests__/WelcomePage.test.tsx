/**
 * WelcomePage — the post-signup landing page that shows install commands.
 * Pure presentational; no API calls.
 */
import { describe, expect, test } from 'vitest'
import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/react'
import { Routes, Route } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { WelcomePage } from '../WelcomePage'

describe('WelcomePage', () => {
  test('renders both install commands', () => {
    renderWithProviders(<WelcomePage />)

    // uv and pip — the two supported install paths. The package is
    // `igni-core`; the command it installs is `igni`.
    expect(screen.getByText('uv tool install igni-core')).toBeInTheDocument()
    expect(screen.getByText('pip install igni-core')).toBeInTheDocument()
  })

  test('the retired package and Homebrew are not offered', () => {
    // `ignite-ember` is retired: its PyPI releases are all yanked and
    // the Homebrew formula no longer exists, so both of the commands
    // this page used to give a new organisation's developers fail.
    renderWithProviders(<WelcomePage />)

    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/ignite-ember/i)
    expect(text).not.toMatch(/homebrew/i)
    expect(text).not.toMatch(/brew install/i)
  })

  test('the authenticate step is a command that runs', () => {
    // This assertion used to read
    // `getByText('ignite-ember /login')` — and it was green for as
    // long as the page said that, which is the problem: `/login` is a
    // slash command *inside* the session, so the line it pinned exits
    // with "Got unexpected extra argument (/login)". Verified by
    // running it.
    //
    // A test that asserts a string is on screen cannot tell whether
    // the string is a command that works. So this asserts the shape
    // instead: the copy-me block is the bare command, and the slash
    // command is described as something typed at the prompt.
    renderWithProviders(<WelcomePage />)

    // `getAll`: `igni` appears twice — once as the command block and
    // once inside the prose describing the binary.
    expect(screen.getAllByText('igni').length).toBeGreaterThan(0)
    expect(screen.getByText(/at the prompt/i)).toBeInTheDocument()

    const blocks = Array.from(document.querySelectorAll('code, pre')).map(
      (el) => el.textContent?.trim() ?? '',
    )
    const slashAsArgument = blocks.filter((b) => /^(igni|ignite-ember)\b.*\s\/login/.test(b))
    expect(slashAsArgument, 'a slash command presented as a shell argument').toEqual([])
  })

  test('"Continue to dashboard" navigates to /dashboard', async () => {
    function Landing() {
      return <div data-testid="landing">dashboard-landing</div>
    }

    renderWithProviders(
      <Routes>
        <Route path="/welcome" element={<WelcomePage />} />
        <Route path="/dashboard" element={<Landing />} />
      </Routes>,
      { route: '/welcome' },
    )

    await userEvent.click(screen.getByRole('button', { name: /Continue to dashboard/i }))
    expect(await screen.findByTestId('landing')).toBeInTheDocument()
  })

  test('Install the app opens igni.sh/download in a new tab', () => {
    renderWithProviders(<WelcomePage />)
    const link = screen.getByRole('link', { name: /Install the app/ })
    expect(link).toHaveAttribute('href', 'https://igni.sh/download')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })
})
