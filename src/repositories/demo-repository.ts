import type { DemoState, FollowUpInput, Settings } from "../domain/types"
import type { previewImport, previewItemImport } from "../services/imports"
import type { PurchasingNature, ReportType } from "../domain/products/types"

export interface DemoRepository {
  load(): Promise<DemoState>
  saveFollowUp(customerId: string, purchaseDate: string | null, input: FollowUpInput, expectedReasonIds?: string[]): Promise<DemoState>
  previewImport(reportType?: ReportType): Promise<ReturnType<typeof previewImport> | ReturnType<typeof previewItemImport>>
  confirmImport(reportType?: ReportType): Promise<DemoState>
  saveProduct(productId: string, categoryId: string, nature: PurchasingNature): Promise<DemoState>
  saveSettings(settings: Settings): Promise<DemoState>
  markNotificationsRead(ids: string[]): Promise<DemoState>
  reset(): Promise<DemoState>
}
