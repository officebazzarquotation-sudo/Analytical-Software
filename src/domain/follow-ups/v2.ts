import { addDays, daysBetween, financialYear, fyLabel, toDay } from "../dates"
import { calculateAmounts } from "../financial/invoices"
import {
  FOLLOW_UP_OUTCOMES,
  PROSPECT_REASONS,
  type CustomerFollowUpMeta,
  type DemoState,
  type FollowUpEvent,
  type FollowUpOutcome,
  type FollowUpV2Config,
  type OutcomeRule,
  type PriorityLevel,
  type ProspectReason,
  type RESPONSES,
  type VerificationStatus,
} from "../types"
import type { CustomerOverview } from "../../services/selectors"
import type { OperationalTab } from "./workflow"

export type CustomerResponse = typeof RESPONSES[number]

export type CustomerSegment =
  | "current-fy-overdue"
  | "reactivation"
  | "repeat-dev"
  | "new-business"
  | "grace-period"
  | "active"

export type MajorCategory =
  | "Recurring Purchase Follow-up"
  | "Repeat Purchase Development"
  | "New Business Development"
  | "Active Customer Monitoring"

export type RepeatSubCategory = "one-time" | "two-date" | null

export const CUSTOMER_SEGMENTS: ReadonlyArray<{
  key: CustomerSegment
  label: string
  shortLabel: string
  majorCategory: MajorCategory
  description: string
}> = [
  {
    key: "current-fy-overdue",
    label: "Current FY Overdue",
    shortLabel: "Current FY",
    majorCategory: "Recurring Purchase Follow-up",
    description: "3+ purchase dates, past 7-day grace period, purchased in current FY.",
  },
  {
    key: "reactivation",
    label: "Customer Reactivation",
    shortLabel: "Reactivation",
    majorCategory: "Recurring Purchase Follow-up",
    description: "3+ purchase dates, past 7-day grace period, last purchased in a previous FY.",
  },
  {
    key: "repeat-dev",
    label: "Repeat Purchase Development",
    shortLabel: "Repeat Dev",
    majorCategory: "Repeat Purchase Development",
    description: "Customers with 1 or 2 distinct purchase dates for repeat conversion.",
  },
  {
    key: "new-business",
    label: "New Business Development",
    shortLabel: "New Business",
    majorCategory: "New Business Development",
    description: "Contacts without recorded invoices (verify before campaign outreach).",
  },
  {
    key: "grace-period",
    label: "Grace Period",
    shortLabel: "Grace Period",
    majorCategory: "Active Customer Monitoring",
    description: "Recurring customers within the fixed 7-calendar-day grace period.",
  },
  {
    key: "active",
    label: "Active Customers",
    shortLabel: "Active",
    majorCategory: "Active Customer Monitoring",
    description: "Active recurring customers whose expected purchase date has not arrived.",
  },
] as const

export const SEGMENT_LABELS: Record<CustomerSegment, string> = Object.fromEntries(
  CUSTOMER_SEGMENTS.map(s => [s.key, s.label]),
) as Record<CustomerSegment, string>

export const PRIORITY_LABELS: Record<PriorityLevel, string> = {
  P1: "P1 – Urgent",
  P2: "P2 – High",
  P3: "P3 – Medium",
  P4: "P4 – Normal",
  P5: "P5 – Development",
}

export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  unverified: "Unverified",
  verified: "Verified Prospect",
  invalid_contact: "Invalid Contact",
  business_closed: "Business Closed",
  do_not_contact: "Do Not Contact",
}

export const OUTCOME_GROUPS: ReadonlyArray<readonly [string, readonly FollowUpOutcome[]]> = [
  ["Contact Attempt", ["Not Contacted", "No Response", "Customer Contacted", "Customer Busy", "Call Back Later"]],
  ["Requirements", ["No Current Requirement", "Requirement Received"]],
  ["Quotation & Order", ["Quotation Requested", "Quotation Sent", "Order Expected", "Order Confirmed"]],
  ["Complaints", ["Complaint Received", "Complaint Resolved"]],
  ["Account Status", ["Not Interested", "Invalid Contact Number", "Business Closed", "Do Not Contact", "Other"]],
] as const

