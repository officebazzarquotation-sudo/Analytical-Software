import { ArrowDownUp, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"
import { Button } from "./ui/button"

export function PageHeader({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <header className="page-heading">
    <div><h1>{title}</h1><p>{description}</p></div>
    {actions}
  </header>
}

export function Panel({ title, description, action, children, className = "" }: {
  title: string; description?: string; action?: ReactNode; children: ReactNode; className?: string
}) {
  return <section className={"panel " + className}>
    <div className="panel-heading">
      <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      {action}
    </div>
    {children}
  </section>
}

export function Empty({ title = "No results", detail = "Try adjusting the current filters." }: { title?: string; detail?: string }) {
  return <div className="empty"><strong>{title}</strong><p>{detail}</p></div>
}

const statusColors: Record<string, string> = {
  Active: "green", Inactive: "amber", Lapsed: "red", Pending: "amber", Contacted: "blue",
  Scheduled: "blue", Completed: "green", "Insufficient data": "gray", Ready: "green",
  Duplicate: "amber", Invalid: "red", Rejected: "red", Unmatched: "amber", "Requires review": "amber", "On track": "green", "Purchase expected": "blue",
  "Follow-up required": "amber", "Review suggested": "blue",
}

export function Status({ children }: { children: string }) {
  return <span className={"status status-" + (statusColors[children] ?? "gray")}><i aria-hidden="true" />{children}</span>
}

export function Field({ label, children, error }: { label: string; children: ReactNode; error?: string }) {
  return <label className="field">
    <span>{label}</span>
    {children}
    {error && <span className="field-error">{error}</span>}
  </label>
}

export function Select({ children, ...props }: ComponentProps<"select">) {
  return <span className="select-wrap">
    <select className="control" {...props}>{children}</select>
    <ChevronDown aria-hidden="true" size={14} />
  </span>
}

export function SearchField({ value, onChange, label = "Search customers" }: {
  value: string; onChange: (value: string) => void; label?: string
}) {
  return <div className="search-control">
    <Search size={16} aria-hidden="true"/>
    <input className="control" type="search" value={value} aria-label={label} placeholder={label + "…"} onChange={e => onChange(e.target.value)} />
  </div>
}

export function Pagination({ count, index, size, onPrev, onNext }: {
  count: number; index: number; size: number; onPrev: () => void; onNext: () => void
}) {
  const start = count ? index * size + 1 : 0
  const end = Math.min(count, (index + 1) * size)
  return <div className="table-footer">
    <span>{start}–{end} of {count}</span>
    <div className="inline-actions">
      <Button type="button" size="icon-sm" variant="outline" aria-label="Previous page" disabled={index === 0} onClick={onPrev}><ChevronLeft /></Button>
      <Button type="button" size="icon-sm" variant="outline" aria-label="Next page" disabled={end >= count} onClick={onNext}><ChevronRight /></Button>
    </div>
  </div>
}

export function SortIcon() {
  return <ArrowDownUp size={12} className="sort-icon" aria-hidden="true" />
}
