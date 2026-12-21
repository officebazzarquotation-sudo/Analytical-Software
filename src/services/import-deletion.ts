import { addDays } from "../domain/dates"
import type { TransactionReportType } from "../domain/products/types"
import type { DemoState, ImportDeletionPreview, ImportRecord } from "../domain/types"

const legacy = "This import lacks enough record-level provenance to reverse it safely."
type DeletionCounts = Omit<ImportDeletionPreview, "revision">
type Transaction = { key: string; origin?: string; day?: string }

export function planImportDeletion(state: DemoState, id: string) {
  const record = state.imports.find(run => run.id === id)
  if (!record) throw new Error("This import is no longer active.")

  const keys = new Set<string>()
  const preview: DeletionCounts = { eligible: 0, shared: 0, dependent: 0 }
  const plan = { record, keys, preview, days: [] as (string | undefined)[] }
  const block = (reason: string) => {
    keys.clear()
    preview.eligible = 0
    preview.blocked = reason
    return plan
  }
  if (record.reportType === "mobiles") return block("Customer mobile imports cannot be reversed because previous contact details are not versioned.")
  if (record.reportType === "invoice" && !record.duplicateRefs) return block(legacy)
  if (record.duplicates && !record.duplicateRefs) return block("This import lacks record-level references for its overlapping transactions.")

  const transactions: Transaction[] = record.reportType === "invoice"
    ? state.invoices.map(invoice => ({ key: invoice.source.billNo, origin: invoice.importBatch, day: invoice.source.billDate }))
    : state.invoiceItems.map(item => ({ key: item.id, origin: item.source.batch, day: item.source.billDate }))
  const own = transactions.filter(transaction => transaction.origin === id)
  if (own.length !== record.added || (!record.workbook && record.reportType === "items" &&
    !state.invoiceItems.filter(item => item.source.batch === id).every(item =>
      item.id === id + ":" + item.source.sheet + ":" + item.source.row))) return block(legacy)

  const selected = new Set([...own.map(transaction => transaction.key), ...(record.duplicateRefs ?? [])])
  if (!selected.size) return block(legacy)
  const targets = transactions.filter(transaction => selected.has(transaction.key))
  if (targets.length !== selected.size || new Set(targets.map(transaction => transaction.key)).size !== selected.size)
    return block("Some transaction references are missing or ambiguous. This import cannot be reversed safely.")

  const others = state.imports.filter(run => run.id !== id && run.reportType === record.reportType)
  const otherRefs = new Set(others.flatMap(run => run.duplicateRefs ?? []))
  const unmapped = others.filter(run => run.duplicates > 0 && !run.duplicateRefs)
  const archived = new Map(state.deletedImports?.map(entry => [entry.record.id, entry.record]))
  let unknownOverlap = false
  for (const transaction of targets) {
    const origin = transaction.origin === id ? record : archived.get(transaction.origin ?? "")
    if (!origin || otherRefs.has(transaction.key)) {
      preview.shared++
    } else if (unmapped.some(run => !(Date.parse(run.importedAt) < Date.parse(origin.importedAt)))) {
      unknownOverlap = true
    } else {
      keys.add(transaction.key)
      plan.days.push(transaction.day)
    }
  }

  if (record.reportType === "invoice") {
    let hasBlockingItems = false
    for (const item of state.invoiceItems) {
      if (selected.has(item.invoiceBillNo)) preview.dependent++
      if (keys.has(item.invoiceBillNo)) hasBlockingItems = true
    }
    if (hasBlockingItems) return block("Saved item lines depend on these invoices. Reverse the related itemwise imports first.")
  }
  if (unknownOverlap) return block("Another import has untracked duplicates that may share these transactions.")
  preview.eligible = keys.size
  return plan
}

function revisedCoverage(state: DemoState, type: TransactionReportType, record: ImportRecord, days: (string | undefined)[]) {
  const end = state.coverage[type]
  if (!end || !days.length) return { coverage: state.coverage, coverageStart: state.coverageStart }
  const start = state.coverageStart?.[type]
  const affected = [...days]
  if (record.coverageThrough && (!start || record.coverageThrough >= start)) {
    const cutoffFrom = start && record.reportedFrom && record.reportedFrom < start ? start : record.reportedFrom
    affected.push(cutoffFrom)
  }
  let next = end
  for (const day of affected) {
    if (!day) { next = ""; break }
    if (day <= next && (!start || day >= start)) next = start && day > start ? addDays(day, -1) : ""
  }
  if (next === end) return { coverage: state.coverage, coverageStart: state.coverageStart }
  const coverageStart = { ...state.coverageStart }
  if (!next) delete coverageStart[type]
  return { coverage: { ...state.coverage, [type]: next }, coverageStart }
}

export function applyImportDeletion(state: DemoState, plan: ReturnType<typeof planImportDeletion>, deletedAt: string, backup: string): DemoState {
  const { record, keys, preview, days } = plan
  if (preview.blocked || record.reportType === "mobiles") throw new Error(preview.blocked ?? legacy)
  return {
    ...state,
    ...revisedCoverage(state, record.reportType, record, days),
    invoices: record.reportType === "invoice" ? state.invoices.filter(invoice => !keys.has(invoice.source.billNo)) : state.invoices,
    invoiceItems: record.reportType === "items" ? state.invoiceItems.filter(item => !keys.has(item.id)) : state.invoiceItems,
    imports: state.imports.filter(run => run.id !== record.id),
    deletedImports: [{ record, deletedAt, backup, removed: keys.size, shared: preview.shared, dependent: preview.dependent }, ...(state.deletedImports ?? [])],
  }
}