export const DEFAULT_OUTCOME_RULES: Record<FollowUpOutcome, OutcomeRule> = {
  "Not Contacted": { mode: "none", defaultStatus: "Pending", nextAction: "Contact customer" },
  "No Response": { mode: "working_days", days: 2, defaultStatus: "Scheduled", nextAction: "Retry contact after 2 working days" },
  "Customer Contacted": { mode: "none", defaultStatus: "Contacted", nextAction: "Continue follow-up" },
  "Customer Busy": { mode: "working_days", days: 1, defaultStatus: "Scheduled", nextAction: "Retry contact after 1 working day" },
  "Call Back Later": { mode: "customer_date", defaultStatus: "Scheduled", nextAction: "Call back on requested date" },
  "No Current Requirement": { mode: "calendar_days", days: 30, defaultStatus: "Scheduled", nextAction: "Follow up after 30 days" },
  "Requirement Received": { mode: "none", defaultStatus: "Contacted", nextAction: "Move to In Progress & process requirement" },
  "Quotation Requested": { mode: "none", defaultStatus: "Contacted", nextAction: "Prepare & send quotation" },
  "Quotation Sent": { mode: "working_days", days: 3, defaultStatus: "Scheduled", nextAction: "Follow up quotation after 3 working days" },
  "Order Expected": { mode: "calendar_days", days: 7, defaultStatus: "Scheduled", nextAction: "Confirm order in 7 days" },
  "Order Confirmed": { mode: "none", defaultStatus: "Completed", nextAction: "Complete task & track invoice confirmation" },
  "Complaint Received": { mode: "none", defaultStatus: "Contacted", nextAction: "Resolve customer complaint" },
  "Complaint Resolved": { mode: "none", defaultStatus: "Completed", nextAction: "Complete complaint task" },
  "Not Interested": { mode: "suspend_days", days: 90, defaultStatus: "Completed", nextAction: "Suspend marketing follow-up for 90 days" },
  "Invalid Contact Number": { mode: "none", defaultStatus: "Contacted", nextAction: "Move to contact verification", verificationStatus: "invalid_contact" },
  "Business Closed": { mode: "disable_auto", defaultStatus: "Completed", nextAction: "Disable automatic follow-up", verificationStatus: "business_closed" },
  "Do Not Contact": { mode: "disable_auto", defaultStatus: "Completed", nextAction: "Suppress marketing follow-ups until reversed", verificationStatus: "do_not_contact" },
  "Other": { mode: "none", defaultStatus: "Contacted", nextAction: "Continue follow-up" },
}

export const DEFAULT_V2_CONFIG: FollowUpV2Config = {
  dailyTarget: 20,
  allocationRecurring: 10,
  allocationReactivation: 5,
  allocationDevelopment: 5,
  repeatIntervalsDays: [30, 60, 90, 180],
  defaultRepeatIntervalDays: 30,
  workingDays: [1, 2, 3, 4, 5, 6], // Monday–Saturday
  outcomeRules: DEFAULT_OUTCOME_RULES,
}

