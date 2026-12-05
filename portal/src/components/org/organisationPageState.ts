/** What opening an organisation's own page may carry: where it was opened from, so Escape goes back there. */
export interface OrganisationPageState {
  from?: string
  /** Opened by Rename: the name field takes focus. */
  rename?: boolean
}
