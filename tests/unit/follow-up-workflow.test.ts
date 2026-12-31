import { expect, it } from "vitest"
import { createDemoState, makeInvoice } from "../../src/data/demo/seed"
import { calculateActivity } from "../../src/domain/customer-activity/activity"
import { buildFollowUp, callbackFilter, completedTodayRows, followUpQueues, followUpSchema } from "../../src/domain/follow-ups/follow-ups"
import { actionForResponse, actionOutcome, operationalTabs, recommendedAction, responseWorkflow } from "../../src/domain/follow-ups/workflow"
import { eventCommunicationMethods, type FollowUpEvent } from "../../src/domain/types"

const today = "2026-12-07"
const customer = createDemoState().customers[0]
const purchases = ["2026-09-01", "2026-09-08", "2026-09-15"].map((day, index) =>
  makeInvoice(customer, "TEST-" + index, day, 1000, index))
const activity = calculateActivity(purchases, today)
const attempt: FollowUpEvent = {
  id: "test-attempt", customerId: customer.id, purchaseDate: activity.last,
  followUpBy: "Sowmiya", communicationMethod: "Phone Call", response: "No response", status: "Pending", contactDate: today, remarks: "", nextDate: "",
}
const row = (event?: FollowUpEvent, date = today) => buildFollowUp(customer, activity, event ? [event] : [], date)

it("assigns each task once, including legacy attempts and scheduled callbacks", () => {
  const entries = [
    row(), row(attempt), row({ ...attempt, response: "Quotation sent" }),
    row({ ...attempt, response: "Complaint" }),
    row({ ...attempt, response: "Order expected", status: "Scheduled", nextDate: "2026-12-08" }),
    row({ ...attempt, response: "No requirement", status: "Completed", nextDate: "2026-12-08" }),
  ]
  expect(entries.map(entry => entry.tab)).toEqual(operationalTabs.map(([tab]) => tab))
  for (const entry of entries) {
    const queues = followUpQueues([entry])
    expect(operationalTabs.flatMap(([tab]) => queues[tab])).toEqual(queues.all)
  }
  expect(row({ ...attempt, response: "Complaint", status: "Contacted" }))
    .toMatchObject({ tab: "complaint", status: "Contacted", visible: true })
  expect(row({ ...attempt, response: "Order expected", status: "Scheduled", nextDate: today }))
    .toMatchObject({ tab: "quotation-order", status: "Contacted", callbackDue: true, nextDate: today })
  expect(row({ ...attempt, status: "Scheduled", nextDate: "" })).toMatchObject({ tab: "in-progress", callbackDue: false })
})

it("keeps closed episodes closed and treats a new concern as a new task", () => {
  const closed = { ...attempt, status: "Completed" as const, response: "No requirement" as const }
  expect(row(closed)).toMatchObject({ tab: "completed", reasons: [] })
  const later = calculateActivity([...purchases, makeInvoice(customer, "TEST-NEW", "2026-10-01", 1000, 0)], today)
  expect(buildFollowUp(customer, later, [closed], today))
    .toMatchObject({ tab: "to-contact", latestResponse: null, previousContact: true })
  expect(buildFollowUp(customer, activity, [], today, [], true))
    .toMatchObject({ visible: false, incompleteInvoiceHistory: true, reasons: [] })
})

it("accepts explicit overrides and same-day callbacks and rejects past dates and Pending", () => {
  expect(responseWorkflow["Wrong number"]).toEqual({ status: "Contacted", action: "Obtain correct mobile number" })
  expect(responseWorkflow["Complaint"]).toEqual({ status: "Contacted", action: "Resolve customer complaint" })
  const schema = followUpSchema(today)
  expect(schema.safeParse({ ...attempt, response: "Quotation sent", status: "Completed" }).success).toBe(true)
  expect(schema.safeParse(attempt).success).toBe(false)
  expect(schema.safeParse({ ...attempt, status: "Scheduled", nextDate: "2026-12-06" }).success).toBe(false)
  expect(schema.safeParse({ ...attempt, status: "Scheduled", nextDate: today }).success).toBe(true)
  expect(schema.safeParse({ ...attempt, status: "Scheduled", nextDate: "2026-12-08" }).success).toBe(true)
})

