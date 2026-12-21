import { describe, expect, it } from "vitest"
import { defaultPeriod } from "../../src/domain/dates"
import { dashboardSummary } from "../../src/services/dashboard"
import { planImportDeletion, applyImportDeletion } from "../../src/services/import-deletion"
import { productTransactions } from "../../src/services/product-analytics"
import { customerOverview, notifications } from "../../src/services/selectors"
import { applyWorkbook, planWorkbook } from "../../src/services/workbook-import"
import { deletionFixture, deletingToday, testBills } from "../import-deletion-fixture"
import { fictionalParty, fictionalProduct, itemColumns } from "../workbook-fixtures"

const backup = "fictional.before-delete.bak"

describe("local import reversal", () => {
  it("blocks invoice dependencies, then removes eligible transactions and keeps exact shared records", () => {
    const { state, first, second, items, unrelatedItems } = deletionFixture()
    expect(state.imports.find(run => run.id === second)?.duplicateRefs).toEqual([testBills.shared])
    const blocked = planImportDeletion(state, first)
    expect(blocked.preview).toMatchObject({ eligible: 0, shared: 1, dependent: 1, blocked: expect.stringContaining("itemwise") })
    expect(() => applyImportDeletion(state, blocked, deletingToday, backup)).toThrow("itemwise")
    const withoutItems = applyImportDeletion(state, planImportDeletion(state, items), deletingToday, backup)
    expect(withoutItems.coverage).toEqual({ invoice: "2026-11-30", items: "2026-11-14" })
    expect(withoutItems.invoiceItems.some(item => item.source.batch === unrelatedItems)).toBe(true)
    expect(productTransactions(withoutItems).filter(row => row.product.name === fictionalProduct).map(row => row.item.quantity)).toEqual([2.5])
    const plan = planImportDeletion(withoutItems, first)
    expect(plan.preview).toEqual({ eligible: 1, shared: 1, dependent: 0 })
    const next = applyImportDeletion(withoutItems, plan, deletingToday, backup)
    expect(next.invoices.some(invoice => invoice.source.billNo === testBills.removed)).toBe(false)
    expect(next.invoices.some(invoice => invoice.source.billNo === testBills.shared)).toBe(true)
    expect(next.invoices.some(invoice => invoice.source.billNo === testBills.unrelated)).toBe(true)
    expect(next.followUps).toBe(state.followUps)
    expect(next.customers).toBe(state.customers)
    expect(next.products).toBe(state.products)
    expect(next.categories).toBe(state.categories)
    expect(next.coverage).toEqual({ invoice: "2026-11-14", items: "2026-11-14" })
    expect(next.deletedImports?.[0]).toMatchObject({ record: { id: first }, removed: 1, shared: 1, deletedAt: deletingToday, backup })
    expect(() => planImportDeletion(next, first)).toThrow("no longer active")
    expect(notifications(next, customerOverview(next, deletingToday), deletingToday).some(notice => notice.id === first)).toBe(false)
    const period = defaultPeriod(state.settings.financialYear)
    expect(dashboardSummary(next, customerOverview(next, deletingToday), period, deletingToday).totals.invoiceCount)
      .toBe(dashboardSummary(state, customerOverview(state, deletingToday), period, deletingToday).totals.invoiceCount - 1)

    const noOtherItems = applyImportDeletion(next, planImportDeletion(next, unrelatedItems), deletingToday, backup)
    const last = planImportDeletion(noOtherItems, second)
    expect(last.keys).toEqual(new Set([testBills.shared, testBills.unrelated]))
  })

  it("accepts verified legacy item IDs and blocks legacy invoices or later unmapped overlaps", () => {
    const { state, legacy, first, second, items } = deletionFixture()
    expect(planImportDeletion(state, legacy).preview.blocked).toContain("record-level provenance")
    const earlierItems = { ...state,
      imports: state.imports.map(run => run.id === items ? { ...run, workbook: undefined, duplicateRefs: undefined } : run),
      invoiceItems: state.invoiceItems.map(item => item.source.batch !== items ? item : {
        ...item, id: items + ":" + item.source.sheet + ":" + item.source.row,
      }),
    }
    expect(planImportDeletion(earlierItems, items).preview.eligible).toBe(1)
    const withoutItems = applyImportDeletion(state, planImportDeletion(state, items), deletingToday, backup)
    const opaque = { ...withoutItems, imports: withoutItems.imports.map(run => run.id === second ? { ...run, duplicateRefs: undefined } : run) }
    expect(planImportDeletion(opaque, first).preview.blocked).toContain("untracked duplicates")
    const truncated = { ...state, invoiceItems: state.invoiceItems.filter(item => item.source.batch !== items) }
    expect(planImportDeletion(truncated, items).preview.blocked).toContain("record-level provenance")
  })

  it("protects indistinguishable item lines from an overlapping batch and releases them when its last claim is removed", () => {
    const { state, items } = deletionFixture()
    const line = state.invoiceItems.find(item => item.source.batch === items)!
    const twin = { ...line, id: "fictional-identical-line", source: { ...line.source, row: line.source.row + 1 } }
    const repeated = { ...state, invoiceItems: [...state.invoiceItems, twin],
      imports: state.imports.map(run => run.id === items ? { ...run, added: 2 } : run) }
    const rows = [itemColumns, [fictionalParty],
      [testBills.removed, "15/11/2026", testBills.removed, fictionalProduct, "I", 1.5, 10, 15],
      [testBills.shared, "15/11/2026", testBills.shared, fictionalProduct, "I", 1, 20, 20],
    ]
    const overlap = planWorkbook(repeated, [{ name: "Overlapping items", date1904: false,
      rows: rows.map((cells, index) => ({ row: index + 1, cells })) }], "items", deletingToday)
    expect(overlap.result.duplicateRefs).toEqual([line.id, twin.id])
    const both = applyWorkbook(repeated, overlap, deletingToday)
    const first = planImportDeletion(both, items)
    expect(first.preview).toEqual({ eligible: 0, shared: 2, dependent: 0 })
    const next = applyImportDeletion(both, first, deletingToday, backup)
    expect(next.coverage).toEqual(state.coverage)
    const last = planImportDeletion(next, overlap.result.id)
    expect(last.keys).toEqual(new Set([line.id, twin.id, overlap.newItems[0].id]))
  })
})
