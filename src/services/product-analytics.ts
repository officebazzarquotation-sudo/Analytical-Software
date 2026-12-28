import { addDays, subtractMonths } from "../domain/dates"
import { rateVariance } from "../domain/products/rates"
import { unclassifiedCategory } from "../domain/products/types"
import { isRecurring, purchaseActivity, purchaseRules } from "../domain/products/activity"
import type { FollowUpReason, Product, ProductCategory } from "../domain/products/types"
import type { DemoState } from "../domain/types"
import { groupBy } from "../utils/group-by"

export function productTransactions(state: DemoState) {
  const invoices = new Map(state.invoices.map(invoice => [invoice.source.billNo, invoice]))
  const customers = new Map(state.customers.map(customer => [customer.id, customer]))
  const products = new Map(state.products.map(product => [product.id, product]))
  const categories = new Map(state.categories.map(category => [category.id, category]))
  const seen = new Set<string>()
  return state.invoiceItems.flatMap(item => {
    if (seen.has(item.id)) return []
    const invoice = invoices.get(item.invoiceBillNo)
    const product = products.get(item.productId)
    const customer = invoice && customers.get(invoice.customerId)
    if (!customer || !product || !invoice) return []
    seen.add(item.id)
    const category = categories.get(product.categoryId) ?? unclassifiedCategory
    return [{ item, product, customer, category, invoice, date: invoice.source.billDate }]
  })
}

export type ProductTransaction = ReturnType<typeof productTransactions>[number]

export function productFilters(rows: ProductTransaction[], category: string, product: string, customer: string) {
  const name = product.trim().toLowerCase()
  const account = customer.trim().toLowerCase()
  return rows.filter(row => (!category || row.category.id === category) &&
    row.product.normalizedName.includes(name) && row.customer.name.toLowerCase().includes(account))
}

function value(rows: ProductTransaction[]) {
  return rows.reduce((sum, row) => sum + row.item.amountPaise, 0)
}

function occasions(rows: ProductTransaction[]) {
  return new Set(rows.map(row => row.customer.id + ":" + row.date)).size
}

export function productTotals(rows: ProductTransaction[]) {
  return {
    value: value(rows), customers: new Set(rows.map(row => row.customer.id)).size,
    products: new Set(rows.map(row => row.product.id)).size, categories: new Set(rows.map(row => row.category.id)).size,
    occasions: occasions(rows), last: rows.reduce<string | null>((last, row) => !last || row.date > last ? row.date : last, null),
  }
}

// The demo model has one verified unit per product and no per-line unit field.
export function productQuantity(rows: ProductTransaction[], product: Product) {
  if (!product.unit || rows.some(row => row.product.id !== product.id)) return null
  return rows.reduce((sum, row) => sum + row.item.quantity, 0)
}

export function productSummaries(rows: ProductTransaction[], previous: ProductTransaction[] = []) {
  const products = groupBy([...rows, ...previous], row => row.product.id)
  const sold = groupBy(rows, row => row.product.id)
  return [...products].map(([id, entries]) => {
    const sales = sold.get(id) ?? []
    return { ...productTotals(sales), product: entries[0].product, category: entries[0].category,
      quantity: productQuantity(sales, entries[0].product),
      repeat: [...groupBy(sales, row => row.customer.id).values()].some(orders => occasions(orders) > 1),
    }
  }).sort((a, b) => b.value - a.value)
}

export function categorySummaries(rows: ProductTransaction[], previous: ProductTransaction[] = []) {
  const total = value(rows)
  const sold = groupBy(rows, row => row.category.id)
  return [...groupBy([...rows, ...previous], row => row.category.id)].map(([id, entries]) => {
    const totals = productTotals(sold.get(id) ?? [])
    return { ...totals, category: entries[0].category, share: total ? totals.value / total : 0 }
  }).sort((a, b) => b.value - a.value)
}

export interface ProductRateSummary {
  product: Product
  category: ProductCategory
  standardRatePaise: number | null
  mrpPaise: number | null
  billedLines: number
  customerCount: number
  totalQuantity: number
  latestRatePaise: number | null
  latestDate: string | null
  latestBillNo: string | null
  previousRatePaise: number | null
  minRatePaise: number | null
  maxRatePaise: number | null
  avgRatePaise: number | null
  rateChanged: boolean
  rateChangePaise: number | null
  rateChangePct: number | null
  varianceVsStandardPaise: number | null
  varianceVsStandardPct: number | null
  discountVsMrpPct: number | null
  history: ProductTransaction[]
}

