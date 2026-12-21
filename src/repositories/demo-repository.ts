import type { DemoState, FollowUpInput, ImportDeletionPreview, Settings } from "../domain/types"
import type { ImportPreview } from "../services/imports"
import type { PurchasingNature, ReportType } from "../domain/products/types"
import type { WorkbookRepository } from "../services/workbook-types"

export interface MobileEdit { before: string[]; after: string[] }

export interface ImportReview { preview: ImportPreview; replacements?: number[] }

export interface DemoRepository {
  workbook?: WorkbookRepository
  previewImportDeletion?(id: string): Promise<ImportDeletionPreview>
  confirmImportDeletion?(id: string, revision: string): Promise<DemoState>
  load(): Promise<DemoState>
  saveFollowUp(customerId: string, purchaseDate: string | null, input: FollowUpInput, expectedReasonIds?: string[], mobileEdit?: MobileEdit, submissionId?: string): Promise<DemoState>
  saveCustomerMobiles(customerId: string, edit: MobileEdit): Promise<DemoState>
  previewImport(reportType?: ReportType): Promise<ImportPreview>
  confirmImport(reportType?: ReportType, review?: ImportReview): Promise<DemoState>
  saveProduct(productId: string, categoryId: string, nature: PurchasingNature): Promise<DemoState>
  saveSettings(settings: Settings): Promise<DemoState>
  markNotificationsRead(ids: string[]): Promise<DemoState>
  reset(): Promise<DemoState>
}
