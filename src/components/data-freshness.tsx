import { Info } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { daysBetween } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { ReportType } from "@/domain/products/types"

export function DataFreshness({ scope }: { scope?: ReportType }) {
  const { state: { coverage }, date, today } = useDemo()
  const cutoff = scope ? coverage[scope] : coverage.invoice < coverage.items ? coverage.invoice : coverage.items
  const old = daysBetween(cutoff, today) > purchaseRules.freshnessDays
  return <p className={"feedback " + (old ? "freshness-warning" : "info")} role={old ? "status" : undefined}>
    <Info size={16} /><span>{old && <strong>Data freshness warning. </strong>}
    {scope ? (scope === "invoice" ? "Invoice coverage" : "Item detail coverage") + " through " + date(cutoff)
      : "Invoice coverage through " + date(coverage.invoice) + " · Item detail coverage through " + date(coverage.items)}.
    {old ? " Purchase estimates may be outdated. Inactivity is measured only through confirmed coverage." : " Purchase timing uses confirmed coverage."}</span>
  </p>
}
