import { describe, expect, it } from "vitest"
import { addDays, defaultPeriod, DEMO_TODAY, kolkataDate } from "../../src/domain/dates"
import { calculateAmounts, summarizeInvoices } from "../../src/domain/financial/invoices"
import { followUpQueues } from "../../src/domain/follow-ups/follow-ups"
import { invoicesInPeriod } from "../../src/domain/financial/reporting"
import type { DemoState, FollowUpInput } from "../../src/domain/types"
import { createLocalRepository, STORAGE_KEY } from "../../src/repositories/mock/local-repository"
import { customerOverview, notifications } from "../../src/services/selectors"

function fixture() {
  const memory = new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value) },
  }
  const open = () => createLocalRepository(storage, () => DEMO_TODAY)
  return { memory, open, repository: open() }
}

const rowFor = (state: DemoState, id: string, today = DEMO_TODAY) =>
  customerOverview(state, today).find(row => row.customer.id === id)!

describe("local demo repository", () => {
  it("appends attributed interactions to one task and preserves legacy records", async () => {
    const { repository, open } = fixture()
    const before = await repository.load()
    const account = rowFor(before, "ob-4")
    const input: FollowUpInput = {
      response: "Awaiting response", status: "Contacted", contactDate: DEMO_TODAY, remarks: "", nextDate: "",
      followUpBy: "  Demo Colleague  ", communicationMethod: "WhatsApp",
    }
    await expect(repository.saveFollowUp("ob-4", account.activity.last, { ...input, followUpBy: "  " })).rejects.toThrow("enter a name")
    await expect(repository.saveFollowUp("ob-4", account.activity.last, { ...input, communicationMethod: undefined! })).rejects.toThrow("Select a communication method")
    const first = await repository.saveFollowUp("ob-4", account.activity.last, input)
    const second = await open().saveFollowUp("ob-4", account.activity.last, {
      ...input, followUpBy: "Divya", communicationMethod: "Email",
    })
    expect(second.followUps.slice(0, -1)).toEqual(first.followUps)
    expect(second.followUps.slice(0, -2)).toEqual(before.followUps)
    expect(first.followUps.at(-1)).toMatchObject({ followUpBy: "Demo Colleague", createdAt: expect.any(String) })
    expect(second.followUps.at(-1)).toMatchObject({ taskId: first.followUps.at(-1)?.taskId, followUpBy: "Divya", communicationMethod: "Email" })
    expect(rowFor(await open().load(), "ob-4").followUp).toMatchObject({
      tab: "in-progress", currentInteraction: { followUpBy: "Divya", communicationMethod: "Email" },
    })
  })
  it("appends follow-up history, updates callback dates and persists independently of purchase status", async () => {
    const { repository, open } = fixture()
    const before = await repository.load()
    const id = "ob-4"
    const customer = rowFor(before, id)
    expect(customer.followUp.immediate).toBe(true)

    const next: FollowUpInput = {
      status: "Scheduled", nextDate: addDays(DEMO_TODAY, 3), followUpBy: "Sowmiya", communicationMethod: "Phone Call", contactDate: DEMO_TODAY, response: "Order expected", remarks: "Try again after lunch.",
    }
    const updated = await repository.saveFollowUp(id, customer.activity.last, next)
    expect(updated.followUps).toHaveLength(before.followUps.length + 1)
    expect(updated.followUps.slice(0, -1)).toEqual(before.followUps)
    const reopened = await open().load()
    expect(reopened).toEqual(updated)
    expect(rowFor(reopened, id).activity).toEqual(customer.activity)
    expect(rowFor(reopened, id).followUp).toMatchObject({
      status: "Scheduled", lastContact: DEMO_TODAY, nextDate: next.nextDate, immediate: false,
    })
    expect(rowFor(reopened, id, next.nextDate).followUp.immediate).toBe(true)
    expect(rowFor(reopened, id, addDays(next.nextDate, 1)).followUp.immediate).toBe(true)

    const completed = await repository.saveFollowUp(id, customer.activity.last, {
      ...next, status: "Completed", nextDate: "", remarks: "Conversation completed.",
    })
    expect(completed.followUps.slice(-2).map(event => event.status)).toEqual(["Scheduled", "Completed"])
    expect(rowFor(completed, id).followUp.immediate).toBe(false)
    expect(rowFor(completed, id).activity).toEqual(customer.activity)
  })

  it("validates before writing and applies one conversation and mobile edit per submission", async () => {
    const { repository, open } = fixture()
    const before = await repository.load()
    const account = rowFor(before, "ob-1")
    const input: FollowUpInput = {
      followUpBy: "Sowmiya", communicationMethod: "Phone Call", contactDate: DEMO_TODAY, status: "Scheduled", nextDate: "", response: "Quotation required", remarks: "Send a quotation.",
    }
    const edit = { before: account.customer.mobileNumbers ?? [], after: ["DEMO-91-A"] }
    const save = (next: FollowUpInput) => open().saveFollowUp(account.customer.id, account.activity.last, next,
      account.followUp.allReasons.map(reason => reason.id), edit, "test-one-dialog")
    await expect(save(input)).rejects.toThrow("Enter a callback date")
    expect(await open().load()).toEqual(before)
    const request = { ...input, nextDate: "2027-04-01" }
    const [first, retry] = await Promise.all([save(request), save(request)])
    expect(retry).toEqual(first)
    const stored = await repository.load()
    expect(stored.followUps.slice(0, -1)).toEqual(before.followUps)
    expect(stored.followUps.at(-1)).toMatchObject(request)
    expect(stored.followUps).toHaveLength(before.followUps.length + 1)
    expect(rowFor(stored, "ob-1").customer.mobileNumbers).toEqual(["DEMO-91-A"])
  })

  it("moves a callback and its notice at Kolkata midnight across the month and financial year", async () => {
    const { repository } = fixture()
    const before = await repository.load()
    const account = rowFor(before, "ob-1")
    const state = await repository.saveFollowUp(account.customer.id, account.activity.last, {
      followUpBy: "Sowmiya", communicationMethod: "Phone Call", contactDate: DEMO_TODAY, nextDate: "2027-04-01", status: "Scheduled", response: "Order expected", remarks: "Check again in April.",
    })
    const earlier = kolkataDate(new Date("2027-03-31T18:29:59Z"))
    const midnight = kolkataDate(new Date("2027-03-31T18:30:00Z"))
    expect([earlier, midnight]).toEqual(["2027-03-31", "2027-04-01"])
    const rows = (date: string) => customerOverview(state, date)
    const queues = (date: string) => followUpQueues(rows(date).map(row => row.followUp))
    expect(queues(earlier).scheduled.filter(row => row.customer.id === "ob-1")).toHaveLength(1)
    expect(queues(midnight).scheduled.some(row => row.customer.id === "ob-1")).toBe(false)
    expect(queues(midnight)["quotation-order"].filter(row => row.customer.id === "ob-1")).toHaveLength(1)
    expect(queues(midnight).all.filter(row => row.customer.id === "ob-1")).toHaveLength(1)
    expect(rowFor(state, "ob-1", midnight).activity).toEqual(account.activity)
    expect(notifications(state, rows(midnight), midnight)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "today:ob-1:2027-04-01", kind: "today" }),
    ]))
  })

  it("creates a follow-up from an account without prior history", async () => {
    const { repository } = fixture()
    const before = await repository.load()
    const customer = rowFor(before, "ob-14")
    expect(customer.followUp.visible).toBe(false)
    const after = await repository.saveFollowUp(customer.customer.id, customer.activity.last, {
      status: "Contacted", response: "No response", followUpBy: "Sowmiya", communicationMethod: "Phone Call", contactDate: DEMO_TODAY, nextDate: "", remarks: "",
    })
    expect(rowFor(after, "ob-14").followUp).toMatchObject({ visible: true, lastContact: DEMO_TODAY, status: "Contacted" })
  })

  it("imports valid new invoices, clears the account alert, retains item alerts and rejects retries", async () => {
    const { repository, open } = fixture()
    const before = await repository.load()
    const id = "ob-4"
    const customer = rowFor(before, id)
    const preview = await repository.previewImport()
    if (preview.reportType !== "invoice") throw new Error("Expected an invoice report.")
    expect(preview).toMatchObject({ added: 3, duplicates: 1, rejected: 1 })
    expect(customer.activity.overdue).toBeGreaterThan(0)
    const result = await repository.confirmImport()
    const period = defaultPeriod(before.settings.financialYear)
    const oldReport = summarizeInvoices(invoicesInPeriod(before.invoices, period))
    const newReport = summarizeInvoices(invoicesInPeriod(result.invoices, period))
    const sumAdded = preview.rows.filter(row => row.status === "Ready").reduce((sum, row) => sum + calculateAmounts(row.invoice.source).net, 0)
    expect(newReport.invoiceCount).toBe(oldReport.invoiceCount + 3)
    expect(newReport.net).toBe(oldReport.net + sumAdded)
    expect(rowFor(result, id).activity).toMatchObject({ overdue: 0, status: "Active", last: DEMO_TODAY })
    expect(rowFor(result, id).followUp.reasons.map(reason => reason.id)).toEqual(
      customer.followUp.reasons.filter(reason => !reason.id.startsWith("customer:")).map(reason => reason.id),
    )
    expect(rowFor(result, id).followUp.immediate).toBe(true)
    expect(result.followUps).toEqual(before.followUps)
    expect((await open().load()).imports).toHaveLength(1)
    expect(await open().previewImport()).toMatchObject({ added: 0, duplicates: 4, rejected: 1 })
    await expect(open().confirmImport()).rejects.toThrow("no new invoices")
    await expect(open().saveFollowUp(id, customer.activity.last, {
      followUpBy: "Sowmiya", communicationMethod: "Phone Call", contactDate: DEMO_TODAY, status: "Contacted", response: "Other", remarks: "", nextDate: "",
    })).rejects.toThrow("newer purchase")
  })

  it("persists notification reads and settings and restores the original records on reset", async () => {
    const { repository, open } = fixture()
    const initial = await repository.load()
    const notices = notifications(initial, customerOverview(initial, DEMO_TODAY), DEMO_TODAY)
    expect(new Set(notices.map(notice => notice.kind))).toEqual(new Set(["today", "callback", "purchase"]))
    await repository.markNotificationsRead([notices[0].id, notices[0].id])
    await repository.saveSettings({ ...initial.settings, companyName: "Fictional Workspace", theme: "dark" })
    expect(await open().load()).toMatchObject({
      readNotifications: [notices[0].id], settings: { companyName: "Fictional Workspace", theme: "dark" },
    })
    expect(await repository.reset()).toEqual(initial)
  })

  it("reports unreadable storage and supports a clean reset", async () => {
    const { repository, memory } = fixture()
    memory.set(STORAGE_KEY, "{")
    await expect(repository.load()).rejects.toThrow("could not be read")
    expect((await repository.reset()).customers).toHaveLength(30)
  })
})
