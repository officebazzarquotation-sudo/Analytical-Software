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
  email?: string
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

export const FOLLOW_UP_OUTCOMES = [
  "Not Contacted",
  "No Response",
  "Customer Contacted",
  "Customer Busy",
  "Call Back Later",
  "No Current Requirement",
  "Requirement Received",
  "Quotation Requested",
  "Quotation Sent",
  "Order Expected",
  "Order Confirmed",
  "Complaint Received",
  "Complaint Resolved",
  "Not Interested",
  "Invalid Contact Number",
  "Business Closed",
  "Do Not Contact",
  "Other",
] as const
export type FollowUpOutcome = typeof FOLLOW_UP_OUTCOMES[number]

export const PROSPECT_REASONS = [
  "Product introduction",
  "Identify customer requirements",
  "New business enquiry",
  "Company introduction",
  "Product catalogue sharing",
  "Customer information verification",
] as const
export type ProspectReason = typeof PROSPECT_REASONS[number]

export const VERIFICATION_STATUSES = [
  "unverified",
  "verified",
  "invalid_contact",
  "business_closed",
  "do_not_contact",
] as const
export type VerificationStatus = typeof VERIFICATION_STATUSES[number]

export const PRIORITY_LEVELS = ["P1", "P2", "P3", "P4", "P5"] as const
export type PriorityLevel = typeof PRIORITY_LEVELS[number]

export const AVAILABILITY_STATUSES = ["available", "unavailable", "on_leave", "excluded"] as const
export type AvailabilityStatus = typeof AVAILABILITY_STATUSES[number]

export interface StaffAutomationMember {
  id: string
  name: string
  email: string
  role: "owner" | "staff"
  active: boolean
  dailyTaskTarget: number
  automationEnabled: boolean
  availabilityStatus: AvailabilityStatus
  allocationRecurring: number | null
  allocationReactivation: number | null
  allocationDevelopment: number | null
}

export interface AutoTaskRecord {
  id: string
  customerId: string
  status: typeof FOLLOW_UP_STATUSES[number]
  purchaseDate: string | null
  reasonIds: string[]
  latestEventId: string | null
  nextDate: string | null
  taskPurpose: string | null
  assignedUserId: string | null
  ownerUserId: string | null
  isTemporaryReassignment: boolean
  dueDate: string | null
  assignedDate: string | null
  originalDueDate: string | null
  carryForwardCount: number
  lastCarriedForwardDate: string | null
  priority: PriorityLevel | null
  category: string | null
  reasonSummary: string
  nextAction: string
  source: "manual" | "auto" | "import"
  completedAt: string | null
  completedByUserId: string | null
  updatedAt: string | null
}

export interface AutomationRunRecord {
  id: string
  runDateIst: string
  triggerType: "scheduled" | "manual" | "import_reassessment"
  initiatedByUserId: string | null
  initiatedByLabel: string
  status: "running" | "completed" | "partial" | "skipped" | "failed"
  startedAt: string
  finishedAt: string | null
  durationMs: number | null
  customersEvaluated: number
  eligibleTasks: number
  newTasksGenerated: number
  tasksCarriedForward: number
  tasksAssigned: number
  tasksSkipped: number
  staffBreakdown: Record<string, {
    userId: string
    name: string
    target: number
    carriedForward: number
    completedToday: number
    assignedNew: number
    remainingCapacity: number
    byCategory: Record<string, number>
  }>
  skipReasons: Record<string, number>
  errorMessage: string | null
}

export interface UserNotificationRecord {
  id: string
  recipientUserId: string
  kind: string
  title: string
  detail: string
  targetUrl: string
  readAt: string | null
  createdAt: string
}

