import { expect, it } from "vitest"
import { createDemoState, importFixture } from "../../src/data/demo/seed"
import { DEMO_TODAY, addDays } from "../../src/domain/dates"
import { summarizeInvoices } from "../../src/domain/financial/invoices"
import { createLocalRepository, STORAGE_KEY } from "../../src/repositories/mock/local-repository"
import { previewImport, previewItemImport } from "../../src/services/imports"
import { previewMobileImport } from "../../src/services/mobile-import"

function repositoryFixture() {
  const memory = new Map<string, string>()
  const clock = { today: DEMO_TODAY }
  const open = () => createLocalRepository({
    getItem: key => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value) },
  }, () => clock.today)
  return { open, clock, memory }
}

it("reconciles invoice preview counts and only totals valid new records", () => {
  const state = createDemoState()
  const invoices = importFixture()
  const preview = previewImport(state, DEMO_TODAY)
  expect(preview).toMatchObject({ total: 6, added: 3, duplicates: 1, review: 1, rejected: 1, unmatched: 0 })
  expect(preview.totals).toEqual(summarizeInvoices(invoices.slice(0, 3)))
  expect(preview.rows.filter(row => row.status === "Ready").map(row => row.invoice.source).map(source =>
    [source.stateTaxAmount !== null, source.integratedTaxAmount !== null])).toEqual([[true, false], [false, true], [false, false]])
  const invoice = invoices[0]
  const invalid = [
    { ...invoice, source: { ...invoice.source, partyName: "" } },
    { ...invoice, source: { ...invoice.source, billDate: "2026-02-30" } },
    { ...invoice, source: { ...invoice.source, billAmount: -100 } },
    { ...invoice, customerId: "unknown-demo-account" },
  ]
  expect(previewImport(state, DEMO_TODAY, invalid).rows.map(row => row.status))
    .toEqual(["Rejected", "Rejected", "Rejected", "Unmatched"])
  expect(previewImport(state, DEMO_TODAY, [invoice, { ...invoice, source: { ...invoice.source, billAmount: 500 } }]).added).toBe(0)
})

it("holds ambiguous item links and conflicting stored source rows for review", async () => {
  const { open } = repositoryFixture()
  const state = await open().confirmImport("invoice")
  const bill = state.invoices.find(invoice => invoice.source.billNo === "DEMO-IMP-001")!
  const ambiguous = previewItemImport({ ...state, invoices: [...state.invoices, bill] }, DEMO_TODAY)
  expect(ambiguous.rows.filter(row => row.item.invoiceBillNo === bill.source.billNo).map(row => row.status))
    .toEqual(["Requires review", "Requires review", "Requires review"])
  const stored = await open().confirmImport("items")
  const item = stored.invoiceItems.find(row => row.invoiceBillNo === "DEMO-IMP-001")!
  expect(previewItemImport(stored, DEMO_TODAY, [{ ...item, amountPaise: item.amountPaise + 100 }]).rows[0].status)
    .toBe("Requires review")
})

it("uses full normalized names and handles ambiguous, duplicate and formatted contact records", () => {
  const state = createDemoState()
  const prototype = previewMobileImport(state)
  expect(prototype).toMatchObject({ total: 9, added: 2, duplicates: 1, unmatched: 1, review: 3, rejected: 2, matched: 7 })
  const added = prototype.rows[0]
  expect(added).toMatchObject({ customer: { id: "ob-5" }, proposed: ["DEMO-05-X", "DEMO-05-Y"], status: "Ready" })
  const ambiguous = { ...state, customers: [...state.customers, { ...state.customers[4], id: "demo-ambiguous" }] }
  expect(previewMobileImport(ambiguous).rows[0]).toMatchObject({ issue: "ambiguous", status: "Requires review" })
  const formatted = previewMobileImport(state, [
    { partyName: "Fablegrove Distributors", mobile: "+999 (000) 000-0000, +9990000000000" },
    { partyName: "Copperfern Products", mobile: "+999 000 0000000" },
  ])
  expect(formatted.added).toBe(2)
  expect(formatted.rows[0].proposed).toEqual(["+9990000000000"])
})

it("fills blank contacts, protects manually edited lists, and records approved replacements separately", async () => {
  const { open } = repositoryFixture()
  const initial = await open().load()
  const first = await open().previewImport("mobiles")
  const filled = await open().confirmImport("mobiles", { preview: first })
  expect(filled.customers[4].mobileNumbers).toEqual(["DEMO-05-X", "DEMO-05-Y"])
  expect(filled.customers[0].mobileNumbers).toEqual(initial.customers[0].mobileNumbers)
  expect(filled.imports[0]).toMatchObject({ reportType: "mobiles", total: 9, added: 2, unmatched: 1, replacements: 0 })
  const reviewed = await open().previewImport("mobiles")
  await open().saveCustomerMobiles("ob-1", { before: initial.customers[0].mobileNumbers!, after: ["DEMO-01-Z"] })
  await expect(open().confirmImport("mobiles", { preview: reviewed, replacements: [2] })).rejects.toThrow("Records changed since the preview")
  expect((await open().load()).customers[0].mobileNumbers).toEqual(["DEMO-01-Z"])
  const newPreview = await open().previewImport("mobiles")
  const replaced = await open().confirmImport("mobiles", { preview: newPreview, replacements: [2] })
  expect(replaced.customers[0].mobileNumbers).toEqual(["DEMO-01-X"])
  expect(replaced.imports[0]).toMatchObject({ added: 1, replacements: 1 })
  expect(replaced).toMatchObject({ invoices: initial.invoices, invoiceItems: initial.invoiceItems,
    followUps: initial.followUps, coverage: initial.coverage, settings: initial.settings })
})

it("keeps transport reports, contact edits, partial coverage and prior history independent across retries", async () => {
  const { open, clock, memory } = repositoryFixture()
  const initial = await open().load()
  const legacy = { id: "legacy-run", fileName: "Old fictional import", importedAt: "2026-12-06T00:00:00.000Z", added: 2,
    duplicates: 1, rejected: 3, reportType: "items" as const }
  memory.set(STORAGE_KEY, JSON.stringify({ ...initial, imports: [legacy] }))
  await open().confirmImport("mobiles")
  const before = await open().load()
  clock.today = addDays(DEMO_TODAY, 3)
  const preview = await open().previewImport("invoice")
  const [first, second] = await Promise.allSettled([
    open().confirmImport("invoice", { preview }), open().confirmImport("invoice", { preview }),
  ])
  expect([first.status, second.status]).toEqual(["fulfilled", "rejected"])
  const saved = await open().confirmImport("items")
  expect(saved.customers).toEqual(before.customers)
  expect(saved.followUps).toEqual(before.followUps)
  expect(saved.coverage).toEqual(initial.coverage)
  expect(saved.imports[0]).toMatchObject({ latestTransaction: clock.today, coverageThrough: DEMO_TODAY, added: 9 })
  expect(saved.imports.at(-1)).toEqual(legacy)
  clock.today = addDays(clock.today, 1)
  expect(await open().previewImport("invoice")).toMatchObject({ added: 0, duplicates: 4, review: 1 })
  expect(await open().load()).toEqual(saved)
})
