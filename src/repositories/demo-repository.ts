import type {
  DemoState, FollowUpAuditEntry, FollowUpInput, FollowUpOutcome, FollowUpV2Config,
  ImportDeletionPreview, PriorityLevel, ProspectReason, Settings, VerificationStatus,
} from "../domain/types"
import type { ImportPreview } from "../services/imports"
import type { ProductRatesInput, PurchasingNature, ReportType } from "../domain/products/types"
import type { WorkbookRepository } from "../services/workbook-types"

export interface MobileEdit { before: string[]; after: string[] }

export interface ImportReview { preview: ImportPreview; replacements?: number[] }

export interface FollowUpV2ExtraInput {
  outcome?: FollowUpOutcome
  customerRequirements?: string
  nextTime?: string
  nextAction?: string
  priority?: PriorityLevel
  verificationStatus?: VerificationStatus
  prospectReason?: ProspectReason | null
  suspendUntil?: string | null
  autoFollowupDisabled?: boolean
  creditedUserId?: string
  expectedLatestEventId?: string | null
}

export interface DemoRepository {
  workbook?: WorkbookRepository
  previewImportDeletion?(id: string): Promise<ImportDeletionPreview>
  confirmImportDeletion?(id: string, revision: string): Promise<DemoState>
  load(): Promise<DemoState>
  saveFollowUp(customerId: string, purchaseDate: string | null, input: FollowUpInput, expectedReasonIds?: string[], mobileEdit?: MobileEdit, submissionId?: string, v2Extra?: FollowUpV2ExtraInput): Promise<DemoState>
  deleteFollowUp?(customerId: string, eventId: string): Promise<DemoState>
  saveCustomerMobiles(customerId: string, edit: MobileEdit): Promise<DemoState>
  saveCustomerContact?(customerId: string, mobiles: string[], email: string): Promise<DemoState>
  saveFollowUpV2Config?(config: Partial<FollowUpV2Config>): Promise<DemoState>
  assignCustomers?(assignments: Array<{ customerId: string; assignedTo: string | null }>): Promise<DemoState>
  overrideCustomerPriority?(customerId: string, priority: PriorityLevel | null): Promise<DemoState>
  updateCustomerVerification?(customerId: string, patch: { verificationStatus: VerificationStatus; verificationNotes?: string; prospectReason?: ProspectReason | null; clearSuspension?: boolean }): Promise<DemoState>
  getCustomerAuditLog?(customerId: string): Promise<FollowUpAuditEntry[]>
  previewImport(reportType?: ReportType): Promise<ImportPreview>
  confirmImport(reportType?: ReportType, review?: ImportReview): Promise<DemoState>
  saveProduct(productId: string, categoryId: string, nature: PurchasingNature, rates?: ProductRatesInput): Promise<DemoState>
  saveSettings(settings: Settings): Promise<DemoState>
  markNotificationsRead(ids: string[]): Promise<DemoState>
  reset(): Promise<DemoState>
}
