import { createDemoState } from "../src/data/demo/seed"
import type { DemoState, ImportRecord } from "../src/domain/types"
import { applyWorkbook, planWorkbook } from "../src/services/workbook-import"
import type { WorkbookCell } from "../src/services/workbook-types"
import { compactColumns, fictionalParty, fictionalProduct, invoiceCells, itemColumns, reportIntro } from "./workbook-fixtures"

const sheet = (name: string, rows: WorkbookCell[][]) => ({
  name, date1904: false, rows: rows.map((cells, index) => ({ cells, row: index + 1 })),
})
export const deletingToday = "2026-12-07"
export const testBills = { shared: "DELETE-SHARED", removed: "DELETE-ONLY", unrelated: "KEEP-ONLY" }

export function deletionFixture() {
  const base = { ...createDemoState(), mode: "live" as const,
    coverage: { invoice: "2026-11-30", items: "2026-11-30" },
    coverageStart: { invoice: "2026-11-01", items: "2026-11-01" },
  }
  const first = planWorkbook(base, [sheet("First November report", [...reportIntro, compactColumns,
    invoiceCells(compactColumns, testBills.shared), invoiceCells(compactColumns, testBills.removed)])], "invoice", deletingToday)
  const withFirst = applyWorkbook(base, first, "2026-12-01T10:00:00Z")
  const second = planWorkbook(withFirst, [sheet("Second November report", [...reportIntro, compactColumns,
    invoiceCells(compactColumns, testBills.shared), invoiceCells(compactColumns, testBills.unrelated)])], "invoice", deletingToday)
  const withOverlap = applyWorkbook(withFirst, second, "2026-12-02T10:00:00Z")
  const itemPlan = planWorkbook(withOverlap, [sheet("Items for selected invoice", [...reportIntro, itemColumns, [fictionalParty],
    [testBills.removed, "15/11/2026", testBills.removed, fictionalProduct, "I", 1.5, 10, 15]])], "items", deletingToday)
  const withItems = applyWorkbook(withOverlap, itemPlan, "2026-12-03T10:00:00Z")
  const unrelatedPlan = planWorkbook(withItems, [sheet("Other item report", [...reportIntro, itemColumns, [fictionalParty],
    [testBills.unrelated, "15/11/2026", testBills.unrelated, fictionalProduct, "I", 2.5, 10, 25]])], "items", deletingToday)
  const state = applyWorkbook(withItems, unrelatedPlan, "2026-12-04T10:00:00Z")
  const legacy: ImportRecord = {
    id: "legacy-invoice", fileName: "Earlier fictional invoice report", reportType: "invoice",
    importedAt: "2026-11-01T00:00:00Z", added: 20, duplicates: 0, rejected: 0,
  }
  const customerId = first.newCustomers[0].id
  const input: DemoState = {
    ...state,
    imports: state.imports.map(run => ({
      ...run, fileName: run.workbook?.sheets[0] ?? run.fileName,
    })).concat(legacy),
    followUps: [...state.followUps, {
      id: "deletion-test-callback", customerId, purchaseDate: "2026-11-15", response: "Awaiting response",
      followUpBy: "Fictional teammate", communicationMethod: "Phone Call", contactDate: "2026-11-20",
      nextDate: "2026-12-28", status: "Scheduled", remarks: "Please call after the office opens.",
    }],
    customers: state.customers.map(customer => customer.id === customerId ? { ...customer, mobileNumbers: ["9000012345"] } : customer),
    products: state.products.map(product => product.name !== fictionalProduct ? product : {
      ...product, categoryId: state.categories[0].id, nature: "Recurring Consumable",
    }),
  }
  return { state: input, first: first.result.id, second: second.result.id, items: itemPlan.result.id,
    unrelatedItems: unrelatedPlan.result.id, legacy: legacy.id, customerId }
}
