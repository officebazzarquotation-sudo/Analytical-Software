import { expect, it } from "vitest"
import { createDemoState, makeInvoice } from "../../src/data/demo/seed"
import { calculateActivity } from "../../src/domain/customer-activity/activity"
import { buildFollowUp, followUpQueues, followUpSchema } from "../../src/domain/follow-ups/follow-ups"
import { operationalTabs, responseWorkflow } from "../../src/domain/follow-ups/workflow"
import type { FollowUpEvent } from "../../src/domain/types"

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
    row({ ...attempt, response: "Order expected", status: "Scheduled", nextDate: "2026-12-08" }),
    row({ ...attempt, response: "No requirement", status: "Completed", nextDate: "2026-12-08" }),
  ]
  expect(entries.map(entry => entry.tab)).toEqual(operationalTabs.map(([tab]) => tab))
  for (const entry of entries) {
    const queues = followUpQueues([entry])
    expect(operationalTabs.flatMap(([tab]) => queues[tab])).toEqual(queues.all)
  }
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

it("accepts status overrides, requires future callbacks and rejects Pending on a new attempt", () => {
  expect(responseWorkflow["Wrong number"]).toEqual({ status: "Contacted", action: "Find and update mobile number" })
  const schema = followUpSchema(today)
  expect(schema.safeParse({ ...attempt, response: "Quotation sent", status: "Completed" }).success).toBe(true)
  expect(schema.safeParse(attempt).success).toBe(false)
  expect(schema.safeParse({ ...attempt, status: "Scheduled", nextDate: today }).success).toBe(false)
  expect(schema.safeParse({ ...attempt, status: "Scheduled", nextDate: "2026-12-08" }).success).toBe(true)
})