export interface CustomerFollowUpMeta {
  customerId: string
  assignedTo: string | null
  assignedAt?: string | null
  assignedBy?: string | null
  ownerUserId?: string | null
  assignedUserId?: string | null
  ownerAssignedAt?: string | null
  priorityOverride: PriorityLevel | null
  verificationStatus: VerificationStatus
  verificationNotes: string
  prospectReason: ProspectReason | null
  contactSuspendedUntil: string | null
  autoFollowupDisabled: boolean
  updatedAt?: string | null
}

export interface OutcomeRule {
  mode: "none" | "working_days" | "calendar_days" | "customer_date" | "suspend_days" | "disable_auto"
  days?: number
  defaultStatus: typeof FOLLOW_UP_STATUSES[number]
  nextAction: string
  verificationStatus?: VerificationStatus
}

export interface FollowUpV2Config {
  dailyTarget: number
  allocationRecurring: number
  allocationReactivation: number
  allocationDevelopment: number
  repeatIntervalsDays: number[]
  defaultRepeatIntervalDays: number
  workingDays: number[]
  outcomeRules: Record<FollowUpOutcome, OutcomeRule>
  updatedAt?: string | null
  // V3 automation scheduling & toggles
  automationEnabled?: boolean
  executionTimeIst?: string
  holidays?: string[]
  autoAssignEnabled?: boolean
  autoCarryForwardEnabled?: boolean
  ownershipPreferenceEnabled?: boolean
  workloadBalancingEnabled?: boolean
  importReassessmentEnabled?: boolean
  lastSuccessfulRunAt?: string | null
  lastFailedRunAt?: string | null
  lastRunDateIst?: string | null
}

export interface FollowUpAuditEntry {
  id: number | string
  customerId: string | null
  actionType:
    | "follow_up_recorded"
    | "assignment_changed"
    | "priority_changed"
    | "verification_changed"
    | "status_changed"
    | "auto_generated"
    | "auto_resolved"
    | "config_changed"
    | "import_reassessment"
    | "suppression_changed"
  actorUserId?: string | null
  actorAccount: string
  followUpBy?: string | null
  details: Record<string, unknown>
  createdAt: string
}

export interface FollowUpInput {
  followUpBy: string
  communicationMethod: CommunicationMethod
  communicationMethods?: CommunicationMethod[]
  contactDate: string
  response: typeof RESPONSES[number]
  remarks: string
  nextDate: string
  status: typeof FOLLOW_UP_STATUSES[number]
  outcome?: FollowUpOutcome
  customerRequirements?: string
  nextTime?: string
  nextAction?: string
  priority?: PriorityLevel
}

export interface FollowUpEvent extends Omit<FollowUpInput, "followUpBy" | "communicationMethod"> {
  followUpBy?: string
  communicationMethod?: CommunicationMethod
  communicationMethods?: CommunicationMethod[]
  taskId?: string
  createdAt?: string
  id: string
  customerId: string
  purchaseDate: string | null
  reasonIds?: string[]
  authenticatedAccount?: string
  creditedUserId?: string
  previousStatus?: typeof FOLLOW_UP_STATUSES[number]
  systemGenerated?: boolean
}

export function eventCommunicationMethods(
  event?: Pick<FollowUpEvent, "communicationMethod" | "communicationMethods"> | null,
): CommunicationMethod[] {
  if (!event) return []
  const allowed = new Set<string>(COMMUNICATION_METHODS)
  const list = Array.isArray(event.communicationMethods)
    ? event.communicationMethods.filter((m): m is CommunicationMethod => allowed.has(m))
    : []
  if (list.length > 0) return [...new Set(list)]
  return event.communicationMethod && allowed.has(event.communicationMethod)
    ? [event.communicationMethod]
    : []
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
  customerMeta?: Record<string, CustomerFollowUpMeta>
  followUpV2Config?: FollowUpV2Config
  auditLog?: FollowUpAuditEntry[]
  staffMembers?: StaffAutomationMember[]
  autoTasks?: AutoTaskRecord[]
  automationRuns?: AutomationRunRecord[]
  userNotifications?: UserNotificationRecord[]
}
