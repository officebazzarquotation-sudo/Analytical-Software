import { describe, expect, it } from "vitest"
import { createDemoState } from "../../src/data/demo/seed"
import { calculateAmounts, invoiceColumns } from "../../src/domain/financial/invoices"
import { applyWorkbook, planWorkbook } from "../../src/services/workbook-import"
import type { WorkbookCell } from "../../src/services/workbook-types"
import { compactColumns, fictionalParty, fictionalProduct, invoiceCells, itemColumns, reportIntro, serial } from "../workbook-fixtures"

const today = "2026-12-01"
const sheet = (name: string, cells: WorkbookCell[][]) => ({
  name, date1904: false, rows: cells.map((cells, i) => ({ row: i + 1, cells })).filter(row => row.cells.some(Boolean)),
})

describe("Miracle workbook import planning", () => {
  it("reads rearranged and compact columns, periods, serials, Indian dates and exact paise", () => {
    const state = createDemoState()
    const rearranged = [...invoiceColumns].reverse()
    const plan = planWorkbook(state, [
      sheet("November A", [...reportIntro, rearranged, invoiceCells(rearranged, "00042", serial("2026-11-15"))]),
      sheet("November B", [...reportIntro, compactColumns, invoiceCells(compactColumns, "X-00043")]),
      sheet("October", [["01/10/2026 - 02/10/2026"], compactColumns, invoiceCells(compactColumns, "X-44", "01/10/2026")]),
      sheet("Read me", [["Missing headers"]]), sheet("Blank", []),
    ], "invoice", today)
    expect(plan.preview.counts).toMatchObject({ total: 3, added: 3, invalid: 0 })
    expect(plan.preview.skipped).toEqual([
      { sheet: "Read me", reason: "Required report headers were not found." },
      { sheet: "Blank", reason: "Empty worksheet." },
    ])
    expect(plan.preview.warnings.join()).toMatch(/overlap.*|gap/)
    expect(plan.preview.warnings.join()).toContain("gap")
    expect(plan.preview.warnings.join()).toContain("overlap")
    expect(plan.newInvoices[0].source).toMatchObject({ billNo: "00042", billDate: "2026-11-15", poNo: "PO-X7", poDate: "2026-11-11", cessAmount: 1 })
    expect(plan.newInvoices[1].source).toMatchObject({ billNo: "X-00043", poNo: "", poDate: "", cessAmount: 0 })
    expect(calculateAmounts(plan.newInvoices[0].source)).toEqual({ gross: 10_000, gst: 1_002, net: 12_412 })
    const next = applyWorkbook(state, plan, today)
    expect(next.followUps).toBe(state.followUps)
    expect(next.coverage).toBe(state.coverage)
    expect(next.settings).toBe(state.settings)
    expect(next.customers[0]).toBe(state.customers[0])
    expect(next.categories).toBe(state.categories)
  })

  it("keeps saved invoices and separates changed, duplicate, and invalid records", () => {
    const rows = [compactColumns, invoiceCells(compactColumns, "EX-1"), invoiceCells(compactColumns, "EX-1"),
      invoiceCells(compactColumns, "EX-2"), invoiceCells(compactColumns, "EX-3", "31/11/2026")]
    const initial = createDemoState()
    const first = planWorkbook(initial, [sheet("Register", rows)], "invoice", today)
    expect(first.preview.counts).toMatchObject({ total: 4, added: 2, duplicate: 1, invalid: 1 })
    const saved = applyWorkbook(initial, first, today)
    const retry = planWorkbook(saved, [sheet("Register", rows)], "invoice", today)
    expect(retry.preview.counts).toMatchObject({ added: 0, duplicate: 3, invalid: 1 })
    const changed = planWorkbook(saved, [sheet("Register", [compactColumns,
      invoiceCells(compactColumns, "EX-1", "15/11/2026", 150),
      invoiceCells(compactColumns, "EX-4"), invoiceCells(compactColumns, "EX-4", "15/11/2026", 160),
    ])], "invoice", today)
    expect(changed.preview.counts).toMatchObject({ added: 0, changed: 3 })
    expect(() => applyWorkbook(saved, changed, today)).toThrow("no eligible")
    expect(saved.invoices.find(({ source }) => source.billNo === "EX-1")?.source.billAmount).toBe(12_412)
  })

  it("preserves repeated lines and holds unknown references, flags, quantities and changed sets", () => {
    const invoice = "EX-1"
    const initial = createDemoState()
    const state = applyWorkbook(initial, planWorkbook(initial, [sheet("Sale", [compactColumns, invoiceCells(compactColumns, invoice)])], "invoice", today), today)
    const line = [invoice, "15/11/2026", invoice, fictionalProduct, "I", 2.75, 10.075, 27.71]
    const rows = [itemColumns, [fictionalParty], line, line, [null, null, null, "Subtotal", null, null, null, 55.42],
      [invoice, "15/11/2026", "OTHER", fictionalProduct, "I", 2, 10, 20],
      [invoice, "15/11/2026", invoice, fictionalProduct, "R", 2, 10, 20],
      [invoice, "15/11/2026", invoice, fictionalProduct, "I", 0, 10, 20],
      [fictionalParty + " Annex"], line]
    const first = planWorkbook(state, [sheet("Product lines", rows), sheet("Overlap", rows.slice(0, 4))], "items", today)
    expect(first.preview.counts).toEqual({ total: 8, added: 2, duplicate: 2, changed: 0, invalid: 1, unmatched: 3, ignored: 6 })
    expect(first.newItems).toHaveLength(2)
    expect(first.newItems[0]).toMatchObject({ quantity: 2.75, ratePaise: 1008, source: { billNoA: invoice, billNoC: invoice, ri: "I" } })
    const saved = applyWorkbook(state, first, today)
    const repeat = planWorkbook(saved, [sheet("Product lines", rows)], "items", today)
    expect(repeat.preview.counts).toMatchObject({ added: 0, duplicate: 2 })
    const changed = planWorkbook(saved, [sheet("Product lines", [itemColumns, [fictionalParty], line, line, line])], "items", today)
    expect(changed.preview.counts).toMatchObject({ added: 0, changed: 3 })
    expect(saved.invoices).toEqual(state.invoices)
  })
})
