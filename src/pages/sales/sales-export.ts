import { amountLabels, calculateAmounts } from "@/domain/financial/invoices"
import type { AmountType } from "@/domain/types"
import { recordedAmount, type Coverage, type SalesAnalysis, type SalesComparison } from "@/services/sales-analysis"
import { downloadCsv } from "@/utils/csv"
import { amountKeys, amountHeaders, comparisonLabels, customerComparisonKeys, monthlyComparisonKeys } from "./sales-tables"

export type SalesTab = "monthly" | "customers" | "groups" | "invoices"
const reportNames = { monthly: "monthly-sales", customers: "customer-sales", groups: "group-sales", invoices: "invoice-register" }
const amountHeader = amountHeaders.map(label => label + " (INR)")
const countHeaders = ["Invoice Count", "Unique Customer Count"]
const csvMoney = (value: number | null) => value === null ? "" : value / 100

function comparisonValues(keys: readonly (keyof typeof comparisonLabels)[], comparison?: SalesComparison) {
  return [...keys.map(key => key === "percentage" ? comparison?.percentage ?? "" : csvMoney(comparison?.[key] ?? null)),
    comparison?.note ?? ""]
}

export function exportSales(report: SalesAnalysis, tab: SalesTab, amount: AmountType,
  date: (day: string | null) => string, compare = false, matrix = false) {
  const { months, totals, coverage, range } = report
  const filename = "ob-" + reportNames[tab] + (matrix ? "-monthly" : "") + "-" + range.from + "_to_" + range.to + "-" + amount + ".csv"
  const money = (row: typeof totals, status: Coverage, key: AmountType) => csvMoney(recordedAmount(row[key], status, row.invoiceCount))
  const amounts = (row: typeof totals, status: Coverage) => amountKeys.map(key => money(row, status, key))
  const counts = (row: typeof totals, status: Coverage) => [recordedAmount(row.invoiceCount, status, row.invoiceCount) ?? "",
    recordedAmount(row.customerCount, status, row.invoiceCount) ?? ""]
  const totalHeader = "Total " + amountLabels[amount] + " (INR)"
  const monthHeaders = months.map(month => month.label + " (INR)")
  const monthTotals = months.map(month => money(month, month.coverage, amount))

  if (tab === "monthly") {
    downloadCsv(filename, [
      ["Month", ...amountHeader, ...countHeaders, "Coverage", ...(compare ? [...monthlyComparisonKeys.map(key => comparisonLabels[key]), "Comparison note"] : [])],
      ...months.map(row => [row.label, ...amounts(row, row.coverage), ...counts(row, row.coverage), row.coverage,
        ...(compare ? comparisonValues(monthlyComparisonKeys, row.comparison) : [])]),
      ["Total", ...amounts(totals, coverage), ...counts(totals, coverage), coverage, ...(compare ? comparisonValues(monthlyComparisonKeys) : [])],
    ])
  } else if (tab === "customers") {
    downloadCsv(filename, [
      ["Customer Name", totalHeader, ...monthHeaders, "Invoice Count", "Last Purchase Date", "Coverage",
        ...(compare ? [...customerComparisonKeys.map(key => comparisonLabels[key]), "Comparison note"] : [])],
      ...report.accounts.map(row => [row.name, money(row, coverage, amount), ...row.amounts.map((entry, i) => money(entry, months[i].coverage, amount)),
        counts(row, coverage)[0], row.last ? date(row.last) : "", coverage, ...(compare ? comparisonValues(customerComparisonKeys, row.comparison) : [])]),
      ["Grand Total", money(totals, coverage, amount), ...monthTotals, counts(totals, coverage)[0], "", coverage,
        ...(compare ? comparisonValues(customerComparisonKeys) : [])],
    ])
  } else if (tab === "groups" && matrix) {
    downloadCsv(filename, [
      ["Customer Group", ...monthHeaders, totalHeader, "Coverage"],
      ...report.matrix.map(row => [row.group, ...row.amounts.map((entry, i) => money(entry, months[i].coverage, amount)), money(row, coverage, amount), coverage]),
      ["Grand Total", ...monthTotals, money(totals, coverage, amount), coverage],
    ])
  } else if (tab === "groups") {
    downloadCsv(filename, [
      ["Customer Group", ...amountHeader, ...countHeaders, "Share of " + amountLabels[amount] + " (%)", "Coverage"],
      ...report.groups.map(row => [row.group, ...amounts(row, coverage), ...counts(row, coverage),
        money(row, coverage, amount) === "" ? "" : report.share(row[amount]) ?? "", coverage]),
      ["Grand Total", ...amounts(totals, coverage), ...counts(totals, coverage), report.share(totals[amount]) ?? "", coverage],
    ])
  } else {
    const ordered = [amount, ...amountKeys.filter(key => key !== amount)]
    downloadCsv(filename, [
      ["Bill Date", "Bill No", "PO Number", "Customer Name", ...ordered.map(key => amountLabels[key] + " Amount (INR)")],
      ...report.invoices.map(({ source }) => {
        const values = calculateAmounts(source)
        return [date(source.billDate), source.billNo, source.poNo, source.partyName, ...ordered.map(key => values[key] / 100)]
      }),
    ])
  }
}
