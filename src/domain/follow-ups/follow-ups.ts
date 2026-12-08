import { z } from "zod"
import type { Activity } from "../customer-activity/activity"
import { FOLLOW_UP_STATUSES, RESPONSES } from "../types"
import type { Customer, FollowUpEvent } from "../types"
import type { FollowUpReason } from "../products/types"

export const followUpSchema = (today: string) => z.object({
  contactDate: z.iso.date({ error: "Enter a valid contact date." }).refine(date => date <= today, "Contact date cannot be in the future."),
  response: z.enum(RESPONSES),
  remarks: z.string().trim().max(500, "Use 500 characters or fewer."),
  nextDate: z.union([z.iso.date(), z.literal("")]),
  status: z.enum(FOLLOW_UP_STATUSES),
}).superRefine((item, context) => {
  if (item.status === "Scheduled" && !item.nextDate) {
    context.addIssue({ code: "custom", path: ["nextDate"], message: "Enter a callback date for a scheduled follow-up." })
  }
  if (item.nextDate && item.nextDate < item.contactDate) {
    context.addIssue({ code: "custom", path: ["nextDate"], message: "Callback cannot be before the contact date." })
  }
  if (item.status === "Completed" && item.nextDate) {
    context.addIssue({ code: "custom", path: ["nextDate"], message: "Clear the callback date or choose an open status." })
  }
})

export function buildFollowUp(customer: Customer, activity: Activity, events: FollowUpEvent[], today: string, scoped: FollowUpReason[] = []) {
  const history = events.filter(event => event.customerId === customer.id)
  const latest = history.at(-1)
  const reasons = [...scoped]
  if (activity.overdue) reasons.unshift({
    id: "customer:" + activity.last,
    kind: activity.status === "Lapsed" ? "Customer Recovery" : "Repeat Purchase",
    detail: "The customer’s overall purchase cycle is overdue.",
  })
  const open = reasons.filter(reason => {
    const event = history.findLast(event => event.reasonIds?.includes(reason.id) ||
      (!event.reasonIds && reason.id === "customer:" + event.purchaseDate))
    return event?.status !== "Completed"
  })
  const current = history.findLast(event => event.reasonIds?.length
    ? reasons.some(reason => event.reasonIds?.includes(reason.id))
    : event.purchaseDate === activity.last)
  const lastContact = history.reduce<string | null>((date, event) => (
    !date || event.contactDate > date ? event.contactDate : date
  ), null)
  const resolvedByPurchase = Boolean(latest && !current && !open.length && !reasons.length)
  const nextDate = current?.nextDate || null
  const status = resolvedByPurchase
    ? "Completed"
    : current?.status === "Completed" && open.length ? "Pending"
    : nextDate && (nextDate > today || current?.status === "Scheduled")
      ? "Scheduled"
      : current?.status ?? "Pending"

  return {
    customer, activity, lastContact, nextDate, status, resolvedByPurchase, reasons: open, allReasons: reasons,
    visible: Boolean(reasons.length || latest),
    immediate: status !== "Completed" && (nextDate ? nextDate <= today : Boolean(open.length || current)),
  }
}

export type FollowUpRow = ReturnType<typeof buildFollowUp>