export function productRateSummaries(
  masterProducts: Product[],
  rows: ProductTransaction[],
  categories: ProductCategory[],
  includeUnsold = true,
): ProductRateSummary[] {
  const categoryMap = new Map(categories.map(category => [category.id, category]))
  const byProduct = groupBy(rows, row => row.product.id)
  const productIds = includeUnsold
    ? masterProducts
    : masterProducts.filter(product => byProduct.has(product.id))

  return productIds.map(product => {
    const entries = [...(byProduct.get(product.id) ?? [])].sort((a, b) =>
      b.date.localeCompare(a.date) ||
      b.item.invoiceBillNo.localeCompare(a.item.invoiceBillNo) ||
      b.item.source.row - a.item.source.row,
    )
    const pricedEntries = entries.filter(entry => entry.item.ratePaise > 0)
    const latestEntry = pricedEntries[0] ?? null
    const previousDifferent = latestEntry
      ? pricedEntries.find(entry => entry.item.ratePaise !== latestEntry.item.ratePaise) ?? null
      : null
    const rates = pricedEntries.map(entry => entry.item.ratePaise)
    const minRatePaise = rates.length ? Math.min(...rates) : null
    const maxRatePaise = rates.length ? Math.max(...rates) : null
    const weightedQty = pricedEntries.reduce((sum, entry) => sum + (entry.item.quantity > 0 ? entry.item.quantity : 0), 0)
    const weightedAmount = pricedEntries.reduce((sum, entry) => sum + (entry.item.quantity > 0 ? entry.item.amountPaise : 0), 0)
    const avgRatePaise = pricedEntries.length
      ? weightedQty > 0
        ? Math.round(weightedAmount / weightedQty)
        : Math.round(rates.reduce((sum, rate) => sum + rate, 0) / rates.length)
      : null
    const latestRatePaise = latestEntry ? latestEntry.item.ratePaise : null
    const previousRatePaise = previousDifferent ? previousDifferent.item.ratePaise : null
    const rateChange = rateVariance(latestRatePaise, previousRatePaise)
    const standardRatePaise = product.standardRatePaise ?? null
    const mrpPaise = product.mrpPaise ?? null
    const vsStandard = rateVariance(latestRatePaise, standardRatePaise)
    const discountVsMrpPct = mrpPaise != null && mrpPaise > 0 && latestRatePaise != null
      ? ((mrpPaise - latestRatePaise) / mrpPaise) * 100
      : null
    return {
      product,
      category: categoryMap.get(product.categoryId) ?? unclassifiedCategory,
      standardRatePaise,
      mrpPaise,
      billedLines: entries.length,
      customerCount: new Set(entries.map(entry => entry.customer.id)).size,
      totalQuantity: entries.reduce((sum, entry) => sum + entry.item.quantity, 0),
      latestRatePaise,
      latestDate: latestEntry ? latestEntry.date : null,
      latestBillNo: latestEntry ? latestEntry.item.invoiceBillNo : null,
      previousRatePaise,
      minRatePaise,
      maxRatePaise,
      avgRatePaise,
      rateChanged: minRatePaise !== null && maxRatePaise !== null && minRatePaise !== maxRatePaise,
      rateChangePaise: rateChange.differencePaise,
      rateChangePct: rateChange.percentage,
      varianceVsStandardPaise: vsStandard.differencePaise,
      varianceVsStandardPct: vsStandard.percentage,
      discountVsMrpPct,
      history: entries,
    }
  }).sort((a, b) =>
    Number(b.billedLines > 0) - Number(a.billedLines > 0) ||
    Number(b.standardRatePaise !== null || b.mrpPaise !== null) - Number(a.standardRatePaise !== null || a.mrpPaise !== null) ||
    a.product.name.localeCompare(b.product.name),
  )
}

export function customerPurchaseActivity(rows: ProductTransaction[], coverage: string, today: string) {
  const known = rows.filter(row => row.date <= today)
  const a = [...groupBy(known, row => row.product.id)].map(([id, entries]) => {
    const { product } = entries[0]
    return { id, name: product.name, scope: "Product" as const, entries, ...purchaseActivity(entries.map(row => row.date), coverage, today, product.nature) }
  })
  const b = [...groupBy(known, row => row.category.id)].map(([id, entries]) => {
    const { category } = entries[0]
    const recurring = entries.filter(row => isRecurring(row.product.nature))
    const useRecurring = new Set(recurring.map(row => row.date)).size >= 3 || recurring.length === entries.length
    const dates = (useRecurring ? recurring : entries).map(row => row.date)
    const nature = useRecurring ? "Recurring Consumable" : entries.every(row => row.product.nature === "Durable") ? "Durable" : "Requirement-Based"
    const activity = purchaseActivity(dates, coverage, today, nature)
    if (!coverage) return { id, name: category.name, scope: "Category" as const, entries, ...activity, decline: false }
    // A category growth signal only uses verified, equal-length time windows.
    const comparisonEnd = addDays(coverage, 1)
    const start = addDays(comparisonEnd, -90)
    const priorStart = addDays(start, -90)
    const previous = entries.filter(row => row.date >= priorStart && row.date < start)
    const current = entries.filter(row => row.date >= start && row.date < comparisonEnd)
    const priorValue = value(previous)
    const decline = useRecurring && occasions(previous) >= 2 && priorValue > 0 &&
      value(current) <= priorValue * (1 - purchaseRules.declineFraction) &&
      !entries.some(row => row.date > today || row.date > coverage)
    return { id, name: category.name, scope: "Category" as const, entries, ...activity, decline }
  })
  return [...b, ...a]
}

export type ScopedActivity = ReturnType<typeof customerPurchaseActivity>[number]

export function productFollowUpReasons(activities: ScopedActivity[], coverage: string): FollowUpReason[] {
  if (!coverage) return []
  const reasons: FollowUpReason[] = []
  for (const row of activities) {
    if (row.overdue || row.review) reasons.push({
      id: row.scope + ":" + row.id + ":" + row.last,
      kind: row.scope === "Product" ? "Product Requirement" : "Category Requirement",
      detail: row.name + (row.overdue ? " is beyond its usual purchase window." : " may warrant a relationship review."),
    })
    if (row.scope === "Category" && row.decline) reasons.push({
      id: "decline:" + row.id + ":" + coverage,
      kind: "Sales Decline", detail: row.name + " sales fell at least 25% across the two covered 90-day periods.",
    })
  }
  // An observed printer purchase gives a basis for a compatibility discussion.
  const printer = activities.find(row => row.scope === "Category" && row.id === "printers" &&
    row.last && row.last >= subtractMonths(coverage, 3))
  if (printer && !activities.some(row => row.scope === "Category" && ["cartridges", "refills"].includes(row.id))) {
    reasons.push({ id: "opportunity:printer:" + printer.last, kind: "New Sales Opportunity",
      detail: "Ask about compatible printer supplies. No cartridge or refill purchase is recorded." })
  }
  return reasons
}
