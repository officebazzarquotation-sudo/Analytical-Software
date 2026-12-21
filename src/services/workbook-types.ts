import type { TransactionReportType } from "../domain/products/types"
import type { DemoState } from "../domain/types"

export type WorkbookCell = string | number | null
export interface WorkbookSheet {
  name: string
  date1904: boolean
  rows: { row: number; cells: WorkbookCell[] }[]
}
export type WorkbookOutcome = "Duplicate" | "Changed" | "Invalid" | "Unmatched"
export interface WorkbookIssue {
  sheet: string
  row: number
  outcome: WorkbookOutcome
  reason: string
}
export interface WorkbookPreview {
  token: string
  sheets: string[]
  skipped: { sheet: string; reason: string }[]
  ranges: { sheet: string; from: string; to: string; basis?: "Declared" | "Observed" }[]
  warnings: string[]
  counts: { total: number; added: number; duplicate: number; changed: number; invalid: number; unmatched: number; ignored: number }
  sample: { sheet: string; row: number; bill: string; day: string; detail: string }[]
  issues: WorkbookIssue[]
}
export interface WorkbookRepository {
  openWorkbook(file: File): Promise<{ token: string; sheets: string[] }>
  previewWorkbook(token: string, type: TransactionReportType, sheets: string[]): Promise<WorkbookPreview>
  confirmWorkbook(token: string, previewId: string): Promise<DemoState>
  closeWorkbook(token: string): Promise<void>
}
