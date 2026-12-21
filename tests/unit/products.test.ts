import { describe, expect, it } from "vitest"
import { createDemoState, importFixture } from "../../src/data/demo/seed"
import { demoImportLines } from "../../src/data/demo/products"
import { addDays, DEMO_TODAY } from "../../src/domain/dates"
import { calculateAmounts, summarizeInvoices } from "../../src/domain/financial/invoices"
import { purchaseActivity } from "../../src/domain/products/activity"
import { createLocalRepository, STORAGE_KEY } from "../../src/repositories/mock/local-repository"
import { categorySummaries, customerPurchaseActivity, productFollowUpReasons, productSummaries, productTransactions } from "../../src/services/product-analytics"
import { customerOverview } from "../../src/services/selectors"

describe("product sales and purchasing", () => {
  it("shows verified purchase history without forecasting when item coverage is unconfirmed", () => {
    const records = productTransactions(createDemoState()).filter(row => row.customer.id === "ob-1")
    const activity = customerPurchaseActivity(records, "", DEMO_TODAY)
    expect(activity.length).toBeGreaterThan(0)
    expect(activity.every(row => row.last && row.occasions > 0 && !row.overdue && row.cycle === null && row.since === null)).toBe(true)
    expect(productFollowUpReasons(activity, "")).toEqual([])
  })

  it("reconciles fixture item amounts to every invoice gross and preserves decimal quantities", () => {
    const state = createDemoState()
    const rows = productTransactions(state)
    expect(rows).toHaveLength(state.invoiceItems.length)
    expect(new Set(rows.map(row => row.item.id)).size).toBe(rows.length)
    expect(state.categories).toHaveLength(9)
    for (const invoice of state.invoices) {
      expect(rows.filter(row => row.item.invoiceBillNo === invoice.source.billNo).reduce((sum, row) => sum + row.item.amountPaise, 0))
        .toBe(calculateAmounts(invoice.source).gross)
    }
    const gross = summarizeInvoices(state.invoices).gross
    expect(productSummaries(rows).reduce((sum, row) => sum + row.value, 0)).toBe(gross)
    expect(categorySummaries(rows).reduce((sum, row) => sum + row.value, 0)).toBe(gross)
    const cleaner = rows.find(row => row.product.id === "cleaner" && row.item.quantity === 5.25)!
    expect(productSummaries([cleaner])[0].quantity).toBe(5.25)
    const summary = categorySummaries([cleaner, cleaner])[0]
    expect(summary).toMatchObject({ products: 1, customers: 1, occasions: 1, share: 1 })
    expect(summary).not.toHaveProperty("quantity")
  })

  it("uses distinct dates, a fixed 7-day grace period, and confirmed coverage for overdue decisions", () => {
    const dates = ["2026-01-01", "2026-01-01", "2026-01-31", "2026-03-02", "2026-05-01", "2026-06-30"]
    expect(purchaseActivity(dates, "2026-08-13", "2026-12-07", "Usage-Based Consumable")).toMatchObject({
      cycle: 45, expected: "2026-08-14", graceDays: 7, graceEnd: "2026-08-21",
      start: "2026-08-14", end: "2026-08-21", occasions: 5, since: 44, variation: 30,
      overdue: false, overdueDays: 0, inGracePeriod: false, status: "On track",
    })
    expect(purchaseActivity(dates, "2026-08-14", "2026-12-07", "Usage-Based Consumable")).toMatchObject({
      expected: "2026-08-14", graceEnd: "2026-08-21",
      overdue: false, overdueDays: 0, inGracePeriod: false, status: "Purchase expected",
    })
    for (let day = 1; day <= 7; day++) {
      const coverage = addDays("2026-08-14", day)
      expect(purchaseActivity(dates, coverage, "2026-12-07", "Usage-Based Consumable")).toMatchObject({
        expected: "2026-08-14", graceDays: 7, graceEnd: "2026-08-21",
        overdue: false, overdueDays: 0, inGracePeriod: true, status: "Purchase expected",
      })
    }
    expect(purchaseActivity(dates, "2026-08-22", DEMO_TODAY, "Usage-Based Consumable")).toMatchObject({
      expected: "2026-08-14", graceDays: 7, graceEnd: "2026-08-21",
      overdue: true, overdueDays: 1, inGracePeriod: false, status: "Follow-up required",
    })
    expect(purchaseActivity([...dates, "2026-08-18"], "2026-08-25", DEMO_TODAY, "Usage-Based Consumable")).toMatchObject({
      last: "2026-08-18", cycle: 49, expected: "2026-10-06", graceEnd: "2026-10-13",
      overdue: false, overdueDays: 0, status: "On track",
    })
    expect(purchaseActivity([...dates, "2026-08-25"], "2026-08-25", DEMO_TODAY, "Usage-Based Consumable")).toMatchObject({
      last: "2026-08-25", cycle: 56, expected: "2026-10-20", graceEnd: "2026-10-27",
      overdue: false, overdueDays: 0, status: "On track",
    })
    expect(purchaseActivity(dates.slice(0, 3), DEMO_TODAY, DEMO_TODAY, "Recurring Service"))
      .toMatchObject({ cycle: null, expected: null, graceEnd: null, overdueDays: 0, status: "Insufficient history" })
    expect(purchaseActivity(["2026-01-01", "2026-01-11", "2026-01-21", "2026-01-31", "2026-05-01", "2026-08-01"],
      DEMO_TODAY, DEMO_TODAY, "Recurring Service")).toMatchObject({ cycle: null, start: null, expected: null, graceEnd: null, overdue: false, overdueDays: 0, pattern: "Irregular" })
    for (const nature of ["Durable", "Requirement-Based"] as const) {
      expect(purchaseActivity(dates, DEMO_TODAY, DEMO_TODAY, nature))
        .toMatchObject({ cycle: null, start: null, end: null, expected: null, graceEnd: null, overdue: false, overdueDays: 0, review: true })
    }
  })

  it("applies the fixed 7-day grace period consistently across category-level predictions", () => {
    const state = createDemoState()
    const rows = productTransactions(state).filter(row => row.customer.id === "ob-1" && row.product.id === "paper")
    const last = rows.reduce((max, row) => row.date > max ? row.date : max, "")
    const initial = customerPurchaseActivity(rows, DEMO_TODAY, DEMO_TODAY)
    const category = initial.find(row => row.scope === "Category" && row.id === "stationery")!
    const product = initial.find(row => row.scope === "Product" && row.id === "paper")!
    expect(category.cycle).toBe(product.cycle)
    expect(category.expected).toBe(addDays(last, category.cycle!))
    expect(category.graceDays).toBe(7)
    expect(category.graceEnd).toBe(addDays(category.expected!, 7))
    expect(product.graceEnd).toBe(category.graceEnd)

    const duringGrace = customerPurchaseActivity(rows, category.graceEnd!, DEMO_TODAY)
      .find(row => row.scope === "Category" && row.id === "stationery")!
    expect(duringGrace).toMatchObject({ overdue: false, overdueDays: 0, inGracePeriod: true })
    expect(productFollowUpReasons([duringGrace], category.graceEnd!)).toEqual([])

    const day8 = addDays(category.graceEnd!, 1)
    const overdue = customerPurchaseActivity(rows, day8, DEMO_TODAY)
      .find(row => row.scope === "Category" && row.id === "stationery")!
    expect(overdue).toMatchObject({ overdue: true, overdueDays: 1, inGracePeriod: false })
    expect(productFollowUpReasons([overdue], day8).some(reason => reason.id.startsWith("Category:stationery:"))).toBe(true)
  })

  it("keeps scoped reasons on an active account and clears only the purchased scope", () => {
    const state = createDemoState()
    const customer = state.customers[0]
    const before = customerOverview(state, DEMO_TODAY).find(row => row.customer.id === customer.id)!
    expect(before.activity.status).toBe("Active")
    expect(before.purchase.some(row => row.scope === "Product" && row.id === "paper" && row.overdue)).toBe(true)
    expect(before.purchase.some(row => row.scope === "Category" && row.id === "stationery" && row.overdue)).toBe(true)
    const paper = before.followUp.reasons.find(reason => reason.id.startsWith("Product:paper:"))!
    const category = before.followUp.reasons.find(reason => reason.id.startsWith("Category:stationery:"))!
    expect(before.followUp.immediate).toBe(true)

    const latest = before.invoices.find(inv => inv.source.billDate === before.activity.last)!
    const paperLine = { ...demoImportLines(latest)[0], productId: "paper" }
    const unrelated = { ...paperLine, id: paperLine.id + ":cleaning", productId: "cleaner" }
    const analyse = (invoiceItems: typeof state.invoiceItems) => customerOverview({ ...state, invoiceItems }, DEMO_TODAY)
      .find(row => row.customer.id === customer.id)!.followUp.reasons.map(reason => reason.id)
    expect(analyse([...state.invoiceItems, unrelated])).toEqual(expect.arrayContaining([paper.id, category.id]))
    expect(analyse([...state.invoiceItems, paperLine])).not.toContain(paper.id)
    expect(analyse([...state.invoiceItems, paperLine])).not.toContain(category.id)
    const later = customerOverview(state, addDays(DEMO_TODAY, 100)).find(row => row.customer.id === customer.id)!
    expect(later.activity.since).toBe(before.activity.since)
    expect(later.followUp.reasons).toEqual(before.followUp.reasons)
  })
})

