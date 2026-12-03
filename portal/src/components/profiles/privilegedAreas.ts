/** What a privileged path is, in plain words, and what a profile's last build waits for. */

import type { NeededPrivilegedPath, VmProfile } from '../../types'

/** The areas of the server's dangerous set, most specific first: a path ending in `/` covers what lies under it. */
const AREAS: readonly (readonly [RegExp, string])[] = [
  [/^\/etc\/ssl\/private(\/|$)/, 'private keys'],
  [/^\/etc\/ssl(\/|$)|^\/usr\/local\/share\/ca-certificates(\/|$)/, 'trusted certificates'],
  [/^\/etc\/ld\.so\.(preload|conf)(\.d)?(\/|$)/, 'program loader'],
  [/^\/etc\/(profile|profile\.d|bash\.bashrc)(\/|$)/, 'login shell files'],
  [/^\/etc\/environment(\.d)?(\/|$)/, 'environment of every program'],
  [/^\/etc\/(pam\.d|security)(\/|$)/, 'sign-in rules'],
  [/^\/etc\/sudoers(\.d)?(\/|$)/, 'admin rights'],
  [/^\/etc\/apt\/apt\.conf\.d(\/|$)/, 'package manager settings'],
  [/^\/etc\/python3(\.\d+)?(\/|$)/, 'Python settings'],
]

/** "trusted certificates" for `/etc/ssl/certs/corp.pem`; "system files" for anything else. */
export function areaOf(path: string): string {
  return AREAS.find(([pattern]) => pattern.test(path))?.[1] ?? 'system files'
}

/** The paths the profile's last build was refused for that it does not list yet; empty when nothing waits. */
export function awaitingOf(profile: Pick<VmProfile, 'last_build'>): NeededPrivilegedPath[] {
  const build = profile.last_build
  if (!build || build.state !== 'failed' || build.refused !== 'R5') return []
  return build.awaiting_approval
}

/** The packages that own *paths*, each once, in order; the setup script for a path no package owns. */
export function packagesOf(paths: NeededPrivilegedPath[]): string[] {
  return [...new Set(paths.map((p) => p.package ?? 'the setup script'))]
}
