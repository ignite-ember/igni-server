/** The tabs a profile's settings are split into, in order. */
export const PROFILE_SETTINGS_TABS = ['general', 'behaviour', 'packages', 'privileged'] as const
export type ProfileSettingsTab = (typeof PROFILE_SETTINGS_TABS)[number]
