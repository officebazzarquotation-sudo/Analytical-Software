import { downloadCsv } from "@/utils/csv"
import type { ProductRateSummary, ProductTransaction } from "@/services/product-analytics"
import type { productReport } from "@/services/product-report"
import { activityRecommendation, purchaseWindow, type ProductActivityRow } from "./product-activity"

type Report = ReturnType<typeof productReport>
const comparisonHeaders = ["Previous Product Sales Value (INR)", "Difference (INR)", "Growth (%)", "Comparison Note"]
const comparisonFields = (row: Report["products"][number] | Report["categories"][number]) => [
  rupees(row.comparison.previous), rupees(row.comparison.difference), row.comparison.percentage ?? "", row.comparison.note,
]
const rupees = (paise: number | null) => paise === null ? "" : paise / 100

export function exportProductReport(report: Report, tab: "products" | "categories", compare: boolean) {
  const rows = tab === "products" ? [
    ["Product Name", "Category", "Purchasing Nature", "Quantity Sold", "Unit", "Product Sales Value (INR)",
      "Customers Purchased", "Purchase Occasions", "Last Sold Date", ...(compare ? comparisonHeaders : [])],
    ...report.products.map(row => [row.product.name, row.category.name, row.product.nature, row.quantity ?? "", row.product.unit ?? "",
      rupees(compare ? row.comparison.current : row.value), row.customers, row.occasions, row.last ?? "", ...(compare ? comparisonFields(row) : [])]),
  ] : [
    ["Category Name", "Distinct Products Sold", "Unique Purchasing Customers", "Product Sales Value (INR)",
      "Purchase Occasions", "Sales Contribution (%)", ...(compare ? comparisonHeaders : [])],
    ...report.categories.map(row => [row.category.name, row.products, row.customers, rupees(compare ? row.comparison.current : row.value),
      row.occasions, row.share * 100, ...(compare ? comparisonFields(row) : [])]),
  ]
  downloadCsv(tab === "products" ? "ob-product-sales.csv" : "ob-category-sales.csv", rows)
}

export function exportProductActivity(rows: ProductActivityRow[]) {
  downloadCsv("ob-purchase-activity.csv", [
    ["Customer Name", "Level", "Product or Category", "Last Purchase Date", "Typical Cycle (Days)", "Expected Purchase Window", "Activity Status", "Recommendation"],
    ...rows.map(row => [row.customer.name, row.scope, row.name, row.last ?? "", row.reliable ? row.cycle ?? "" : "",
      row.reliable && row.start ? purchaseWindow(row, value => value ?? "") : "", row.reliable ? row.status : "", activityRecommendation(row)]),
  ])
}

export function exportProductTransactions(rows: ProductTransaction[]) {
  downloadCsv("ob-product-transactions.csv", [
    ["Bill Date", "Bill Number", "Customer Name", "Quantity", "Unit", "Rate (INR)", "Product Amount (INR)"],
    ...rows.map(row => [row.date, row.item.invoiceBillNo, row.customer.name, row.item.quantity, row.product.unit ?? "",
      rupees(row.item.ratePaise), rupees(row.item.amountPaise)]),
  ])
}

export function exportProductRates(rows: ProductRateSummary[]) {
  downloadCsv("ob-product-rates.csv", [
    ["Product Name", "Category", "Unit", "Standard Rate (INR)", "MRP (INR)", "Last Billed Rate (INR)",
      "Last Billed Date", "Min Rate (INR)", "Max Rate (INR)", "Avg Rate (INR)",
      "Variance vs Standard (INR)", "Variance vs Standard (%)", "Discount vs MRP (%)",
      "Verified Lines", "Customers"],
    ...rows.map(row => [
      row.product.name,
      row.category.name,
      row.product.unit ?? "",
      rupees(row.standardRatePaise),
      rupees(row.mrpPaise),
      rupees(row.latestRatePaise),
      row.latestDate ?? "",
      rupees(row.minRatePaise),
      rupees(row.maxRatePaise),
      rupees(row.avgRatePaise),
      rupees(row.varianceVsStandardPaise),
      row.varianceVsStandardPct === null ? "" : Number(row.varianceVsStandardPct.toFixed(2)),
      row.discountVsMrpPct === null ? "" : Number(row.discountVsMrpPct.toFixed(2)),
      row.billedLines,
      row.customerCount,
    ]),
  ])
}
