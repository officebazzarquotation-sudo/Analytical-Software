import { Info } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { daysBetween } from "@/domain/dates"
import { purchaseRules } from "@/domain/products/activity"
import type { TransactionReportType } from "@/domain/products/types"

export function DataFreshness({ scope }: { scope?: TransactionReportType }) {
  const { state: { coverage, coverageStart, imports }, date, today } = useDemo()
  const partialItems = !coverage.items && imports.find(run => run.reportType === "items" && run.reportedFrom && run.reportedTo)
  const cutoff = scope ? coverage[scope] : !coverage.items || coverage.invoice < coverage.items ? coverage.invoice : coverage.items
  const label = (type: TransactionReportType) => {
    const title = type === "invoice" ? "Invoice coverage" : "Item detail coverage"
    if (!coverage[type]) {
      if (type === "items" && partialItems && partialItems.workbook) return "Verified item lines are available from workbook imports. Complete item coverage is unconfirmed"
      if (type === "items" && partialItems) return "Item data from " + date(partialItems.reportedFrom ?? null) + " to " + date(partialItems.reportedTo ?? null) + " was partially matched"
      return title + " unavailable"
    }
    return coverageStart?.[type] ? title + " " + date(coverageStart[type]) + " to " + date(coverage[type]) : title + " through " + date(coverage[type])
  }
  const old = daysBetween(cutoff, today) > purchaseRules.freshnessDays
  return <p className={"feedback " + (old ? "freshness-warning" : "info")} role={old ? "status" : undefined}>
    <Info size={16} /><span>{old && <strong>Data freshness warning. </strong>}
    {scope ? label(scope) : label("invoice") + " · " + label("items")}.
    {old ? " Purchase estimates may be outdated. Inactivity is measured only through confirmed coverage." :
      partialItems && scope !== "invoice" ? " Product figures include verified lines only. Complete item coverage is not confirmed." :
        " Purchase timing uses confirmed coverage."}</span>
  </p>
}
