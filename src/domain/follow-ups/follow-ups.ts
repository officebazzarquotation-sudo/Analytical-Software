import { z } from "zod"
import type { Activity } from "../customer-activity/activity"
import { COMMUNICATION_METHODS, FOLLOW_UP_STATUSES, RESPONSES } from "../types"
import type { Customer, FollowUpEvent } from "../types"
import type { FollowUpReason } from "../products/types"
import { isComplaintResponse, isSalesResponse, operationalTab } from "./workflow"

export const mobileNumbersSchema = z.array(z.string().trim().max(32).refine(value =>
  /^DEMO-\d+-[A-Z]$/.test(value) || (/^\+?[\d ().-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, ""))),
  "Enter a mobile number using 7–15 digits and optional formatting."
)).transform(numbers => [...new Set(numbers)])

export function parseMobileNumbers(text: string) {
  return mobileNumbersSchema.safeParse(text.split(/[\n,]+/).map(value => value.trim()).filter(Boolean))
}

export const followUpSchema = (today: string) => z.object({
  followUpBy: z.string({ error: "Select a person." }).trim().min(1, "Select a person or enter a name.").max(100, "Use 100 characters or fewer."),
  communicationMethod: z.enum(COMMUNICATION_METHODS, { error: "Select a communication method." }),
  communicationMethods: z.array(z.enum(COMMUNICATION_METHODS)).min(1, "Select at least one communication method.").max(3).optional(),
  contactDate: z.iso.date({ error: "Enter a valid contact date." }).refine(date => date <= today, "Contact date cannot be in the future."),
  response: z.enum(RESPONSES, { error: "Select a customer response." }),
  remarks: z.string().trim().max(500, "Use 500 characters or fewer."),
  nextDate: z.union([z.iso.date(), z.literal("")], { error: "Enter a valid callback date." }),
  status: z.enum(FOLLOW_UP_STATUSES),
}).superRefine((item, context) => {
  if (item.status === "Scheduled" && !item.nextDate) {
    context.addIssue({ code: "custom", path: ["nextDate"], message: "Enter a callback date for a scheduled follow-up." })
  }
  if (item.status === "Scheduled" && item.nextDate && item.nextDate < today) {
    context.addIssue({ code: "custom", path: ["nextDate"], message: "Choose today or a future callback date." })
  }
  if (item.status !== "Scheduled" && item.nextDate) {
    context.addIssue({ code: "custom", path: ["nextDate"], message: "Choose Scheduled to assign a callback date." })
  }
  if (item.status === "Pending") {
    context.addIssue({ code: "custom", path: ["status"], message: "A saved attempt must be Contacted, Scheduled or Completed." })
  }
})

export function buildFollowUp(customer: Customer, activity: Activity, events: FollowUpEvent[], today: string, scoped: FollowUpReason[] = [], incompleteInvoiceHistory = false) {
  const history = events.filter(event => event.customerId === customer.id)
  const latest = history.at(-1)
  const reasons = [...scoped]
  if (activity.overdue) reasons.unshift({
    id: "customer:" + activity.last,
    kind: activity.status === "Lapsed" ? "Customer Recovery" : "Repeat Purchase",
    detail: "The customer’s overall purchase cycle is overdue.",
  })
  const open = reasons.filter(reason => {
    if (incompleteInvoiceHistory && reason.id.startsWith("customer:")) return false
    const event = history.findLast(event => event.reasonIds?.includes(reason.id) ||
      (!event.reasonIds && reason.id === "customer:" + event.purchaseDate))
    return event?.status !== "Completed"
  })
  const applies = latest && (latest.reasonIds?.length
    ? reasons.some(reason => latest.reasonIds?.includes(reason.id))
    : latest.purchaseDate === activity.last)
  const activeCommunication = latest && latest.status !== "Completed" &&
    (Boolean(latest.nextDate && z.iso.date().safeParse(latest.nextDate).success) || isSalesResponse(latest.response) || isComplaintResponse(latest.response) ||
      Boolean(latest.taskId && ["No response", "Awaiting response", "Wrong number", "Other"].includes(latest.response)))
  const current = latest?.status === "Completed" ? (open.length ? null : latest) : applies || activeCommunication ? latest : null
  const lastContact = history.reduce<string | null>((date, event) => (
    !date || event.contactDate > date ? event.contactDate : date
  ), null)
  const nextDate = current?.nextDate && z.iso.date().safeParse(current.nextDate).success ? current.nextDate : null
  const tab = operationalTab(current ?? null, Boolean(nextDate && nextDate > today))
  const status = tab === "completed" ? "Completed" : tab === "scheduled" ? "Scheduled" : current ? "Contacted" : "Pending"
  const visible = Boolean(open.length || current)

  return {
    customer, activity, lastContact, latestResponse: current?.response ?? null, nextDate, status, tab,
    callbackDue: Boolean(nextDate && nextDate <= today && tab !== "completed"),
    attemptId: current?.id, currentInteraction: current ?? null,
    previousContact: Boolean(latest), incompleteInvoiceHistory, reasons: open, allReasons: reasons,
    visible,
    immediate: visible && tab !== "completed" && tab !== "scheduled",
  }
}

export type FollowUpRow = ReturnType<typeof buildFollowUp>

export function callbackFilter(row: FollowUpRow, today: string) {
  if (row.tab === "completed" || !row.nextDate) return "none"
  if (row.nextDate === today) return "today"
  return row.nextDate < today ? "overdue" : "upcoming"
}

export function completedTodayRows(rows: FollowUpRow[], events: FollowUpEvent[], today: string) {
  const accounts = new Map(rows.map(row => [row.customer.id, row]))
  const completed = new Map<string, FollowUpRow>()
  for (const event of events) {
    if (event.contactDate !== today || event.status !== "Completed") continue
    const row = accounts.get(event.customerId)
    if (!row) continue
    const task = event.taskId ?? event.id
    completed.set(row.customer.id + ":" + task, {
      ...row, tab: "completed", status: "Completed", immediate: false, callbackDue: false, visible: true, reasons: [],
      currentInteraction: event, latestResponse: event.response, lastContact: event.contactDate, nextDate: null, attemptId: event.id,
    })
  }
  return [...completed.values()]
}

export function followUpQueues(rows: FollowUpRow[]) {
  const all = rows.filter(row => row.visible)
  return {
    all,
    immediate: all.filter(row => row.immediate),
    "to-contact": all.filter(row => row.tab === "to-contact"),
    "in-progress": all.filter(row => row.tab === "in-progress"),
    "quotation-order": all.filter(row => row.tab === "quotation-order"),
    complaint: all.filter(row => row.tab === "complaint"),
    scheduled: all.filter(row => row.tab === "scheduled"),
    completed: all.filter(row => row.tab === "completed"),
  }
}
