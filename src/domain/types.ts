import type { InvoiceItem, Product, ProductCategory, ReportType, TransactionReportType } from "./products/types"
import type { WorkbookPreview } from "../services/workbook-types"

export const GROUPS = ["A–D", "E–J", "K–R", "S–Z", "Other"] as const
export type CustomerGroup = typeof GROUPS[number]
export type AmountType = "gross" | "gst" | "net"
export type DateFormat = "DD/MM/YYYY" | "DD MMM YYYY" | "YYYY-MM-DD"

export interface Customer {
  id: string
  name: string
  city: string
  mobileNumbers?: string[]
}

export interface InvoiceSource {
  poNo: string
  billDate: string
  poDate: string
  rawPoDate?: string
  billNo: string
  cd: string
  partyName: string
  cityName: string
  partyGstinNo: string
  gstAssessableAmount: number
  stateTaxAmount: number | null
  centralTaxAmount: number | null
  integratedTaxAmount: number | null
  cessAmount: number
  billAmount: number
}

export interface Invoice {
  customerId: string
  source: InvoiceSource
  importBatch?: string
}

export const RESPONSES = [
  "No response", "Sufficient stock", "Requirement expected", "Quotation required",
  "Order expected", "No requirement", "Other",
  "Quotation sent", "Wrong number", "Awaiting response", "Complaint",
] as const

export const FOLLOW_UP_PEOPLE = ["Sowmiya", "Divya", "Shinaz", "Rifya"] as const
export const COMMUNICATION_METHODS = ["Phone Call", "WhatsApp", "Email"] as const
export type CommunicationMethod = typeof COMMUNICATION_METHODS[number]

export const FOLLOW_UP_STATUSES = ["Pending", "Contacted", "Scheduled", "Completed"] as const

export interface FollowUpInput {
  followUpBy: string
  communicationMethod: CommunicationMethod
  contactDate: string
  response: typeof RESPONSES[number]
  remarks: string
  nextDate: string
  status: typeof FOLLOW_UP_STATUSES[number]
}

export interface FollowUpEvent extends Omit<FollowUpInput, "followUpBy" | "communicationMethod"> {
  followUpBy?: string
  communicationMethod?: CommunicationMethod
  taskId?: string
  createdAt?: string
  id: string
  customerId: string
  purchaseDate: string | null
  reasonIds?: string[]
}

export interface Settings {
  financialYear: number
  amountType: AmountType
  dateFormat: DateFormat
  theme: "light" | "dark"
  companyName: string
}

export interface ImportRecord {
  id: string
  fileName: string
  importedAt: string
  added: number
  duplicates: number
  rejected: number
  reportType: ReportType
  total?: number
  unmatched?: number
  review?: number
  replacements?: number
  coverageThrough?: string
  reportedFrom?: string
  reportedTo?: string
  latestTransaction?: string
  duplicateRefs?: string[]
  workbook?: Pick<WorkbookPreview, "sheets" | "skipped" | "ranges" | "issues"> & {
    ignored: number
    status: "Completed" | "Partially accepted"
  }
}

export interface ImportDeletion {
  record: ImportRecord
  deletedAt: string
  removed: number
  shared: number
  dependent: number
  backup: string
}

export interface ImportDeletionPreview {
  revision: string
  eligible: number
  shared: number
  dependent: number
  blocked?: string
}

export interface DemoState {
  version: 2
  mode?: "live"
  coverageStart?: Partial<Record<TransactionReportType, string>>
  customers: Customer[]
  invoices: Invoice[]
  followUps: FollowUpEvent[]
  imports: ImportRecord[]
  deletedImports?: ImportDeletion[]
  readNotifications: string[]
  settings: Settings
  invoiceItems: InvoiceItem[]
  products: Product[]
  categories: ProductCategory[]
  coverage: Record<TransactionReportType, string>
}
