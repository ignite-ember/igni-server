/** Home's header tabs: which a role gets, their labels, and a link to each. */

export const HOME_TABS = ['overview', 'usage', 'people', 'cloud', 'licence', 'server'] as const
export type HomeTab = (typeof HOME_TABS)[number]

export const LABELS: Record<HomeTab, string> = {
  overview: 'Overview',
  usage: 'Usage',
  people: 'People & access',
  cloud: 'Cloud & models',
  licence: 'Extensions & licence',
  server: 'Server',
}

/** The tabs a role gets: a member has their own two, a super admin adds the licence and the server. */
export function homeTabsFor(isAdmin: boolean, isSuper: boolean): HomeTab[] {
  if (!isAdmin) return ['overview', 'usage']
  return isSuper ? [...HOME_TABS] : ['overview', 'usage', 'people', 'cloud']
}

export const tabLink = (tab: HomeTab) => `/dashboard?tab=${tab}`
