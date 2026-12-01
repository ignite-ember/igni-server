/** Segmented tabs in the header row, each with its count (the app's "Marketplace 14 · Installed 3"). */

export interface HeaderTab<V extends string> {
  value: V
  label: string
  count?: number
}

export function HeaderTabs<V extends string>({ tabs, value, onChange, label }: { tabs: HeaderTab<V>[]; value: V; onChange: (v: V) => void; label: string }) {
  return (
    <div className="header-tabs" role="group" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.value} type="button" className="tab" aria-pressed={t.value === value} onClick={() => onChange(t.value)}>
          {t.label}
          {t.count !== undefined && <span className="count-pill">{t.count}</span>}
        </button>
      ))}
    </div>
  )
}
