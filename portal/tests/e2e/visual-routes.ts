/**
 * The routes the visual baselines cover, shared by the recorder and
 * the comparison so the two cannot drift apart.
 *
 * The landing page (`01-landing`) and the docs index (`16-docs`) were
 * here until they moved to the public site's own repository (igni-site)
 * on 2026-10-31; their baselines and fixtures went with them.
 */

export type VisualRoute = {
  /** Path to visit. */
  path: string
  /** File-name stem for the fixture and the baselines. */
  name: string
  /** Whether the page needs a session seeded before it will render. */
  signedIn: boolean
}

export const VISUAL_ROUTES: readonly VisualRoute[] = [
  { path: '/login', name: '02-login', signedIn: false },
  { path: '/signup', name: '03-signup', signedIn: false },
  { path: '/dashboard', name: '04-dashboard', signedIn: true },
  { path: '/team', name: '06-team', signedIn: true },
  { path: '/groups', name: '07-groups', signedIn: true },
  { path: '/groups/new', name: '08-group-new', signedIn: true },
  { path: '/inference', name: '10-inference', signedIn: true },
  { path: '/inference/nodes/new', name: '11-connection-new', signedIn: true },
  { path: '/compliance', name: '13-compliance', signedIn: true },
  { path: '/settings', name: '14-settings', signedIn: true },
  { path: '/welcome', name: '15-welcome', signedIn: true },
  // The pages that replaced dialogs, those with no id in their address
  // (2026-12-05). Their fixtures are put together from recorded responses.
  { path: '/team/add', name: '17-team-add', signedIn: true },
  { path: '/apps/new', name: '18-app-register', signedIn: true },
  { path: '/settings/keys/new', name: '19-key-new', signedIn: true },
  { path: '/compliance/requests/new', name: '20-data-request-new', signedIn: true },
  { path: '/organisations/new', name: '21-organisation-new', signedIn: true },
  { path: '/super-admins/add', name: '22-super-admin-add', signedIn: true },
  { path: '/settings/secrets/new', name: '23-secret-new', signedIn: true },
]