describe("storage and item detail imports", () => {
  function fakeStorage() {
    const memory = new Map<string, string>()
    const open = () => createLocalRepository({
      getItem: key => memory.get(key) ?? null,
      setItem: (key, value) => { memory.set(key, value) },
    }, () => DEMO_TODAY)
    return { memory, open }
  }

  it("rejects unmatched lines, retains repeated product lines, and leaves company sales unchanged", async () => {
    const { open } = fakeStorage()
    const repository = open()
    expect(await repository.previewImport("items")).toMatchObject({ added: 0, duplicates: 1, unmatched: 10, rejected: 0 })
    const invoiceState = await repository.confirmImport("invoice")
    expect(await repository.previewImport("items")).toMatchObject({ added: 9, duplicates: 1, unmatched: 1, rejected: 0 })
    const result = await repository.confirmImport("items")
    const totals = summarizeInvoices(invoiceState.invoices)
    expect(summarizeInvoices(result.invoices)).toEqual(totals)
    expect(result.invoiceItems).toHaveLength(invoiceState.invoiceItems.length + 9)
    const rows = productTransactions(result).filter(row => row.item.invoiceBillNo === "DEMO-IMP-001")
    expect(rows.filter(row => row.product.id === "cleaner").map(row => row.item.quantity)).toEqual([4.75, 1.25])
    expect(productSummaries(rows).find(row => row.product.id === "cleaner")?.occasions).toBe(1)
    expect(productSummaries(productTransactions(result)).reduce((sum, row) => sum + row.value, 0)).toBe(totals.gross)
    expect(result.imports.map(record => record.reportType)).toEqual(["items", "invoice"])
    expect(result.coverage).toEqual(invoiceState.coverage)
    expect(await open().previewImport("items")).toMatchObject({ added: 0, duplicates: 10, unmatched: 1, rejected: 0 })
    await expect(open().confirmImport("items")).rejects.toThrow("no verified new item lines")
  })

  it("loads version one in place, keeps saved records and persists product master edits", async () => {
    const { memory, open } = fakeStorage()
    const { products, categories, invoiceItems, coverage, ...previous } = createDemoState()
    expect(products.length + categories.length + invoiceItems.length).toBeGreaterThan(0)
    expect(coverage.invoice).toBe(DEMO_TODAY)
    const customers = previous.customers.map(customer => ({
      ...customer, mobileNumbers: customer.id === "ob-2" ? [] : undefined,
    }))
    const saved = { ...previous, customers, version: 1, invoices: [...previous.invoices, importFixture()[0]],
      readNotifications: ["legacy-notice"], settings: { ...previous.settings, theme: "dark" },
      imports: [{ id: "legacy-import", fileName: "Demo invoices", importedAt: "2026-12-07T07:00:00Z", added: 1, duplicates: 0, rejected: 0 }] }
    memory.set(STORAGE_KEY, JSON.stringify(saved))
    const migrated = await open().load()
    expect(migrated).toMatchObject({ version: 2, invoices: saved.invoices, followUps: saved.followUps, settings: saved.settings,
      readNotifications: saved.readNotifications, imports: [{ ...saved.imports[0], reportType: "invoice" }] })
    expect(migrated.customers[0].mobileNumbers).toEqual(["DEMO-01-A", "DEMO-01-B"])
    expect(migrated.customers[1].mobileNumbers).toEqual([])
    expect(migrated.invoiceItems.every(item => item.invoiceBillNo !== "DEMO-IMP-001")).toBe(true)
    await open().saveProduct("paper", "pantry", "Requirement-Based")
    const restored = await open().load()
    expect(restored.products.find(product => product.id === "paper")).toMatchObject({ categoryId: "pantry", nature: "Requirement-Based" })
    expect(productTransactions(restored).find(row => row.product.id === "paper")?.category.id).toBe("pantry")
    expect(restored.followUps).toEqual(saved.followUps)
  })
})