it("derives the next action and counts closed task IDs without duplicating callback tasks", () => {
  expect(actionForResponse("No requirement")).toBe("")
  expect(actionForResponse("Sufficient stock")).toBe("schedule")
  expect(recommendedAction("No response", "WhatsApp")).toBe("Retry contact on WhatsApp")
  expect(actionOutcome("Quotation sent", "schedule", today, today)).toEqual({ status: "Scheduled", nextDate: today, stage: "quotation-order" })
  expect(actionOutcome("Complaint", "continue", "", today)).toEqual({ status: "Contacted", nextDate: "", stage: "complaint" })
  expect(actionOutcome("Other", "close", today, today)).toEqual({ status: "Completed", nextDate: "", stage: "completed" })
  const scheduled = { ...attempt, taskId: "task", response: "Quotation sent" as const, status: "Scheduled" as const, nextDate: today }
  expect(callbackFilter(row(scheduled), today)).toBe("today")
  expect(callbackFilter(row(scheduled, "2026-12-08"), "2026-12-08")).toBe("overdue")
  const closed = { ...scheduled, status: "Completed" as const, nextDate: "" }
  expect(completedTodayRows([row()], [closed, { ...closed, id: "another" }, { ...closed, id: "independent", taskId: "new" }], today)).toHaveLength(2)
})

it("does not generate overdue purchase follow-ups during grace and keeps manual callbacks unaffected", () => {
  // purchases: 2026-09-01, 2026-09-08, 2026-09-15 -> cycle = 7, expected = 2026-09-22, graceEnd = 2026-09-29
  const duringGrace = calculateActivity(purchases, "2026-09-29")
  expect(duringGrace).toMatchObject({ expected: "2026-09-22", graceEnd: "2026-09-29", overdue: 0, status: "Active" })
  expect(buildFollowUp(customer, duringGrace, [], "2026-09-29")).toMatchObject({ visible: false, reasons: [] })

  const manualCallback: FollowUpEvent = {
    ...attempt, id: "manual-cb", contactDate: "2026-09-20", response: "Quotation sent",
    status: "Scheduled", nextDate: "2026-09-29",
  }
  expect(buildFollowUp(customer, duringGrace, [manualCallback], "2026-09-29"))
    .toMatchObject({ visible: true, tab: "quotation-order", callbackDue: true, nextDate: "2026-09-29", reasons: [] })

  const day8 = calculateActivity(purchases, "2026-09-30")
  expect(day8).toMatchObject({ expected: "2026-09-22", graceEnd: "2026-09-29", overdue: 1, status: "Inactive" })
  const generated = buildFollowUp(customer, day8, [], "2026-09-30")
  expect(generated).toMatchObject({ visible: true, tab: "to-contact" })
  expect(generated.reasons.filter(reason => reason.id.startsWith("customer:"))).toHaveLength(1)
  expect(followUpQueues([generated, generated]).all).toHaveLength(2)
  // Re-evaluating the same purchase episode on a later day reuses the exact same reason ID
  const day9 = calculateActivity(purchases, "2026-10-01")
  expect(buildFollowUp(customer, day9, [], "2026-10-01").reasons.map(reason => reason.id))
    .toEqual(generated.reasons.map(reason => reason.id))
})

it("supports multi-select communication methods while staying backward compatible with legacy events", () => {
  const schema = followUpSchema(today)
  const parsed = schema.parse({
    ...attempt,
    status: "Contacted",
    communicationMethod: "Phone Call",
    communicationMethods: ["Phone Call", "WhatsApp", "Email"],
  })
  expect(parsed.communicationMethods).toEqual(["Phone Call", "WhatsApp", "Email"])
  expect(eventCommunicationMethods(parsed)).toEqual(["Phone Call", "WhatsApp", "Email"])
  expect(eventCommunicationMethods({ communicationMethod: "WhatsApp" })).toEqual(["WhatsApp"])
  expect(eventCommunicationMethods({ communicationMethod: "Phone Call", communicationMethods: ["Phone Call", "WhatsApp", "Phone Call"] }))
    .toEqual(["Phone Call", "WhatsApp"])
  expect(schema.safeParse({ ...attempt, status: "Contacted", communicationMethods: [] }).success).toBe(false)
})
