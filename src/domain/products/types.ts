export const PURCHASING_NATURES = [
  "Recurring Consumable", "Usage-Based Consumable", "Recurring Service", "Replacement-Based",
  "Durable", "Requirement-Based", "Unclassified",
] as const

export type PurchasingNature = typeof PURCHASING_NATURES[number]
export const unclassifiedCategory = { id: "unclassified", name: "Unclassified" } as const

export interface ProductCategory { id: string; name: string }
export interface ProductRatesInput {
  standardRatePaise?: number | null
  mrpPaise?: number | null
}
export interface Product {
  id: string
  name: string
  normalizedName: string
  categoryId: string
  nature: PurchasingNature
  unit: string | null
  active: boolean
  standardRatePaise?: number | null
  mrpPaise?: number | null
  rateUpdatedAt?: string | null
}

export interface InvoiceItem {
  id: string
  invoiceBillNo: string
  productId: string
  quantity: number
  ratePaise: number
  amountPaise: number
  source: { billNoA: string; billNoC: string; ri: string; row: number; batch: string; billDate?: string; sheet?: number }
}

export const REPORT_TYPES = { invoice: "Invoice Report", items: "Partywise/Itemwise Detail Report", mobiles: "Customer Mobile Numbers" } as const
export type ReportType = keyof typeof REPORT_TYPES
export type TransactionReportType = Exclude<ReportType, "mobiles">

export const REASONS = [
  "Repeat Purchase", "Customer Recovery", "Sales Decline", "Product Requirement", "Category Requirement", "New Sales Opportunity",
] as const

export interface FollowUpReason { id: string; kind: typeof REASONS[number]; detail: string }