export function normalizeV2Config(raw?: Partial<FollowUpV2Config> | null): FollowUpV2Config {
  const rules: Record<FollowUpOutcome, OutcomeRule> = { ...DEFAULT_OUTCOME_RULES }
  if (raw?.outcomeRules && typeof raw.outcomeRules === "object") {
    for (const outcome of FOLLOW_UP_OUTCOMES) {
      const override = raw.outcomeRules[outcome]
      if (override && typeof override === "object") {
        rules[outcome] = { ...DEFAULT_OUTCOME_RULES[outcome], ...override }
      }
    }
  }
  const intervals = Array.isArray(raw?.repeatIntervalsDays)
    ? [...new Set(raw.repeatIntervalsDays.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 365))].sort((a, b) => a - b)
    : DEFAULT_V2_CONFIG.repeatIntervalsDays
  const workingDays = Array.isArray(raw?.workingDays)
    ? [...new Set(raw.workingDays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b)
    : DEFAULT_V2_CONFIG.workingDays
  return {
    dailyTarget: clampInt(raw?.dailyTarget, 20, 1, 500),
    allocationRecurring: clampInt(raw?.allocationRecurring, 10, 0, 500),
    allocationReactivation: clampInt(raw?.allocationReactivation, 5, 0, 500),
    allocationDevelopment: clampInt(raw?.allocationDevelopment, 5, 0, 500),
    repeatIntervalsDays: intervals.length ? intervals : DEFAULT_V2_CONFIG.repeatIntervalsDays,
    defaultRepeatIntervalDays: clampInt(raw?.defaultRepeatIntervalDays, intervals[0] ?? 30, 1, 365),
    workingDays: workingDays.length ? workingDays : DEFAULT_V2_CONFIG.workingDays,
    outcomeRules: rules,
    updatedAt: raw?.updatedAt ?? null,
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function mapOutcomeToLegacyResponse(outcome: FollowUpOutcome): CustomerResponse {
  switch (outcome) {
    case "No Response":
    case "Not Contacted":
      return "No response"
    case "Customer Busy":
    case "Call Back Later":
    case "Customer Contacted":
      return "Awaiting response"
    case "No Current Requirement":
    case "Not Interested":
    case "Business Closed":
    case "Do Not Contact":
      return "No requirement"
    case "Requirement Received":
      return "Requirement expected"
    case "Quotation Requested":
      return "Quotation required"
    case "Quotation Sent":
      return "Quotation sent"
    case "Order Expected":
    case "Order Confirmed":
      return "Order expected"
    case "Complaint Received":
    case "Complaint Resolved":
      return "Complaint"
    case "Invalid Contact Number":
      return "Wrong number"
    case "Other":
    default:
      return "Other"
  }
}

export function mapLegacyResponseToOutcome(response: CustomerResponse): FollowUpOutcome {
  switch (response) {
    case "No response": return "No Response"
    case "Awaiting response": return "Call Back Later"
    case "Sufficient stock": return "No Current Requirement"
    case "Requirement expected": return "Requirement Received"
    case "Quotation required": return "Quotation Requested"
    case "Quotation sent": return "Quotation Sent"
    case "Order expected": return "Order Expected"
    case "No requirement": return "No Current Requirement"
    case "Complaint": return "Complaint Received"
    case "Wrong number": return "Invalid Contact Number"
    case "Other":
    default:
      return "Other"
  }
}

export function addWorkingDays(startDate: string, workingDaysToAdd: number, workingDays: number[] = [1, 2, 3, 4, 5, 6]): string {
  const allowed = new Set(workingDays.length ? workingDays : [1, 2, 3, 4, 5, 6])
  if (workingDaysToAdd <= 0) return startDate
  let cursor = startDate
  let added = 0
  let safety = 0
  while (added < workingDaysToAdd && safety < 366) {
    cursor = addDays(cursor, 1)
    const dow = toDay(cursor).getUTCDay()
    if (allowed.has(dow)) added++
    safety++
  }
  return cursor
}

export interface SuggestedFollowUp {
  status: "Pending" | "Contacted" | "Scheduled" | "Completed"
  nextDate: string
  nextAction: string
  requiresCallbackDate: boolean
  suspendUntil: string | null
  verificationStatus?: VerificationStatus
  disableAuto: boolean
  targetTab: OperationalTab
}

export function computeSuggestedFollowUp(
  outcome: FollowUpOutcome,
  contactDate: string,
  config: FollowUpV2Config = DEFAULT_V2_CONFIG,
): SuggestedFollowUp {
  const rule = config.outcomeRules[outcome] ?? DEFAULT_OUTCOME_RULES[outcome]
  let nextDate = ""
  let suspendUntil: string | null = null
  let disableAuto = false
  let requiresCallbackDate = false

  if (rule.mode === "working_days") {
    nextDate = addWorkingDays(contactDate, rule.days ?? 1, config.workingDays)
  } else if (rule.mode === "calendar_days") {
    nextDate = addDays(contactDate, rule.days ?? 30)
  } else if (rule.mode === "customer_date") {
    requiresCallbackDate = true
  } else if (rule.mode === "suspend_days") {
    suspendUntil = addDays(contactDate, rule.days ?? 90)
  } else if (rule.mode === "disable_auto") {
    disableAuto = true
  }

  let targetTab: OperationalTab = "in-progress"
  if (rule.defaultStatus === "Completed") targetTab = "completed"
  else if (outcome === "Complaint Received") targetTab = "complaint"
  else if (outcome === "Quotation Requested" || outcome === "Quotation Sent" || outcome === "Order Expected") targetTab = "quotation-order"
  else if (rule.defaultStatus === "Scheduled") targetTab = "scheduled"
  else if (rule.defaultStatus === "Pending") targetTab = "to-contact"

  return {
    status: rule.defaultStatus,
    nextDate,
    nextAction: rule.nextAction,
    requiresCallbackDate,
    suspendUntil,
    verificationStatus: rule.verificationStatus,
    disableAuto,
    targetTab,
  }
}

export interface V2CustomerRecord {
  account: CustomerOverview
  customerId: string
  segment: CustomerSegment
  segmentLabel: string
  majorCategory: MajorCategory
  subCategory: RepeatSubCategory
  distinctPurchaseDates: number
  firstPurchaseDate: string | null
  lastPurchaseDate: string | null
  lastPurchaseFy: number | null
  lastPurchaseFyLabel: string
  invoiceCount: number
  daysSinceLastPurchase: number | null
  overdueDays: number
  repeatIntervalDue: number | null
  isRepeatDue: boolean
  isSuppressed: boolean
  isDisabled: boolean
  verificationStatus: VerificationStatus
  prospectReason: ProspectReason | null
  assignedTo: string | null
  priority: PriorityLevel
  prioritySource: "auto" | "override"
  priorityScore: number
  priorityReason: string
  latestEvent: FollowUpEvent | null
  latestOutcome: FollowUpOutcome | null
  contactedEver: boolean
  hasMobile: boolean
  hasEmail: boolean
  primaryReasonLabel: string
  tab: OperationalTab
  status: "Pending" | "Contacted" | "Scheduled" | "Completed"
  nextDate: string | null
  nextTime: string | null
  nextActionLabel: string
  callbackTiming: "overdue" | "today" | "upcoming" | "none"
  actionable: boolean
  incompleteHistoryNote: string | null
  pendingQuotation: boolean
  openComplaint: boolean
  urgentRequirement: boolean
}

export function isTabForEvent(event: FollowUpEvent | null, futureCallback: boolean): OperationalTab {
  if (!event) return "to-contact"
  if (event.status === "Completed") return "completed"
  if (futureCallback) return "scheduled"
  const outcome = event.outcome ?? mapLegacyResponseToOutcome(event.response)
  if (outcome === "Complaint Received" || event.response === "Complaint") return "complaint"
  if (
    outcome === "Quotation Requested" ||
    outcome === "Quotation Sent" ||
    outcome === "Order Expected" ||
    event.response === "Quotation required" ||
    event.response === "Quotation sent" ||
    event.response === "Order expected"
  ) {
    return "quotation-order"
  }
  return "in-progress"
}

export function buildFollowUpV2Records(
  state: DemoState,
  overview: CustomerOverview[],
  today: string,
  options?: { includeFinancialWeight?: boolean },
): V2CustomerRecord[] {
  const config = normalizeV2Config(state.followUpV2Config)
  const metaMap = state.customerMeta ?? {}
  const coverage = state.coverage.invoice || ""
  const asOf = coverage && coverage < today ? coverage : today
  const currentFy = financialYear(asOf)
  const coverageStart = state.coverageStart?.invoice ?? null

  const eventsByCustomer = new Map<string, FollowUpEvent[]>()
  for (const event of state.followUps) {
    const arr = eventsByCustomer.get(event.customerId) ?? []
    arr.push(event)
    eventsByCustomer.set(event.customerId, arr)
  }

  return overview.map(account => {
    const customerId = account.customer.id
    const meta: CustomerFollowUpMeta | undefined = metaMap[customerId]
    const history = eventsByCustomer.get(customerId) ?? []
    const latestEvent = history.at(-1) ?? null
    const latestOutcome: FollowUpOutcome | null = latestEvent
      ? (latestEvent.outcome ?? mapLegacyResponseToOutcome(latestEvent.response))
      : null

    const distinctDates = [...new Set(account.invoices.map(inv => inv.source.billDate).filter(d => d <= today))].sort()
    const distinctCount = distinctDates.length
    const firstPurchaseDate = distinctDates[0] ?? null
    const lastPurchaseDate = distinctDates.at(-1) ?? null
    const lastPurchaseFy = lastPurchaseDate ? financialYear(lastPurchaseDate) : null
    const lastPurchaseFyLabel = lastPurchaseFy !== null ? fyLabel(lastPurchaseFy) : "No purchases"
    const daysSinceLastPurchase = lastPurchaseDate ? Math.max(0, daysBetween(lastPurchaseDate, asOf)) : null

    const verificationStatus: VerificationStatus = meta?.verificationStatus ?? "unverified"
    const isDisabled = Boolean(
      meta?.autoFollowupDisabled ||
      verificationStatus === "business_closed" ||
      verificationStatus === "do_not_contact",
    )
    const isSuppressed = Boolean(meta?.contactSuspendedUntil && meta.contactSuspendedUntil >= today)
    const assignedTo = meta?.assignedTo?.trim() || null
    const hasMobile = Boolean((account.customer.mobileNumbers ?? []).some(m => m.trim().length >= 7))
    const hasEmail = Boolean(account.customer.email && account.customer.email.trim().length > 3)

    // 1. Classify into one of 6 mutually exclusive segments covering 100% of customers
    let segment: CustomerSegment
    let majorCategory: MajorCategory
    let subCategory: RepeatSubCategory = null
    let overdueDays = 0
    let repeatIntervalDue: number | null = null
    let isRepeatDue = false
    let incompleteHistoryNote: string | null = null

    if (distinctCount === 0) {
      segment = "new-business"
      majorCategory = "New Business Development"
      if (coverageStart) {
        incompleteHistoryNote = `Invoice records before ${coverageStart} may be incomplete.`
      }
    } else if (distinctCount < 3) {
      segment = "repeat-dev"
      majorCategory = "Repeat Purchase Development"
      subCategory = distinctCount === 1 ? "one-time" : "two-date"
      const sortedIntervals = [...config.repeatIntervalsDays].sort((a, b) => a - b)
      for (const interval of sortedIntervals) {
        if (daysSinceLastPurchase !== null && daysSinceLastPurchase >= interval) {
          repeatIntervalDue = interval
        }
      }
      const threshold = config.defaultRepeatIntervalDays || sortedIntervals[0] || 30
      isRepeatDue = Boolean(daysSinceLastPurchase !== null && daysSinceLastPurchase >= threshold)
    } else if (account.activity.overdue > 0) {
      overdueDays = account.activity.overdue
      majorCategory = "Recurring Purchase Follow-up"
      if (lastPurchaseFy !== null && lastPurchaseFy >= currentFy) {
        segment = "current-fy-overdue"
      } else {
        segment = "reactivation"
        if (coverageStart && lastPurchaseDate && lastPurchaseDate < coverageStart) {
          incompleteHistoryNote = `Earlier invoice history prior to ${coverageStart} is partial; verify before assuming churn.`
        }
      }
    } else if (account.activity.inGracePeriod) {
      segment = "grace-period"
      majorCategory = "Active Customer Monitoring"
    } else {
      segment = "active"
      majorCategory = "Active Customer Monitoring"
    }

    // 2. Check active interaction / callback / purchase-based auto-close
    const activeInteraction = (() => {
      if (!latestEvent) return null
      if (latestEvent.status !== "Completed") return latestEvent
      // If a newer purchase arrived AFTER the completed follow-up on a recurring overdue customer, open a fresh cycle task
      if (
        (segment === "current-fy-overdue" || segment === "reactivation") &&
        lastPurchaseDate &&
        latestEvent.purchaseDate !== lastPurchaseDate
      ) {
        return null
      }
      // Keep completed event visible in Completed tab when manually completed on this episode
      return latestEvent
    })()

    const nextDate = activeInteraction?.nextDate && /^\d{4}-\d{2}-\d{2}$/.test(activeInteraction.nextDate)
      ? activeInteraction.nextDate
      : null
    const nextTime = activeInteraction?.nextTime?.trim() || null
    const futureCallback = Boolean(activeInteraction && activeInteraction.status !== "Completed" && nextDate && nextDate > today)
    const callbackTiming: "overdue" | "today" | "upcoming" | "none" =
      !activeInteraction || activeInteraction.status === "Completed" || !nextDate
        ? "none"
        : nextDate < today
          ? "overdue"
          : nextDate === today
            ? "today"
            : "upcoming"

    const openComplaint = Boolean(
      activeInteraction &&
      activeInteraction.status !== "Completed" &&
      (latestOutcome === "Complaint Received" || activeInteraction.response === "Complaint"),
    )
    const pendingQuotation = Boolean(
      activeInteraction &&
      activeInteraction.status !== "Completed" &&
      (latestOutcome === "Quotation Requested" || latestOutcome === "Quotation Sent" || latestOutcome === "Order Expected" ||
        activeInteraction.response === "Quotation required" || activeInteraction.response === "Quotation sent" || activeInteraction.response === "Order expected"),
    )
    const urgentRequirement = Boolean(
      activeInteraction &&
      activeInteraction.status !== "Completed" &&
      (latestOutcome === "Requirement Received" || activeInteraction.response === "Requirement expected"),
    )

    // Determine operational tab
    let tab: OperationalTab
    let status: "Pending" | "Contacted" | "Scheduled" | "Completed"
    if (activeInteraction) {
      tab = isTabForEvent(activeInteraction, futureCallback)
      status = tab === "completed" ? "Completed" : tab === "scheduled" ? "Scheduled" : "Contacted"
    } else {
      tab = "to-contact"
      status = "Pending"
    }

    // 3. Determine whether this customer is currently ACTIONABLE in Daily Follow-up Dashboard
    const purchaseDueEligible =
      !isDisabled && !isSuppressed && (
        segment === "current-fy-overdue" ||
        segment === "reactivation" ||
        (segment === "repeat-dev" && isRepeatDue) ||
        (segment === "new-business" && verificationStatus === "verified")
      )
    const hasManualWork = Boolean(
      activeInteraction && (activeInteraction.status !== "Completed" || activeInteraction.contactDate === today),
    )
    const actionable = hasManualWork || purchaseDueEligible

    // 4. Priority scoring (P1–P5) with optional Owner manual override
    let autoPriority: PriorityLevel
    let priorityReason: string
    if (callbackTiming === "overdue") {
      autoPriority = "P1"
      priorityReason = "Overdue callback"
    } else if (openComplaint) {
      autoPriority = "P1"
      priorityReason = "Unresolved complaint"
    } else if (urgentRequirement) {
      autoPriority = "P1"
      priorityReason = "Urgent customer requirement"
    } else if (callbackTiming === "today") {
      autoPriority = "P2"
      priorityReason = "Callback due today"
    } else if (pendingQuotation) {
      autoPriority = "P2"
      priorityReason = "Pending quotation / order"
    } else if (segment === "current-fy-overdue") {
      autoPriority = "P2"
      priorityReason = `Current FY overdue (${overdueDays}d)`
    } else if (segment === "reactivation") {
      autoPriority = "P3"
      priorityReason = `Previous FY reactivation (${overdueDays}d)`
    } else if (segment === "repeat-dev" && isRepeatDue) {
      autoPriority = "P4"
      priorityReason = subCategory === "one-time" ? "1-purchase follow-up due" : "2-purchase follow-up due"
    } else if (segment === "new-business") {
      autoPriority = "P5"
      priorityReason = verificationStatus === "verified" ? "Verified prospect" : "Prospect verification needed"
    } else if (segment === "grace-period") {
      autoPriority = "P4"
      priorityReason = "Within 7-day grace period"
    } else {
      autoPriority = "P4"
      priorityReason = "Active monitoring"
    }

    const priorityOverride = meta?.priorityOverride ?? null
    const priority: PriorityLevel = priorityOverride ?? autoPriority
    const prioritySource: "auto" | "override" = priorityOverride ? "override" : "auto"
    const baseScore = { P1: 5000, P2: 4000, P3: 3000, P4: 2000, P5: 1000 }[priority]
    const valueBoost = options?.includeFinancialWeight
      ? Math.min(250, Math.round(account.totals.net / 100_000_00)) // subtle tie-breaker in Owner mode only
      : 0
    const priorityScore = baseScore +
      (callbackTiming === "overdue" ? 400 : callbackTiming === "today" ? 250 : 0) +
      Math.min(200, overdueDays) +
      Math.min(100, distinctCount * 5) +
      valueBoost

    // 5. Primary follow-up reason label
    const prospectReason: ProspectReason | null = meta?.prospectReason ?? (segment === "new-business" ? "Customer information verification" : null)
    const primaryReasonLabel = (() => {
      if (openComplaint) return "Unresolved complaint"
      if (pendingQuotation) return latestOutcome ?? "Quotation follow-up"
      if (callbackTiming === "overdue") return "Overdue callback"
      if (callbackTiming === "today") return "Callback due today"
      if (segment === "current-fy-overdue") return `Recurring overdue (${overdueDays}d after grace)`
      if (segment === "reactivation") return `Reactivation (${lastPurchaseFyLabel})`
      if (segment === "repeat-dev") {
        const sub = subCategory === "one-time" ? "One-time customer" : "Two-purchase customer"
        return isRepeatDue && repeatIntervalDue ? `${sub} (${repeatIntervalDue}d+)` : sub
      }
      if (segment === "new-business") {
        return verificationStatus === "verified" ? (prospectReason ?? "Product introduction") : "Customer information verification"
      }
      if (segment === "grace-period") return "Within 7-day grace period"
      return "Active customer monitoring"
    })()

    const nextActionLabel = (() => {
      if (isDisabled) return verificationStatus === "do_not_contact" ? "Do Not Contact" : "Business Closed"
      if (isSuppressed && tab === "to-contact") return `Suspended until ${meta?.contactSuspendedUntil}`
      if (tab === "completed") return "Task completed"
      if (activeInteraction?.nextAction) return activeInteraction.nextAction
      if (callbackTiming === "overdue") return "Call back immediately"
      if (callbackTiming === "today") return "Call back today"
      if (tab === "scheduled") return "Scheduled callback"
      if (segment === "new-business" && verificationStatus !== "verified") return "Verify contact & profile"
      if (segment === "grace-period") return "Monitor grace period"
      if (segment === "active") return "No action due"
      return "Contact customer"
    })()

    return {
      account,
      customerId,
      segment,
      segmentLabel: SEGMENT_LABELS[segment],
      majorCategory,
      subCategory,
      distinctPurchaseDates: distinctCount,
      firstPurchaseDate,
      lastPurchaseDate,
      lastPurchaseFy,
      lastPurchaseFyLabel,
      invoiceCount: account.invoices.length,
      daysSinceLastPurchase,
      overdueDays,
      repeatIntervalDue,
      isRepeatDue,
      isSuppressed,
      isDisabled,
      verificationStatus,
      prospectReason,
      assignedTo,
      priority,
      prioritySource,
      priorityScore,
      priorityReason,
      latestEvent: activeInteraction,
      latestOutcome,
      contactedEver: history.length > 0,
      hasMobile,
      hasEmail,
      primaryReasonLabel,
      tab,
      status,
      nextDate,
      nextTime,
      nextActionLabel,
      callbackTiming,
      actionable,
      incompleteHistoryNote,
      pendingQuotation,
      openComplaint,
      urgentRequirement,
    } satisfies V2CustomerRecord
  })
}

export interface AllocationProposal {
  customerId: string
  assignedTo: string
  bucket: "recurring" | "reactivation" | "development" | "urgent"
}

export function computeAutoAllocationPlan(
  records: V2CustomerRecord[],
  marketers: string[],
  config: FollowUpV2Config,
): AllocationProposal[] {
  const activeMarketers = marketers.map(m => m.trim()).filter(Boolean)
  if (!activeMarketers.length) return []

  const counts = new Map<string, { urgent: number; recurring: number; reactivation: number; development: number }>()
  for (const m of activeMarketers) {
    counts.set(m, { urgent: 0, recurring: 0, reactivation: 0, development: 0 })
  }

  // Count existing open assignments first (never overwrite consistent owner!)
  for (const rec of records) {
    if (!rec.assignedTo || !counts.has(rec.assignedTo) || !rec.actionable || rec.tab === "completed" || rec.tab === "scheduled") continue
    const bucket = counts.get(rec.assignedTo)!
    if (rec.priority === "P1") bucket.urgent++
    else if (rec.segment === "current-fy-overdue") bucket.recurring++
    else if (rec.segment === "reactivation") bucket.reactivation++
    else bucket.development++
  }

  const eligibleUnassigned = records
    .filter(r => !r.assignedTo && r.actionable && r.tab === "to-contact" && !r.isDisabled && !r.isSuppressed)
    .sort((a, b) => b.priorityScore - a.priorityScore || a.account.customer.name.localeCompare(b.account.customer.name))

  const proposals: AllocationProposal[] = []
  for (const rec of eligibleUnassigned) {
    const bucket: AllocationProposal["bucket"] =
      rec.priority === "P1" ? "urgent"
      : rec.segment === "current-fy-overdue" ? "recurring"
      : rec.segment === "reactivation" ? "reactivation"
      : "development"

    const cap = bucket === "urgent" ? Number.POSITIVE_INFINITY
      : bucket === "recurring" ? config.allocationRecurring
      : bucket === "reactivation" ? config.allocationReactivation
      : config.allocationDevelopment

    // Pick marketer with lowest count in this bucket who hasn't hit the bucket cap (or total target for non-urgent)
    let chosen: string | null = null
    let bestLoad = Number.POSITIVE_INFINITY
    for (const m of activeMarketers) {
      const c = counts.get(m)!
      const total = c.urgent + c.recurring + c.reactivation + c.development
      const bucketCount = c[bucket]
      if (bucket !== "urgent" && (bucketCount >= cap || total >= config.dailyTarget)) continue
      const load = bucketCount * 1000 + total
      if (load < bestLoad) {
        bestLoad = load
        chosen = m
      }
    }
    if (!chosen) continue
    counts.get(chosen)![bucket]++
    proposals.push({ customerId: rec.customerId, assignedTo: chosen, bucket })
  }

  return proposals
}

export interface PerformanceBreakdownRow {
  person: string
  attempts: number
  uniqueCustomers: number
  requirements: number
  quotationsRequested: number
  quotationsSent: number
  ordersConfirmed: number
  complaintsReceived: number
  complaintsResolved: number
  reactivated: number
  repeatConverted: number
  newConverted: number
  verifiedRevenuePaise: number
  targetProgress: number
}

export interface MarketingPerformanceSummary {
  from: string
  to: string
  totalAttempts: number
  uniqueCustomersContacted: number
  totalCustomersContacted: number
  pendingCallbacks: number
  overdueCallbacks: number
  requirementsReceived: number
  quotationsRequested: number
  quotationsSent: number
  ordersConfirmed: number
  complaintsReceived: number
  complaintsResolved: number
  customersReactivated: number
  repeatConverted: number
  newConverted: number
  conversionRate: number
  verifiedRevenuePaise: number
  dailyTarget: number
  byMarketer: PerformanceBreakdownRow[]
}

export function computeMarketingPerformance(
  state: DemoState,
  records: V2CustomerRecord[],
  from: string,
  to: string,
  today: string,
  marketers: string[],
): MarketingPerformanceSummary {
  const config = normalizeV2Config(state.followUpV2Config)
  const recordMap = new Map(records.map(r => [r.customerId, r]))
  const invoicesByCustomer = new Map<string, Array<{ billNo: string; billDate: string; netPaise: number }>>()
  for (const inv of state.invoices) {
    const arr = invoicesByCustomer.get(inv.customerId) ?? []
    arr.push({ billNo: inv.source.billNo, billDate: inv.source.billDate, netPaise: calculateAmounts(inv.source).net })
    invoicesByCustomer.set(inv.customerId, arr)
  }

  const eventsInRange = state.followUps.filter(ev => ev.contactDate >= from && ev.contactDate <= to)
  const uniqueCustomers = new Set<string>()
  const attributedInvoices = new Set<string>()
  const byPersonMap = new Map<string, {
    attempts: number
    customers: Set<string>
    requirements: number
    quotationsRequested: number
    quotationsSent: number
    ordersConfirmed: number
    complaintsReceived: number
    complaintsResolved: number
    reactivated: Set<string>
    repeatConverted: Set<string>
    newConverted: Set<string>
    verifiedRevenuePaise: number
  }>()

  const ensurePerson = (person: string) => {
    let row = byPersonMap.get(person)
    if (!row) {
      row = {
        attempts: 0, customers: new Set(), requirements: 0, quotationsRequested: 0,
        quotationsSent: 0, ordersConfirmed: 0, complaintsReceived: 0, complaintsResolved: 0,
        reactivated: new Set(), repeatConverted: new Set(), newConverted: new Set(), verifiedRevenuePaise: 0,
      }
      byPersonMap.set(person, row)
    }
    return row
  }
  for (const m of marketers) ensurePerson(m)

  let requirementsReceived = 0
  let quotationsRequested = 0
  let quotationsSent = 0
  let ordersConfirmed = 0
  let complaintsReceived = 0
  let complaintsResolved = 0
  const reactivatedSet = new Set<string>()
  const repeatConvertedSet = new Set<string>()
  const newConvertedSet = new Set<string>()
  let verifiedRevenuePaise = 0

  for (const ev of eventsInRange) {
    const person = ev.followUpBy?.trim() || "Not recorded"
    const p = ensurePerson(person)
    const outcome = ev.outcome ?? mapLegacyResponseToOutcome(ev.response)
    uniqueCustomers.add(ev.customerId)
    p.attempts++
    p.customers.add(ev.customerId)

    if (outcome === "Requirement Received") { requirementsReceived++; p.requirements++ }
    if (outcome === "Quotation Requested") { quotationsRequested++; p.quotationsRequested++ }
    if (outcome === "Quotation Sent") { quotationsSent++; p.quotationsSent++ }
    if (outcome === "Order Confirmed") { ordersConfirmed++; p.ordersConfirmed++ }
    if (outcome === "Complaint Received") { complaintsReceived++; p.complaintsReceived++ }
    if (outcome === "Complaint Resolved") { complaintsResolved++; p.complaintsResolved++ }

    // Strict verified attribution ONLY: an invoice recorded on or after contactDate and within 60 days
    // following a commercial/reactivation follow-up event for the same customer.
    const qualForAttribution =
      outcome === "Order Confirmed" ||
      outcome === "Order Expected" ||
      outcome === "Quotation Sent" ||
      outcome === "Quotation Requested" ||
      outcome === "Requirement Received" ||
      outcome === "Customer Contacted"
    if (qualForAttribution) {
      const custInvoices = invoicesByCustomer.get(ev.customerId) ?? []
      const windowEnd = addDays(ev.contactDate, 60)
      const matched = custInvoices.filter(inv =>
        inv.billDate >= ev.contactDate && inv.billDate <= windowEnd && inv.billDate <= today,
      )
      if (matched.length > 0) {
        const rec = recordMap.get(ev.customerId)
        for (const inv of matched) {
          const invKey = inv.billNo
          if (!attributedInvoices.has(invKey)) {
            attributedInvoices.add(invKey)
            verifiedRevenuePaise += inv.netPaise
            p.verifiedRevenuePaise += inv.netPaise
          }
        }
        if (rec) {
          const prevFy = ev.purchaseDate ? financialYear(ev.purchaseDate) < financialYear(ev.contactDate) : false
          if (prevFy) { reactivatedSet.add(ev.customerId); p.reactivated.add(ev.customerId) }
          else if (!ev.purchaseDate) { newConvertedSet.add(ev.customerId); p.newConverted.add(ev.customerId) }
          else if (rec.distinctPurchaseDates <= 2) { repeatConvertedSet.add(ev.customerId); p.repeatConverted.add(ev.customerId) }
        }
      }
    }
  }

  const pendingCallbacks = records.filter(r => r.callbackTiming === "today" || r.callbackTiming === "upcoming").length
  const overdueCallbacks = records.filter(r => r.callbackTiming === "overdue").length
  const totalConverted = new Set([...reactivatedSet, ...repeatConvertedSet, ...newConvertedSet]).size
  const conversionRate = uniqueCustomers.size > 0
    ? Math.round((totalConverted / uniqueCustomers.size) * 1000) / 10
    : 0

  const byMarketer: PerformanceBreakdownRow[] = [...byPersonMap.entries()].map(([person, p]) => ({
    person,
    attempts: p.attempts,
    uniqueCustomers: p.customers.size,
    requirements: p.requirements,
    quotationsRequested: p.quotationsRequested,
    quotationsSent: p.quotationsSent,
    ordersConfirmed: p.ordersConfirmed,
    complaintsReceived: p.complaintsReceived,
    complaintsResolved: p.complaintsResolved,
    reactivated: p.reactivated.size,
    repeatConverted: p.repeatConverted.size,
    newConverted: p.newConverted.size,
    verifiedRevenuePaise: p.verifiedRevenuePaise,
    targetProgress: config.dailyTarget > 0 ? Math.min(100, Math.round((p.customers.size / config.dailyTarget) * 100)) : 0,
  })).sort((a, b) => b.attempts - a.attempts || a.person.localeCompare(b.person))

  return {
    from,
    to,
    totalAttempts: eventsInRange.length,
    uniqueCustomersContacted: uniqueCustomers.size,
    totalCustomersContacted: uniqueCustomers.size,
    pendingCallbacks,
    overdueCallbacks,
    requirementsReceived,
    quotationsRequested,
    quotationsSent,
    ordersConfirmed,
    complaintsReceived,
    complaintsResolved,
    customersReactivated: reactivatedSet.size,
    repeatConverted: repeatConvertedSet.size,
    newConverted: newConvertedSet.size,
    conversionRate,
    verifiedRevenuePaise,
    dailyTarget: config.dailyTarget,
    byMarketer,
  }
}

export type LastPurchaseBucketKey = "1-2m" | "2-3m" | "3-4m" | "4-6m" | "6-12m" | "12m+"

export const LAST_PURCHASE_BUCKETS: ReadonlyArray<{
  key: LastPurchaseBucketKey
  label: string
  rangeLabel: string
  minDays: number
  maxDays: number | null
  hint: string
}> = [
  { key: "1-2m", label: "1–2 months", rangeLabel: "31–60d", minDays: 31, maxDays: 60, hint: "Fresh reorder reminder" },
  { key: "2-3m", label: "2–3 months", rangeLabel: "61–90d", minDays: 61, maxDays: 90, hint: "Slipping away — high priority" },
  { key: "3-4m", label: "3–4 months", rangeLabel: "91–120d", minDays: 91, maxDays: 120, hint: "Win back before cold" },
  { key: "4-6m", label: "4–6 months", rangeLabel: "121–180d", minDays: 121, maxDays: 180, hint: "Reactivation push" },
  { key: "6-12m", label: "6–12 months", rangeLabel: "181–365d", minDays: 181, maxDays: 365, hint: "Share updated rate list" },
  { key: "12m+", label: "12+ months", rangeLabel: "366+d", minDays: 366, maxDays: null, hint: "Start with regular buyers" },
] as const

export function effectiveCoverageDate(coverageInvoice: string | undefined | null, fallbackToday: string): string {
  const clean = coverageInvoice?.trim() ?? ""
  return /^\d{4}-\d{2}-\d{2}$/.test(clean) ? clean : fallbackToday
}

export function lastPurchaseBucket(
  lastPurchaseDate: string | null | undefined,
  asOfDate: string,
): LastPurchaseBucketKey | null {
  if (!lastPurchaseDate || !/^\d{4}-\d{2}-\d{2}$/.test(lastPurchaseDate)) return null
  if (!asOfDate || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) return null
  const age = daysBetween(lastPurchaseDate, asOfDate)
  if (age <= 30) return null
  for (const bucket of LAST_PURCHASE_BUCKETS) {
    if (age >= bucket.minDays && (bucket.maxDays === null || age <= bucket.maxDays)) {
      return bucket.key
    }
  }
  return null
}

export { PROSPECT_REASONS }
