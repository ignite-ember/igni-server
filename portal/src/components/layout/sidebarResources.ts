/**
 * The account menu's "Help & docs" links, in their own module so a test
 * can check them.
 *
 * The documentation is published on the public site (igni-site), not
 * served by the portal, so these are absolute links to
 * `https://igni.sh/docs`. `__tests__/Sidebar.docLinks.test.tsx` checks
 * the slugs: a dead link in the signed-in portal is worse than one on a
 * marketing page. Kept out of a component module for fast refresh.
 */

import type { IconName } from '../../ui/Icon'

/** Where the documentation is published. */
export const DOCS_URL = 'https://igni.sh/docs'

/** Where the desktop app is downloaded. */
export const DOWNLOAD_URL = 'https://igni.sh/download'

export interface ResourceItem {
  label: string
  href: string
  icon: IconName
}

export const resourceItems: ResourceItem[] = [
  { label: 'Documentation', href: DOCS_URL, icon: 'book' },
  { label: 'Install the desktop app', href: DOWNLOAD_URL, icon: 'download' },
  { label: 'Self-hosting', href: `${DOCS_URL}/self-hosting-the-server`, icon: 'book' },
  { label: 'Connecting models', href: `${DOCS_URL}/inference-backends`, icon: 'plug' },
]
