import { createHash, randomUUID } from "node:crypto"
import type { NeonQueryFunction } from "@neondatabase/serverless"
import { businessToday } from "../src/domain/dates"
import { followUpSchema, mobileNumbersSchema } from "../src/domain/follow-ups/follow-ups"
import {
  DEFAULT_V2_CONFIG, mapOutcomeToLegacyResponse, normalizeV2Config,
} from "../src/domain/follow-ups/v2"
import { PURCHASING_NATURES, unclassifiedCategory } from "../src/domain/products/types"
import type { InvoiceItem, Product, ProductCategory, PurchasingNature, ReportType, TransactionReportType } from "../src/domain/products/types"
import type {
  CommunicationMethod, Customer, CustomerFollowUpMeta, DemoState, FollowUpAuditEntry,
  FollowUpEvent, FollowUpInput, FollowUpOutcome, FollowUpV2Config,
  ImportDeletion, ImportRecord, Invoice, PriorityLevel, ProspectReason, Settings, VerificationStatus,
} from "../src/domain/types"
import { applyImportDeletion, planImportDeletion } from "../src/services/import-deletion"
import { applyWorkbook, planWorkbook } from "../src/services/workbook-import"
import type { MobileEdit } from "../src/repositories/demo-repository"
import { customerOverview } from "../src/services/selectors"
import type { UserRole } from "./auth"
import { reassessAfterInvoiceImport } from "./automation-engine"

type Sql = NeonQueryFunction<false, false>

const defaultSettings: Settings = {
  companyName: "OB Analytical Software",
  financialYear: 2026,
  amountType: "gross",
  dateFormat: "DD/MM/YYYY",
  theme: "light",
}

const MAX_INVOICE_CHUNK = 10_000
const MAX_ITEM_CHUNK = 15_000

function mapCustomer(row: { id: string; name: string; city: string; email?: string | null; mobile_numbers: string[] | null }): Customer {
  return {
    id: row.id,
    name: row.name,
    city: row.city ?? "",
    email: row.email ?? "",
    mobileNumbers: Array.isArray(row.mobile_numbers) ? row.mobile_numbers : [],
  }
}

function mapFollowUp(row: {
  id: string; customer_id: string; task_id: string | null; follow_up_by: string | null;
  communication_method: CommunicationMethod | null; communication_methods?: CommunicationMethod[] | null;
  contact_date: string; purchase_date: string | null;
  response: FollowUpEvent["response"]; remarks: string; next_date: string | null;
  status: FollowUpEvent["status"]; reason_ids: string[] | null; created_at: string | null;
  authenticated_account?: string | null; outcome?: FollowUpOutcome | null;
  customer_requirements?: string | null; next_time?: string | null; next_action?: string | null;
  priority?: PriorityLevel | null; previous_status?: FollowUpEvent["status"] | null;
  system_generated?: boolean | null; credited_user_id?: string | null;
}): FollowUpEvent {
  const methods = Array.isArray(row.communication_methods) && row.communication_methods.length > 0
    ? row.communication_methods
    : row.communication_method ? [row.communication_method] : undefined
  return {
    id: row.id,
    customerId: row.customer_id,
    taskId: row.task_id ?? undefined,
    followUpBy: row.follow_up_by ?? undefined,
    communicationMethod: row.communication_method ?? methods?.[0] ?? undefined,
    communicationMethods: methods,
    contactDate: row.contact_date,
    purchaseDate: row.purchase_date ?? null,
    response: row.response,
    remarks: row.remarks ?? "",
    nextDate: row.next_date ?? "",
    status: row.status,
    reasonIds: Array.isArray(row.reason_ids) ? row.reason_ids : [],
    createdAt: row.created_at ?? undefined,
    authenticatedAccount: row.authenticated_account ?? undefined,
    outcome: row.outcome ?? undefined,
    customerRequirements: row.customer_requirements ?? undefined,
    nextTime: row.next_time ?? undefined,
    nextAction: row.next_action ?? undefined,
    priority: row.priority ?? undefined,
    previousStatus: row.previous_status ?? undefined,
    systemGenerated: Boolean(row.system_generated),
    creditedUserId: row.credited_user_id ?? undefined,
  }
}

function mapMetaRow(row: {
  customer_id: string; assigned_to: string | null; assigned_at: string | null; assigned_by: string | null;
  owner_user_id?: string | null; assigned_user_id?: string | null; owner_assigned_at?: string | null;
  priority_override: PriorityLevel | null; verification_status: VerificationStatus;
  verification_notes: string | null; prospect_reason: ProspectReason | null;
  contact_suspended_until: string | null; auto_followup_disabled: boolean; updated_at: string | null;
}): CustomerFollowUpMeta {
  return {
    customerId: row.customer_id,
    assignedTo: row.assigned_to ?? null,
    assignedAt: row.assigned_at ?? null,
    assignedBy: row.assigned_by ?? null,
    ownerUserId: row.owner_user_id ?? null,
    assignedUserId: row.assigned_user_id ?? null,
    ownerAssignedAt: row.owner_assigned_at ?? null,
    priorityOverride: row.priority_override ?? null,
    verificationStatus: row.verification_status ?? "unverified",
    verificationNotes: row.verification_notes ?? "",
    prospectReason: row.prospect_reason ?? null,
    contactSuspendedUntil: row.contact_suspended_until ?? null,
    autoFollowupDisabled: Boolean(row.auto_followup_disabled),
    updatedAt: row.updated_at ?? null,
  }
}

function mapConfigRow(row: {
  daily_target: number; allocation_recurring: number; allocation_reactivation: number;
  allocation_development: number; repeat_intervals_days: number[]; default_repeat_interval_days: number;
  working_days: number[]; outcome_rules: FollowUpV2Config["outcomeRules"]; updated_at: string | null;
} | undefined): FollowUpV2Config {
  if (!row) return DEFAULT_V2_CONFIG
  return normalizeV2Config({
    dailyTarget: Number(row.daily_target),
    allocationRecurring: Number(row.allocation_recurring),
    allocationReactivation: Number(row.allocation_reactivation),
    allocationDevelopment: Number(row.allocation_development),
    repeatIntervalsDays: row.repeat_intervals_days,
    defaultRepeatIntervalDays: Number(row.default_repeat_interval_days),
    workingDays: row.working_days,
    outcomeRules: row.outcome_rules,
    updatedAt: row.updated_at ?? null,
  })
}

function mapAuditRow(row: {
  id: number | string; customer_id: string | null; action_type: FollowUpAuditEntry["actionType"];
  actor_user_id: string | null; actor_account: string; follow_up_by: string | null;
  details: Record<string, unknown> | null; created_at: string;
}): FollowUpAuditEntry {
  return {
    id: row.id,
    customerId: row.customer_id ?? null,
    actionType: row.action_type,
    actorUserId: row.actor_user_id ?? null,
    actorAccount: row.actor_account ?? "",
    followUpBy: row.follow_up_by ?? null,
    details: row.details ?? {},
    createdAt: row.created_at,
  }
}

async function safeQuery<T = Record<string, unknown>>(sql: Sql, text: string, params?: unknown[]): Promise<T[]> {
  try {
    return (await sql.query(text, params)) as T[]
  } catch (err) {
    const code = (err as { code?: string })?.code
    // Gracefully tolerate running before optional V2 migration on legacy branches.
    if (code === "42P01" || code === "42703") return []
    throw err
  }
}

const FOLLOW_UP_SELECT = `
  SELECT id, customer_id, task_id, follow_up_by, communication_method, communication_methods,
         contact_date::text AS contact_date, purchase_date::text AS purchase_date,
         response, remarks, next_date::text AS next_date, status, reason_ids,
         created_at::text AS created_at,
         authenticated_account, outcome, customer_requirements, next_time,
         next_action, priority, previous_status, system_generated, credited_user_id
    FROM follow_up_events
`

const FOLLOW_UP_SELECT_LEGACY = `
  SELECT id, customer_id, task_id, follow_up_by, communication_method,
         contact_date::text AS contact_date, purchase_date::text AS purchase_date,
         response, remarks, next_date::text AS next_date, status, reason_ids,
         created_at::text AS created_at
    FROM follow_up_events
`

async function loadFollowUpEvents(sql: Sql, customerId?: string) {
  try {
    const text = customerId
      ? `${FOLLOW_UP_SELECT} WHERE customer_id = $1 ORDER BY created_at ASC, id ASC`
      : `${FOLLOW_UP_SELECT} ORDER BY created_at ASC, id ASC`
    return (await sql.query(text, customerId ? [customerId] : undefined)) as Parameters<typeof mapFollowUp>[0][]
  } catch (err) {
    if ((err as { code?: string })?.code === "42703") {
      const text = customerId
        ? `${FOLLOW_UP_SELECT_LEGACY} WHERE customer_id = $1 ORDER BY created_at ASC, id ASC`
        : `${FOLLOW_UP_SELECT_LEGACY} ORDER BY created_at ASC, id ASC`
      return (await sql.query(text, customerId ? [customerId] : undefined)) as Parameters<typeof mapFollowUp>[0][]
    }
    throw err
  }
}

async function loadCustomerRows(sql: Sql, customerId?: string) {
  try {
    const text = customerId
      ? `SELECT c.id, c.name, c.city,
                COALESCE(NULLIF(trim(ec.email), ''), NULLIF(trim(c.email), ''), '') AS email,
                c.mobile_numbers
           FROM customers c
           LEFT JOIN email_contacts ec ON ec.customer_id = c.id
          WHERE c.id = $1`
      : `SELECT c.id, c.name, c.city,
                COALESCE(NULLIF(trim(ec.email), ''), NULLIF(trim(c.email), ''), '') AS email,
                c.mobile_numbers
           FROM customers c
           LEFT JOIN email_contacts ec ON ec.customer_id = c.id
          ORDER BY c.name`
    return (await sql.query(text, customerId ? [customerId] : undefined)) as Array<{ id: string; name: string; city: string; email?: string | null; mobile_numbers: string[] | null }>
  } catch (err) {
    const code = (err as { code?: string })?.code
    if (code === "42P01" || code === "42703") {
      try {
        const text = customerId
          ? `SELECT id, name, city, email, mobile_numbers FROM customers WHERE id = $1`
          : `SELECT id, name, city, email, mobile_numbers FROM customers ORDER BY name`
        return (await sql.query(text, customerId ? [customerId] : undefined)) as Array<{ id: string; name: string; city: string; email?: string | null; mobile_numbers: string[] | null }>
      } catch (innerErr) {
        if ((innerErr as { code?: string })?.code === "42703") {
          const text = customerId
            ? `SELECT id, name, city, mobile_numbers FROM customers WHERE id = $1`
            : `SELECT id, name, city, mobile_numbers FROM customers ORDER BY name`
          return (await sql.query(text, customerId ? [customerId] : undefined)) as Array<{ id: string; name: string; city: string; email?: string | null; mobile_numbers: string[] | null }>
        }
        throw innerErr
      }
    }
    throw err
  }
}

function mapInvoice(row: Record<string, unknown>, isOwner: boolean): Invoice {
  if (!isOwner) {
    return {
      customerId: String(row.customer_id),
      // Financial amounts strictly withheld for Staff role.
      source: {
        billNo: String(row.bill_no), poNo: "", billDate: String(row.bill_date), poDate: "", cd: "",
        partyName: String(row.party_name), cityName: String(row.city_name ?? ""), partyGstinNo: "",
        gstAssessableAmount: 0, stateTaxAmount: null, centralTaxAmount: null,
        integratedTaxAmount: null, cessAmount: 0, billAmount: 0,
      },
    }
  }
  return {
    customerId: String(row.customer_id),
    importBatch: row.import_batch_id ? String(row.import_batch_id) : undefined,
    source: {
      billNo: String(row.bill_no),
      poNo: String(row.po_no ?? ""),
      billDate: String(row.bill_date),
      poDate: String(row.po_date ?? ""),
      rawPoDate: row.raw_po_date ? String(row.raw_po_date) : undefined,
      cd: String(row.cd ?? ""),
      partyName: String(row.party_name),
      cityName: String(row.city_name ?? ""),
      partyGstinNo: String(row.party_gstin_no ?? ""),
      gstAssessableAmount: Number(row.gst_assessable_paise),
      stateTaxAmount: row.state_tax_paise === null ? null : Number(row.state_tax_paise),
      centralTaxAmount: row.central_tax_paise === null ? null : Number(row.central_tax_paise),
      integratedTaxAmount: row.integrated_tax_paise === null ? null : Number(row.integrated_tax_paise),
      cessAmount: Number(row.cess_paise ?? 0),
      billAmount: Number(row.bill_amount_paise),
    },
  }
}

function mapItem(row: Record<string, unknown>, isOwner: boolean): InvoiceItem {
  return {
    id: String(row.id),
    invoiceBillNo: String(row.invoice_bill_no),
    productId: String(row.product_id),
    quantity: Number(row.quantity),
    // Rates and amounts strictly withheld for Staff role.
    ratePaise: isOwner ? Number(row.rate_paise) : 0,
    amountPaise: isOwner ? Number(row.amount_paise) : 0,
    source: {
      billNoA: String(row.source_bill_no_a),
      billNoC: String(row.source_bill_no_c),
      ri: String(row.source_ri ?? ""),
      row: Number(row.source_row),
      batch: String(row.import_batch_id ?? ""),
      billDate: row.source_bill_date ? String(row.source_bill_date) : undefined,
      sheet: row.source_sheet === null || row.source_sheet === undefined ? undefined : Number(row.source_sheet),
    },
  }
}

export async function loadBootstrapState(sql: Sql, role: UserRole) {
  const isOwner = role === "owner"
  const [
    customerRows, categoryRows, productRows, followUpRows,
    coverageRows, settingsRows, readRows, syncState,
    countsRow, importRows, deletedRows, metaRows, configRows,
  ] = await Promise.all([
    loadCustomerRows(sql),
    sql.query(`SELECT id, name FROM product_categories ORDER BY name`),
    sql.query(`SELECT id, name, normalized_name, category_id, nature, unit, active, standard_rate_paise::text AS standard_rate_paise, mrp_paise::text AS mrp_paise, rate_updated_at::text AS rate_updated_at FROM products ORDER BY name`),
    loadFollowUpEvents(sql),
    sql.query(`SELECT report_type, coverage_start::text AS coverage_start, covered_through::text AS covered_through FROM report_coverage`),
    sql.query(`SELECT company_name, financial_year, amount_type, date_format, theme FROM workspace_settings WHERE id = 1`),
    sql.query(`SELECT notification_id FROM read_notifications`),
    getSyncState(sql),
    sql.query(
      `SELECT
        (SELECT count(*)::int FROM invoices) AS invoice_count,
        (SELECT count(*)::int FROM invoice_items) AS item_count`,
    ),
    // Both Owner and Staff receive non-financial import metadata so Data Coverage
    // displays the accurate latest successful import date on both accounts.
    isOwner
      ? sql.query(
          `SELECT id, report_type, source_label, imported_at::text AS imported_at,
                  added_count, duplicate_count, rejected_count, total_count, unmatched_count,
                  review_count, replacements_count, coverage_through::text AS coverage_through,
                  reported_from::text AS reported_from, reported_to::text AS reported_to,
                  latest_transaction::text AS latest_transaction, duplicate_refs, workbook_summary
             FROM import_runs
            ORDER BY imported_at DESC`,
        )
      : sql.query(
          `SELECT id, report_type, source_label, imported_at::text AS imported_at,
                  added_count, duplicate_count, rejected_count,
                  coverage_through::text AS coverage_through,
                  reported_from::text AS reported_from, reported_to::text AS reported_to,
                  latest_transaction::text AS latest_transaction
             FROM import_runs
            ORDER BY imported_at DESC`,
        ),
    isOwner
      ? sql.query(
          `SELECT record_snapshot, deleted_at::text AS deleted_at, removed_count, shared_count, dependent_count, backup_label
             FROM deleted_import_runs
            ORDER BY deleted_at DESC`,
        )
      : Promise.resolve([]),
    safeQuery<Parameters<typeof mapMetaRow>[0]>(
      sql,
      `SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
              owner_user_id, assigned_user_id, owner_assigned_at::text AS owner_assigned_at,
              priority_override, verification_status, verification_notes, prospect_reason,
              contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
              updated_at::text AS updated_at
         FROM customer_follow_up_meta`,
    ),
    safeQuery<NonNullable<Parameters<typeof mapConfigRow>[0]>>(
      sql,
      `SELECT daily_target, allocation_recurring, allocation_reactivation, allocation_development,
              repeat_intervals_days, default_repeat_interval_days, working_days, outcome_rules,
              updated_at::text AS updated_at
         FROM follow_up_v2_config WHERE id = 1`,
    ),
  ])

  const coverage: Record<TransactionReportType, string> = { invoice: "", items: "" }
  const coverageStart: Partial<Record<TransactionReportType, string>> = {}
  for (const row of coverageRows as Array<{ report_type: TransactionReportType; coverage_start: string | null; covered_through: string | null }>) {
    coverage[row.report_type] = row.covered_through ?? ""
    if (row.coverage_start) coverageStart[row.report_type] = row.coverage_start
  }

  const sRow = settingsRows[0] as {
    company_name: string; financial_year: number; amount_type: Settings["amountType"];
    date_format: Settings["dateFormat"]; theme: Settings["theme"]
  } | undefined
  const settings: Settings = sRow ? {
    companyName: sRow.company_name,
    financialYear: Number(sRow.financial_year),
    amountType: sRow.amount_type,
    dateFormat: sRow.date_format,
    theme: sRow.theme,
  } : defaultSettings

  const counts = countsRow[0] as { invoice_count: number; item_count: number } | undefined

  const imports: ImportRecord[] = (importRows as Array<{
    id: string; report_type: ReportType; source_label: string; imported_at: string;
    added_count: number; duplicate_count: number; rejected_count: number;
    total_count?: number | null; unmatched_count?: number | null; review_count?: number | null;
    replacements_count?: number | null; coverage_through: string | null;
    reported_from: string | null; reported_to: string | null; latest_transaction: string | null;
    duplicate_refs?: string[] | null; workbook_summary?: ImportRecord["workbook"] | null
  }>).map(row => ({
    id: row.id,
    reportType: row.report_type,
    fileName: row.source_label,
    importedAt: row.imported_at,
    added: Number(row.added_count),
    duplicates: Number(row.duplicate_count),
    rejected: Number(row.rejected_count),
    total: isOwner ? (row.total_count ?? undefined) : undefined,
    unmatched: isOwner ? (row.unmatched_count ?? undefined) : undefined,
    review: isOwner ? (row.review_count ?? undefined) : undefined,
    replacements: isOwner ? (row.replacements_count ?? undefined) : undefined,
    coverageThrough: row.coverage_through ?? undefined,
    reportedFrom: row.reported_from ?? undefined,
    reportedTo: row.reported_to ?? undefined,
    latestTransaction: row.latest_transaction ?? undefined,
    duplicateRefs: isOwner ? (row.duplicate_refs ?? undefined) : undefined,
    workbook: isOwner ? (row.workbook_summary ?? undefined) : undefined,
  }))

  const customerMeta: Record<string, CustomerFollowUpMeta> = {}
  for (const row of metaRows) {
    customerMeta[row.customer_id] = mapMetaRow(row)
  }
  const followUpV2Config = mapConfigRow(configRows[0])

  const deletedImports: ImportDeletion[] = isOwner
    ? (deletedRows as Array<{
        record_snapshot: ImportRecord; deleted_at: string;
        removed_count: number; shared_count: number; dependent_count: number; backup_label: string
      }>).map(row => ({
        record: row.record_snapshot,
        deletedAt: row.deleted_at,
        removed: Number(row.removed_count),
        shared: Number(row.shared_count),
        dependent: Number(row.dependent_count),
        backup: row.backup_label,
      }))
    : []

  return {
    version: 2 as const,
    mode: "live" as const,
    coverageStart,
    customers: (customerRows as Array<{ id: string; name: string; city: string; mobile_numbers: string[] | null }>).map(mapCustomer),
    categories: (categoryRows as Array<{ id: string; name: string }>).map(row => ({ id: row.id, name: row.name })),
    products: (productRows as Array<{
      id: string; name: string; normalized_name: string; category_id: string;
      nature: PurchasingNature; unit: string | null; active: boolean;
      standard_rate_paise?: string | null; mrp_paise?: string | null; rate_updated_at?: string | null
    }>).map(row => ({
      id: row.id, name: row.name, normalizedName: row.normalized_name, categoryId: row.category_id,
      nature: row.nature, unit: row.unit, active: row.active,
      ...(isOwner ? {
        standardRatePaise: row.standard_rate_paise != null ? Number(row.standard_rate_paise) : null,
        mrpPaise: row.mrp_paise != null ? Number(row.mrp_paise) : null,
        rateUpdatedAt: row.rate_updated_at ?? null,
      } : {}),
    })),
    followUps: (followUpRows as Parameters<typeof mapFollowUp>[0][]).map(mapFollowUp),
    imports,
    deletedImports,
    readNotifications: (readRows as Array<{ notification_id: string }>).map(row => row.notification_id),
    settings,
    coverage,
    customerMeta,
    followUpV2Config,
    syncRevision: syncState.revision,
    invoiceCount: Number(counts?.invoice_count ?? 0),
    itemCount: Number(counts?.item_count ?? 0),
    invoiceChunkSize: MAX_INVOICE_CHUNK,
    itemChunkSize: MAX_ITEM_CHUNK,
  }
}

export async function loadInvoicesChunk(sql: Sql, role: UserRole, offset: number, limit: number): Promise<Invoice[]> {
  const isOwner = role === "owner"
  const safeOffset = Math.max(0, Math.floor(offset))
  const safeLimit = Math.min(MAX_INVOICE_CHUNK, Math.max(1, Math.floor(limit)))
  const rows = isOwner
    ? await sql.query(
        `SELECT bill_no, customer_id, import_batch_id, po_no, bill_date::text AS bill_date,
                po_date::text AS po_date, raw_po_date, cd, party_name, city_name, party_gstin_no,
                gst_assessable_paise::text AS gst_assessable_paise,
                state_tax_paise::text AS state_tax_paise,
                central_tax_paise::text AS central_tax_paise,
                integrated_tax_paise::text AS integrated_tax_paise,
                cess_paise::text AS cess_paise,
                bill_amount_paise::text AS bill_amount_paise
           FROM invoices
          ORDER BY bill_date ASC, bill_no ASC
          LIMIT $1 OFFSET $2`,
        [safeLimit, safeOffset],
      )
    : await sql.query(
        `SELECT bill_no, customer_id, bill_date::text AS bill_date, party_name, city_name
           FROM invoices
          ORDER BY bill_date ASC, bill_no ASC
          LIMIT $1 OFFSET $2`,
        [safeLimit, safeOffset],
      )
  return (rows as Record<string, unknown>[]).map(row => mapInvoice(row, isOwner))
}

export async function loadItemsChunk(sql: Sql, role: UserRole, offset: number, limit: number): Promise<InvoiceItem[]> {
  const isOwner = role === "owner"
  const safeOffset = Math.max(0, Math.floor(offset))
  const safeLimit = Math.min(MAX_ITEM_CHUNK, Math.max(1, Math.floor(limit)))
  const rows = isOwner
    ? await sql.query(
        `SELECT id, invoice_bill_no, product_id, import_batch_id,
                quantity::text AS quantity, rate_paise::text AS rate_paise, amount_paise::text AS amount_paise,
                source_bill_no_a, source_bill_no_c, source_ri, source_row, source_sheet,
                source_bill_date::text AS source_bill_date
           FROM invoice_items
          ORDER BY invoice_bill_no ASC, source_row ASC, id ASC
          LIMIT $1 OFFSET $2`,
        [safeLimit, safeOffset],
      )
    : await sql.query(
        `SELECT id, invoice_bill_no, product_id, import_batch_id,
                quantity::text AS quantity,
                source_bill_no_a, source_bill_no_c, source_ri, source_row, source_sheet,
                source_bill_date::text AS source_bill_date
           FROM invoice_items
          ORDER BY invoice_bill_no ASC, source_row ASC, id ASC
          LIMIT $1 OFFSET $2`,
        [safeLimit, safeOffset],
      )
  return (rows as Record<string, unknown>[]).map(row => mapItem(row, isOwner))
}

function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase()
}

export async function getSyncState(sql: Sql): Promise<{ revision: string; updatedAt: string }> {
  const rows = await sql.query(`SELECT revision::text AS revision, updated_at::text AS updated_at FROM sync_state WHERE id = 1`)
  const row = rows[0] as { revision: string; updated_at: string } | undefined
  return { revision: row?.revision ?? "1", updatedAt: row?.updated_at ?? new Date().toISOString() }
}

async function bumpSync(sql: Sql) {
  await sql.query(
    `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
     ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
  )
}

export async function loadWorkspaceState(sql: Sql, role: UserRole): Promise<DemoState & { syncRevision: string }> {
  const isOwner = role === "owner"

  const [
    customerRows,
    categoryRows,
    productRows,
    followUpRows,
    coverageRows,
    settingsRows,
    readRows,
    syncState,
    invoiceRows,
    itemRows,
    importRows,
    deletedRows,
    metaRows,
    configRows,
  ] = await Promise.all([
    loadCustomerRows(sql),
    sql.query(`SELECT id, name FROM product_categories ORDER BY name`),
    sql.query(`SELECT id, name, normalized_name, category_id, nature, unit, active, standard_rate_paise::text AS standard_rate_paise, mrp_paise::text AS mrp_paise, rate_updated_at::text AS rate_updated_at FROM products ORDER BY name`),
    loadFollowUpEvents(sql),
    sql.query(`SELECT report_type, coverage_start::text AS coverage_start, covered_through::text AS covered_through FROM report_coverage`),
    sql.query(`SELECT company_name, financial_year, amount_type, date_format, theme FROM workspace_settings WHERE id = 1`),
    sql.query(`SELECT notification_id FROM read_notifications`),
    getSyncState(sql),
    isOwner
      ? sql.query(
          `SELECT bill_no, customer_id, import_batch_id, po_no, bill_date::text AS bill_date,
                  po_date::text AS po_date, raw_po_date, cd, party_name, city_name, party_gstin_no,
                  gst_assessable_paise::text AS gst_assessable_paise,
                  state_tax_paise::text AS state_tax_paise,
                  central_tax_paise::text AS central_tax_paise,
                  integrated_tax_paise::text AS integrated_tax_paise,
                  cess_paise::text AS cess_paise,
                  bill_amount_paise::text AS bill_amount_paise
             FROM invoices
            ORDER BY bill_date ASC, bill_no ASC`,
        )
      : sql.query(
          `SELECT bill_no, customer_id, bill_date::text AS bill_date, party_name, city_name
             FROM invoices
            ORDER BY bill_date ASC, bill_no ASC`,
        ),
    isOwner
      ? sql.query(
          `SELECT id, invoice_bill_no, product_id, import_batch_id,
                  quantity::text AS quantity, rate_paise::text AS rate_paise, amount_paise::text AS amount_paise,
                  source_bill_no_a, source_bill_no_c, source_ri, source_row, source_sheet,
                  source_bill_date::text AS source_bill_date
             FROM invoice_items
            ORDER BY invoice_bill_no ASC, source_row ASC, id ASC`,
        )
      : sql.query(
          `SELECT id, invoice_bill_no, product_id, import_batch_id,
                  quantity::text AS quantity,
                  source_bill_no_a, source_bill_no_c, source_ri, source_row, source_sheet,
                  source_bill_date::text AS source_bill_date
             FROM invoice_items
            ORDER BY invoice_bill_no ASC, source_row ASC, id ASC`,
        ),
    isOwner
      ? sql.query(
          `SELECT id, report_type, source_label, imported_at::text AS imported_at,
                  added_count, duplicate_count, rejected_count, total_count, unmatched_count,
                  review_count, replacements_count, coverage_through::text AS coverage_through,
                  reported_from::text AS reported_from, reported_to::text AS reported_to,
                  latest_transaction::text AS latest_transaction, duplicate_refs, workbook_summary
             FROM import_runs
            ORDER BY imported_at DESC`,
        )
      : Promise.resolve([]),
    isOwner
      ? sql.query(
          `SELECT record_snapshot, deleted_at::text AS deleted_at, removed_count, shared_count, dependent_count, backup_label
             FROM deleted_import_runs
            ORDER BY deleted_at DESC`,
        )
      : Promise.resolve([]),
    safeQuery<Parameters<typeof mapMetaRow>[0]>(
      sql,
      `SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
              owner_user_id, assigned_user_id, owner_assigned_at::text AS owner_assigned_at,
              priority_override, verification_status, verification_notes, prospect_reason,
              contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
              updated_at::text AS updated_at
         FROM customer_follow_up_meta`,
    ),
    safeQuery<NonNullable<Parameters<typeof mapConfigRow>[0]>>(
      sql,
      `SELECT daily_target, allocation_recurring, allocation_reactivation, allocation_development,
              repeat_intervals_days, default_repeat_interval_days, working_days, outcome_rules,
              updated_at::text AS updated_at
         FROM follow_up_v2_config WHERE id = 1`,
    ),
  ])

  const customers: Customer[] = (customerRows as Array<{ id: string; name: string; city: string; email?: string | null; mobile_numbers: string[] | null }>).map(mapCustomer)

  const categories: ProductCategory[] = (categoryRows as Array<{ id: string; name: string }>).map(row => ({
    id: row.id,
    name: row.name,
  }))

  const products: Product[] = (productRows as Array<{
    id: string; name: string; normalized_name: string; category_id: string;
    nature: PurchasingNature; unit: string | null; active: boolean;
    standard_rate_paise?: string | null; mrp_paise?: string | null; rate_updated_at?: string | null
  }>).map(row => ({
    id: row.id,
    name: row.name,
    normalizedName: row.normalized_name,
    categoryId: row.category_id,
    nature: row.nature,
    unit: row.unit,
    active: row.active,
    ...(isOwner ? {
      standardRatePaise: row.standard_rate_paise != null ? Number(row.standard_rate_paise) : null,
      mrpPaise: row.mrp_paise != null ? Number(row.mrp_paise) : null,
      rateUpdatedAt: row.rate_updated_at ?? null,
    } : {}),
  }))

  const followUps: FollowUpEvent[] = (followUpRows as Parameters<typeof mapFollowUp>[0][]).map(mapFollowUp)

  const coverage: Record<TransactionReportType, string> = { invoice: "", items: "" }
  const coverageStart: Partial<Record<TransactionReportType, string>> = {}
  for (const row of coverageRows as Array<{ report_type: TransactionReportType; coverage_start: string | null; covered_through: string | null }>) {
    coverage[row.report_type] = row.covered_through ?? ""
    if (row.coverage_start) coverageStart[row.report_type] = row.coverage_start
  }

  const sRow = settingsRows[0] as {
    company_name: string; financial_year: number; amount_type: Settings["amountType"];
    date_format: Settings["dateFormat"]; theme: Settings["theme"]
  } | undefined
  const settings: Settings = sRow ? {
    companyName: sRow.company_name,
    financialYear: Number(sRow.financial_year),
    amountType: sRow.amount_type,
    dateFormat: sRow.date_format,
    theme: sRow.theme,
  } : defaultSettings

  const readNotifications = (readRows as Array<{ notification_id: string }>).map(row => row.notification_id)

  const invoices: Invoice[] = isOwner
    ? (invoiceRows as Array<{
        bill_no: string; customer_id: string; import_batch_id: string | null; po_no: string;
        bill_date: string; po_date: string | null; raw_po_date: string | null; cd: string;
        party_name: string; city_name: string; party_gstin_no: string;
        gst_assessable_paise: string; state_tax_paise: string | null;
        central_tax_paise: string | null; integrated_tax_paise: string | null;
        cess_paise: string; bill_amount_paise: string
      }>).map(row => ({
        customerId: row.customer_id,
        importBatch: row.import_batch_id ?? undefined,
        source: {
          billNo: row.bill_no,
          poNo: row.po_no ?? "",
          billDate: row.bill_date,
          poDate: row.po_date ?? "",
          rawPoDate: row.raw_po_date ?? undefined,
          cd: row.cd ?? "",
          partyName: row.party_name,
          cityName: row.city_name ?? "",
          partyGstinNo: row.party_gstin_no ?? "",
          gstAssessableAmount: Number(row.gst_assessable_paise),
          stateTaxAmount: row.state_tax_paise === null ? null : Number(row.state_tax_paise),
          centralTaxAmount: row.central_tax_paise === null ? null : Number(row.central_tax_paise),
          integratedTaxAmount: row.integrated_tax_paise === null ? null : Number(row.integrated_tax_paise),
          cessAmount: Number(row.cess_paise ?? 0),
          billAmount: Number(row.bill_amount_paise),
        },
      }))
    : (invoiceRows as Array<{
        bill_no: string; customer_id: string; bill_date: string; party_name: string; city_name: string
      }>).map(row => ({
        customerId: row.customer_id,
        // Financial amounts strictly withheld for Staff role.
        source: {
          billNo: row.bill_no, poNo: "", billDate: row.bill_date, poDate: "", cd: "",
          partyName: row.party_name, cityName: row.city_name ?? "", partyGstinNo: "",
          gstAssessableAmount: 0, stateTaxAmount: null, centralTaxAmount: null,
          integratedTaxAmount: null, cessAmount: 0, billAmount: 0,
        },
      }))

  const invoiceItems: InvoiceItem[] = isOwner
    ? (itemRows as Array<{
        id: string; invoice_bill_no: string; product_id: string; import_batch_id: string | null;
        quantity: string; rate_paise: string; amount_paise: string;
        source_bill_no_a: string; source_bill_no_c: string; source_ri: string;
        source_row: number; source_sheet: number | null; source_bill_date: string | null
      }>).map(row => ({
        id: row.id,
        invoiceBillNo: row.invoice_bill_no,
        productId: row.product_id,
        quantity: Number(row.quantity),
        ratePaise: Number(row.rate_paise),
        amountPaise: Number(row.amount_paise),
        source: {
          billNoA: row.source_bill_no_a,
          billNoC: row.source_bill_no_c,
          ri: row.source_ri ?? "",
          row: Number(row.source_row),
          batch: row.import_batch_id ?? "",
          billDate: row.source_bill_date ?? undefined,
          sheet: row.source_sheet ?? undefined,
        },
      }))
    : (itemRows as Array<{
        id: string; invoice_bill_no: string; product_id: string; import_batch_id: string | null;
        quantity: string; source_bill_no_a: string; source_bill_no_c: string; source_ri: string;
        source_row: number; source_sheet: number | null; source_bill_date: string | null
      }>).map(row => ({
        id: row.id,
        invoiceBillNo: row.invoice_bill_no,
        productId: row.product_id,
        quantity: Number(row.quantity),
        // Rates and amounts strictly withheld for Staff role.
        ratePaise: 0,
        amountPaise: 0,
        source: {
          billNoA: row.source_bill_no_a,
          billNoC: row.source_bill_no_c,
          ri: row.source_ri ?? "",
          row: Number(row.source_row),
          batch: row.import_batch_id ?? "",
          billDate: row.source_bill_date ?? undefined,
          sheet: row.source_sheet ?? undefined,
        },
      }))

  const imports: ImportRecord[] = (importRows as Array<{
    id: string; report_type: ReportType; source_label: string; imported_at: string;
    added_count: number; duplicate_count: number; rejected_count: number;
    total_count?: number | null; unmatched_count?: number | null; review_count?: number | null;
    replacements_count?: number | null; coverage_through: string | null;
    reported_from: string | null; reported_to: string | null; latest_transaction: string | null;
    duplicate_refs?: string[] | null; workbook_summary?: ImportRecord["workbook"] | null
  }>).map(row => ({
    id: row.id,
    reportType: row.report_type,
    fileName: row.source_label,
    importedAt: row.imported_at,
    added: Number(row.added_count),
    duplicates: Number(row.duplicate_count),
    rejected: Number(row.rejected_count),
    total: isOwner ? (row.total_count ?? undefined) : undefined,
    unmatched: isOwner ? (row.unmatched_count ?? undefined) : undefined,
    review: isOwner ? (row.review_count ?? undefined) : undefined,
    replacements: isOwner ? (row.replacements_count ?? undefined) : undefined,
    coverageThrough: row.coverage_through ?? undefined,
    reportedFrom: row.reported_from ?? undefined,
    reportedTo: row.reported_to ?? undefined,
    latestTransaction: row.latest_transaction ?? undefined,
    duplicateRefs: isOwner ? (row.duplicate_refs ?? undefined) : undefined,
    workbook: isOwner ? (row.workbook_summary ?? undefined) : undefined,
  }))

  const customerMeta: Record<string, CustomerFollowUpMeta> = {}
  for (const row of metaRows) {
    customerMeta[row.customer_id] = mapMetaRow(row)
  }
  const followUpV2Config = mapConfigRow(configRows[0])

  const deletedImports: ImportDeletion[] = isOwner
    ? (deletedRows as Array<{
        record_snapshot: ImportRecord; deleted_at: string;
        removed_count: number; shared_count: number; dependent_count: number; backup_label: string
      }>).map(row => ({
        record: row.record_snapshot,
        deletedAt: row.deleted_at,
        removed: Number(row.removed_count),
        shared: Number(row.shared_count),
        dependent: Number(row.dependent_count),
        backup: row.backup_label,
      }))
    : []

  return {
    version: 2,
    mode: "live",
    coverageStart,
    customers,
    invoices,
    followUps,
    imports,
    deletedImports,
    readNotifications,
    settings,
    invoiceItems,
    products,
    categories,
    coverage,
    customerMeta,
    followUpV2Config,
    syncRevision: syncState.revision,
  }
}

export async function saveCustomerMobilesDb(sql: Sql, customerId: string, edit: MobileEdit) {
  const rows = await sql.query(`SELECT id, name, city, mobile_numbers FROM customers WHERE id = $1`, [customerId])
  const row = rows[0] as { id: string; name: string; city: string; mobile_numbers: string[] | null } | undefined
  if (!row) throw new Error("Customer was not found.")
  const current = Array.isArray(row.mobile_numbers) ? row.mobile_numbers : []
  if (JSON.stringify(current) !== JSON.stringify(edit.before)) {
    throw new Error("The mobile numbers changed. Close and reopen the editor to refresh them.")
  }
  const mobiles = mobileNumbersSchema.parse(edit.after)
  await sql.query(
    `UPDATE customers SET mobile_numbers = $2::jsonb, updated_at = now() WHERE id = $1`,
    [customerId, JSON.stringify(mobiles)],
  )
  await bumpSync(sql)
  const sync = await getSyncState(sql)
  return { syncRevision: sync.revision, customer: mapCustomer({ ...row, mobile_numbers: mobiles }) }
}

export interface FollowUpV2Extra {
  actorAccount?: string
  creditedUserId?: string | null
  outcome?: FollowUpOutcome
  customerRequirements?: string
  nextTime?: string
  nextAction?: string
  priority?: PriorityLevel
  verificationStatus?: VerificationStatus
  prospectReason?: ProspectReason | null
  suspendUntil?: string | null
  autoFollowupDisabled?: boolean
}

export async function saveFollowUpDb(
  sql: Sql,
  role: UserRole,
  recordedByUserId: string,
  customerId: string,
  purchaseDate: string | null,
  input: FollowUpInput,
  expectedReasonIds?: string[],
  mobileEdit?: MobileEdit,
  submissionId?: string,
  v2Extra?: FollowUpV2Extra,
) {
  const id = "follow-up-" + (submissionId ?? randomUUID())
  if (submissionId) {
    const existing = await sql.query(`SELECT id, customer_id FROM follow_up_events WHERE id = $1 OR submission_id = $2 LIMIT 1`, [id, submissionId])
    const found = existing[0] as { id: string; customer_id: string } | undefined
    if (found) {
      if (found.customer_id === customerId) {
        const [evRows, sync] = await Promise.all([
          loadFollowUpEvents(sql, customerId),
          getSyncState(sql),
        ])
        return { syncRevision: sync.revision, customerId, followUps: evRows.map(mapFollowUp) }
      }
      throw new Error("This follow-up submission ID is already in use.")
    }
  }
  const today = businessToday()
  const outcome: FollowUpOutcome | undefined = v2Extra?.outcome ?? input.outcome
  const normalizedInput: FollowUpInput = {
    ...input,
    response: outcome ? mapOutcomeToLegacyResponse(outcome) : input.response,
  }
  const data = followUpSchema(today).parse(normalizedInput)
  const customerRequirements = (v2Extra?.customerRequirements ?? input.customerRequirements ?? "").trim().slice(0, 1000)
  const nextTime = (v2Extra?.nextTime ?? input.nextTime ?? "").trim().slice(0, 10) || null
  const nextAction = (v2Extra?.nextAction ?? input.nextAction ?? "").trim().slice(0, 160) || null
  const priority = (v2Extra?.priority ?? input.priority ?? null)
  const actorAccount = (v2Extra?.actorAccount ?? role).trim().slice(0, 100)

  // Fast single-customer load (avoids loading all 114k+ rows on Vercel for every follow-up save).
  const isOwner = role === "owner"
  const [customerRows, categoryRows, productRows, eventRows, coverageRows, settingsRows, invoiceRows, itemRows, metaRows] = await Promise.all([
    loadCustomerRows(sql, customerId),
    sql.query(`SELECT id, name FROM product_categories`),
    sql.query(`SELECT id, name, normalized_name, category_id, nature, unit, active FROM products`),
    loadFollowUpEvents(sql, customerId),
    sql.query(`SELECT report_type, coverage_start::text AS coverage_start, covered_through::text AS covered_through FROM report_coverage`),
    sql.query(`SELECT company_name, financial_year, amount_type, date_format, theme FROM workspace_settings WHERE id = 1`),
    sql.query(
      `SELECT bill_no, customer_id, bill_date::text AS bill_date, party_name, city_name
         FROM invoices WHERE customer_id = $1 ORDER BY bill_date ASC, bill_no ASC`,
      [customerId],
    ),
    sql.query(
      `SELECT ii.id, ii.invoice_bill_no, ii.product_id, ii.import_batch_id,
              ii.quantity::text AS quantity, ii.source_bill_no_a, ii.source_bill_no_c,
              ii.source_ri, ii.source_row, ii.source_sheet, ii.source_bill_date::text AS source_bill_date
         FROM invoice_items ii
         JOIN invoices i ON i.bill_no = ii.invoice_bill_no
        WHERE i.customer_id = $1`,
      [customerId],
    ),
    safeQuery<Parameters<typeof mapMetaRow>[0]>(
      sql,
      `SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
              priority_override, verification_status, verification_notes, prospect_reason,
              contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
              updated_at::text AS updated_at
         FROM customer_follow_up_meta WHERE customer_id = $1`,
      [customerId],
    ),
  ])

  const custRow = customerRows[0]
  if (!custRow) throw new Error("Customer was not found.")
  const customer = mapCustomer(custRow)
  const existingMeta = metaRows[0] ? mapMetaRow(metaRows[0]) : undefined
  const coverage: Record<TransactionReportType, string> = { invoice: "", items: "" }
  const coverageStart: Partial<Record<TransactionReportType, string>> = {}
  for (const row of coverageRows as Array<{ report_type: TransactionReportType; coverage_start: string | null; covered_through: string | null }>) {
    coverage[row.report_type] = row.covered_through ?? ""
    if (row.coverage_start) coverageStart[row.report_type] = row.coverage_start
  }
  const sRow = settingsRows[0] as {
    company_name: string; financial_year: number; amount_type: Settings["amountType"];
    date_format: Settings["dateFormat"]; theme: Settings["theme"]
  } | undefined
  const scopedState: DemoState = {
    version: 2,
    mode: "live",
    coverageStart,
    coverage,
    customers: [customer],
    categories: (categoryRows as Array<{ id: string; name: string }>).map(row => ({ id: row.id, name: row.name })),
    products: (productRows as Array<{
      id: string; name: string; normalized_name: string; category_id: string;
      nature: PurchasingNature; unit: string | null; active: boolean;
      standard_rate_paise?: string | null; mrp_paise?: string | null; rate_updated_at?: string | null
    }>).map(row => ({
      id: row.id, name: row.name, normalizedName: row.normalized_name, categoryId: row.category_id,
      nature: row.nature, unit: row.unit, active: row.active,
      ...(isOwner ? {
        standardRatePaise: row.standard_rate_paise != null ? Number(row.standard_rate_paise) : null,
        mrpPaise: row.mrp_paise != null ? Number(row.mrp_paise) : null,
        rateUpdatedAt: row.rate_updated_at ?? null,
      } : {}),
    })),
    followUps: eventRows.map(mapFollowUp),
    invoices: (invoiceRows as Record<string, unknown>[]).map(row => mapInvoice(row, false)),
    invoiceItems: (itemRows as Record<string, unknown>[]).map(row => mapItem(row, false)),
    imports: [],
    readNotifications: [],
    settings: sRow ? {
      companyName: sRow.company_name, financialYear: Number(sRow.financial_year),
      amountType: sRow.amount_type, dateFormat: sRow.date_format, theme: sRow.theme,
    } : defaultSettings,
  }
  void isOwner

  const account = customerOverview(scopedState, today)[0]
  if (!account) throw new Error("Customer was not found.")
  if (account.activity.last !== purchaseDate) {
    throw new Error("This customer has a newer purchase. Close and reopen the follow-up to refresh it.")
  }
  const reasonIds = account.followUp.reasons.map(reason => reason.id)
  if (expectedReasonIds && expectedReasonIds.length > 0 && account.followUp.allReasons.length > 0 &&
      expectedReasonIds.slice().sort().join(",") !== account.followUp.allReasons.map(reason => reason.id).sort().join(",")) {
    throw new Error("This customer’s purchase recommendations changed. Close and reopen the follow-up to refresh it.")
  }

  let updatedMobiles: string[] | null = null
  if (mobileEdit) {
    const current = customer.mobileNumbers ?? []
    if (JSON.stringify(current) !== JSON.stringify(mobileEdit.before)) {
      throw new Error("The mobile numbers changed. Close and reopen the editor to refresh them.")
    }
    updatedMobiles = mobileNumbersSchema.parse(mobileEdit.after)
  }

  const previousStatus = account.followUp.currentInteraction?.status ?? "Pending"
  const taskId = account.followUp.tab === "completed"
    ? id
    : account.followUp.currentInteraction?.taskId ?? account.followUp.attemptId ?? id
  const createdAt = new Date().toISOString()

  // Apply V2 outcome side-effects (suppression, verification status, auto-disable)
  const nextVerification: VerificationStatus = v2Extra?.verificationStatus
    ?? (outcome === "Invalid Contact Number" ? "invalid_contact"
      : outcome === "Business Closed" ? "business_closed"
      : outcome === "Do Not Contact" ? "do_not_contact"
      : existingMeta?.verificationStatus ?? "unverified")
  const nextSuspendUntil = v2Extra?.suspendUntil !== undefined
    ? v2Extra.suspendUntil
    : existingMeta?.contactSuspendedUntil ?? null
  const nextAutoDisabled = v2Extra?.autoFollowupDisabled !== undefined
    ? v2Extra.autoFollowupDisabled
    : (outcome === "Business Closed" || outcome === "Do Not Contact" ? true : existingMeta?.autoFollowupDisabled ?? false)
  const nextProspectReason = v2Extra?.prospectReason !== undefined
    ? v2Extra.prospectReason
    : existingMeta?.prospectReason ?? null
  // Prevent Staff from reversing Do Not Contact or Business Closed without Owner authorization
  if (
    role === "staff" &&
    (existingMeta?.verificationStatus === "do_not_contact" || existingMeta?.verificationStatus === "business_closed") &&
    nextVerification !== existingMeta.verificationStatus
  ) {
    throw new Error("Only the Owner can reverse Do Not Contact or Business Closed status.")
  }
  const metaChanged = Boolean(
    v2Extra?.verificationStatus !== undefined ||
    v2Extra?.suspendUntil !== undefined ||
    v2Extra?.autoFollowupDisabled !== undefined ||
    v2Extra?.prospectReason !== undefined ||
    outcome === "Invalid Contact Number" ||
    outcome === "Business Closed" ||
    outcome === "Do Not Contact" ||
    outcome === "Not Interested",
  )

  const statements = [
    ...(updatedMobiles !== null
      ? [sql.query(
          `UPDATE customers SET mobile_numbers = $2::jsonb, updated_at = now() WHERE id = $1`,
          [customerId, JSON.stringify(updatedMobiles)],
        )]
      : []),
    sql.query(
      `INSERT INTO follow_up_events (
        id, customer_id, task_id, submission_id, recorded_by, follow_up_by,
        communication_method, communication_methods, contact_date, purchase_date, response, remarks,
        next_date, status, reason_ids, created_at,
        authenticated_account, outcome, customer_requirements, next_time,
        next_action, priority, previous_status, system_generated
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19,$20,$21,$22,$23,false)`,
      [
        id, customerId, taskId, submissionId ?? null, recordedByUserId, data.followUpBy,
        data.communicationMethod,
        JSON.stringify(
          Array.isArray(data.communicationMethods) && data.communicationMethods.length > 0
            ? [...new Set(data.communicationMethods)]
            : [data.communicationMethod],
        ),
        data.contactDate, account.activity.last, data.response,
        data.remarks, data.nextDate || null, data.status, JSON.stringify(reasonIds), createdAt,
        actorAccount, outcome ?? null, customerRequirements, nextTime,
        nextAction, priority, previousStatus,
      ],
    ),
    sql.query(
      `INSERT INTO follow_up_tasks (id, customer_id, status, purchase_date, reason_ids, latest_event_id, next_date, updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,now())
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         purchase_date = EXCLUDED.purchase_date,
         reason_ids = EXCLUDED.reason_ids,
         latest_event_id = EXCLUDED.latest_event_id,
         next_date = EXCLUDED.next_date,
         updated_at = now()`,
      [taskId, customerId, data.status, account.activity.last, JSON.stringify(reasonIds), id, data.nextDate || null],
    ),
    sql.query(
      `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
       VALUES ($1, 'follow_up_recorded', $2, $3, $4, $5::jsonb)`,
      [
        customerId, recordedByUserId, actorAccount, data.followUpBy,
        JSON.stringify({
          eventId: id,
          method: data.communicationMethod,
          methods: Array.isArray(data.communicationMethods) && data.communicationMethods.length > 0
            ? [...new Set(data.communicationMethods)]
            : [data.communicationMethod],
          response: data.response,
          outcome: outcome ?? null, previousStatus, status: data.status,
          nextDate: data.nextDate || null, nextTime, nextAction,
          priority, remarks: data.remarks, customerRequirements,
        }),
      ],
    ),
    ...(metaChanged
      ? [sql.query(
          `INSERT INTO customer_follow_up_meta (
             customer_id, verification_status, prospect_reason, contact_suspended_until,
             auto_followup_disabled, updated_by, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,now())
           ON CONFLICT (customer_id) DO UPDATE SET
             verification_status = EXCLUDED.verification_status,
             prospect_reason = COALESCE(EXCLUDED.prospect_reason, customer_follow_up_meta.prospect_reason),
             contact_suspended_until = EXCLUDED.contact_suspended_until,
             auto_followup_disabled = EXCLUDED.auto_followup_disabled,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()`,
          [customerId, nextVerification, nextProspectReason, nextSuspendUntil, nextAutoDisabled, recordedByUserId],
        )]
      : []),
    sql.query(
      `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
       ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
    ),
  ]

  await sql.transaction(statements)
  const sync = await getSyncState(sql)
  const newEvent: FollowUpEvent = {
    ...data, id, taskId, createdAt, customerId, purchaseDate: account.activity.last, reasonIds,
    authenticatedAccount: actorAccount, outcome, customerRequirements,
    nextTime: nextTime ?? undefined, nextAction: nextAction ?? undefined,
    priority: priority ?? undefined, previousStatus, systemGenerated: false,
  }
  const updatedMeta: CustomerFollowUpMeta | undefined = metaChanged
    ? {
        customerId,
        assignedTo: existingMeta?.assignedTo ?? null,
        assignedAt: existingMeta?.assignedAt ?? null,
        assignedBy: existingMeta?.assignedBy ?? null,
        priorityOverride: existingMeta?.priorityOverride ?? null,
        verificationStatus: nextVerification,
        verificationNotes: existingMeta?.verificationNotes ?? "",
        prospectReason: nextProspectReason,
        contactSuspendedUntil: nextSuspendUntil,
        autoFollowupDisabled: nextAutoDisabled,
        updatedAt: createdAt,
      }
    : undefined

  return {
    syncRevision: sync.revision,
    customerId,
    followUps: [...scopedState.followUps, newEvent],
    customer: updatedMobiles !== null ? { ...customer, mobileNumbers: updatedMobiles } : undefined,
    customerMeta: updatedMeta,
  }
}

export async function saveCustomerContactDb(
  sql: Sql,
  userId: string,
  actorAccount: string,
  customerId: string,
  mobiles: string[],
  email: string,
) {
  const rows = await loadCustomerRows(sql, customerId)
  const row = rows[0]
  if (!row) throw new Error("Customer was not found.")
  const parsedMobiles = mobileNumbersSchema.parse(mobiles)
  const cleanEmail = email.trim().slice(0, 180)
  await sql.transaction([
    sql.query(
      `UPDATE customers SET mobile_numbers = $2::jsonb, email = $3, updated_at = now() WHERE id = $1`,
      [customerId, JSON.stringify(parsedMobiles), cleanEmail],
    ),
    sql.query(
      `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, details)
       VALUES ($1, 'verification_changed', $2, $3, $4::jsonb)`,
      [customerId, userId, actorAccount, JSON.stringify({ updatedMobiles: parsedMobiles.length, emailUpdated: Boolean(cleanEmail) })],
    ),
    sql.query(
      `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
       ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
    ),
  ])
  const sync = await getSyncState(sql)
  return {
    syncRevision: sync.revision,
    customer: mapCustomer({ ...row, email: cleanEmail, mobile_numbers: parsedMobiles }),
  }
}

export async function saveFollowUpV2ConfigDb(
  sql: Sql,
  userId: string,
  actorAccount: string,
  rawConfig: Partial<FollowUpV2Config>,
) {
  const config = normalizeV2Config(rawConfig)
  await sql.transaction([
    sql.query(
      `INSERT INTO follow_up_v2_config (
         id, daily_target, allocation_recurring, allocation_reactivation, allocation_development,
         repeat_intervals_days, default_repeat_interval_days, working_days, outcome_rules,
         updated_by, updated_at
       ) VALUES (1,$1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8::jsonb,$9,now())
       ON CONFLICT (id) DO UPDATE SET
         daily_target = EXCLUDED.daily_target,
         allocation_recurring = EXCLUDED.allocation_recurring,
         allocation_reactivation = EXCLUDED.allocation_reactivation,
         allocation_development = EXCLUDED.allocation_development,
         repeat_intervals_days = EXCLUDED.repeat_intervals_days,
         default_repeat_interval_days = EXCLUDED.default_repeat_interval_days,
         working_days = EXCLUDED.working_days,
         outcome_rules = EXCLUDED.outcome_rules,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [
        config.dailyTarget,
        config.allocationRecurring,
        config.allocationReactivation,
        config.allocationDevelopment,
        JSON.stringify(config.repeatIntervalsDays),
        config.defaultRepeatIntervalDays,
        JSON.stringify(config.workingDays),
        JSON.stringify(config.outcomeRules),
        userId,
      ],
    ),
    sql.query(
      `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, details)
       VALUES (NULL, 'config_changed', $1, $2, $3::jsonb)`,
      [userId, actorAccount, JSON.stringify({ dailyTarget: config.dailyTarget, allocationRecurring: config.allocationRecurring, allocationReactivation: config.allocationReactivation, allocationDevelopment: config.allocationDevelopment })],
    ),
    sql.query(
      `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
       ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
    ),
  ])
  const sync = await getSyncState(sql)
  return { syncRevision: sync.revision, followUpV2Config: { ...config, updatedAt: new Date().toISOString() } }
}

export async function assignCustomersDb(
  sql: Sql,
  userId: string,
  actorAccount: string,
  assignments: Array<{ customerId: string; assignedTo: string | null }>,
) {
  const clean = assignments
    .filter(a => a.customerId.trim().length > 0)
    .slice(0, 500)
    .map(a => ({ customerId: a.customerId.trim(), assignedTo: a.assignedTo?.trim().slice(0, 100) || null }))
  if (!clean.length) throw new Error("Select at least one customer to assign.")

  const statements = []
  const nowIso = new Date().toISOString()
  for (const item of clean) {
    const assignedAt = item.assignedTo ? nowIso : null
    const assignedBy = item.assignedTo ? userId : null
    statements.push(
      sql.query(
        `INSERT INTO customer_follow_up_meta (customer_id, assigned_to, assigned_at, assigned_by, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (customer_id) DO UPDATE SET
           assigned_to = EXCLUDED.assigned_to,
           assigned_at = EXCLUDED.assigned_at,
           assigned_by = EXCLUDED.assigned_by,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [item.customerId, item.assignedTo, assignedAt, assignedBy, userId],
      ),
      sql.query(
        `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
         VALUES ($1, 'assignment_changed', $2, $3, $4, $5::jsonb)`,
        [item.customerId, userId, actorAccount, item.assignedTo, JSON.stringify({ assignedTo: item.assignedTo })],
      ),
    )
  }
  statements.push(sql.query(
    `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
     ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
  ))
  await sql.transaction(statements)

  const ids = clean.map(c => c.customerId)
  const [rows, sync] = await Promise.all([
    safeQuery<Parameters<typeof mapMetaRow>[0]>(
      sql,
      `SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
              priority_override, verification_status, verification_notes, prospect_reason,
              contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
              updated_at::text AS updated_at
         FROM customer_follow_up_meta WHERE customer_id = ANY($1::text[])`,
      [ids],
    ),
    getSyncState(sql),
  ])
  return { syncRevision: sync.revision, updatedMeta: rows.map(mapMetaRow) }
}

export async function overrideCustomerPriorityDb(
  sql: Sql,
  userId: string,
  actorAccount: string,
  customerId: string,
  priorityOverride: PriorityLevel | null,
) {
  const exists = await sql.query(`SELECT id FROM customers WHERE id = $1`, [customerId])
  if (!exists.length) throw new Error("Customer was not found.")
  await sql.transaction([
    sql.query(
      `INSERT INTO customer_follow_up_meta (customer_id, priority_override, updated_by, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (customer_id) DO UPDATE SET
         priority_override = EXCLUDED.priority_override,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [customerId, priorityOverride, userId],
    ),
    sql.query(
      `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, details)
       VALUES ($1, 'priority_changed', $2, $3, $4::jsonb)`,
      [customerId, userId, actorAccount, JSON.stringify({ priorityOverride })],
    ),
    sql.query(
      `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
       ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
    ),
  ])
  const [rows, sync] = await Promise.all([
    safeQuery<Parameters<typeof mapMetaRow>[0]>(
      sql,
      `SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
              priority_override, verification_status, verification_notes, prospect_reason,
              contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
              updated_at::text AS updated_at
         FROM customer_follow_up_meta WHERE customer_id = $1`,
      [customerId],
    ),
    getSyncState(sql),
  ])
  return { syncRevision: sync.revision, customerMeta: rows[0] ? mapMetaRow(rows[0]) : undefined }
}

export async function updateCustomerVerificationDb(
  sql: Sql,
  role: UserRole,
  userId: string,
  actorAccount: string,
  customerId: string,
  patch: {
    verificationStatus: VerificationStatus
    verificationNotes?: string
    prospectReason?: ProspectReason | null
    clearSuspension?: boolean
  },
) {
  const existingRows = await safeQuery<Parameters<typeof mapMetaRow>[0]>(
    sql,
    `SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
            priority_override, verification_status, verification_notes, prospect_reason,
            contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
            updated_at::text AS updated_at
       FROM customer_follow_up_meta WHERE customer_id = $1`,
    [customerId],
  )
  const existing = existingRows[0] ? mapMetaRow(existingRows[0]) : undefined
  if (
    role === "staff" &&
    (existing?.verificationStatus === "do_not_contact" || existing?.verificationStatus === "business_closed") &&
    patch.verificationStatus !== existing.verificationStatus
  ) {
    throw new Error("Only the Owner can reverse Do Not Contact or Business Closed status.")
  }
  const autoDisabled = patch.verificationStatus === "business_closed" || patch.verificationStatus === "do_not_contact"
  const suspended = patch.clearSuspension && role === "owner" ? null : existing?.contactSuspendedUntil ?? null
  await sql.transaction([
    sql.query(
      `INSERT INTO customer_follow_up_meta (
         customer_id, verification_status, verification_notes, prospect_reason,
         contact_suspended_until, auto_followup_disabled, updated_by, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,now())
       ON CONFLICT (customer_id) DO UPDATE SET
         verification_status = EXCLUDED.verification_status,
         verification_notes = EXCLUDED.verification_notes,
         prospect_reason = EXCLUDED.prospect_reason,
         contact_suspended_until = EXCLUDED.contact_suspended_until,
         auto_followup_disabled = EXCLUDED.auto_followup_disabled,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [
        customerId,
        patch.verificationStatus,
        (patch.verificationNotes ?? existing?.verificationNotes ?? "").trim().slice(0, 500),
        patch.prospectReason !== undefined ? patch.prospectReason : (existing?.prospectReason ?? null),
        suspended,
        autoDisabled,
        userId,
      ],
    ),
    sql.query(
      `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, details)
       VALUES ($1, 'verification_changed', $2, $3, $4::jsonb)`,
      [customerId, userId, actorAccount, JSON.stringify(patch)],
    ),
    sql.query(
      `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
       ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
    ),
  ])
  const [rows, sync] = await Promise.all([
    safeQuery<Parameters<typeof mapMetaRow>[0]>(
      sql,
      `SELECT customer_id, assigned_to, assigned_at::text AS assigned_at, assigned_by,
              priority_override, verification_status, verification_notes, prospect_reason,
              contact_suspended_until::text AS contact_suspended_until, auto_followup_disabled,
              updated_at::text AS updated_at
         FROM customer_follow_up_meta WHERE customer_id = $1`,
      [customerId],
    ),
    getSyncState(sql),
  ])
  return { syncRevision: sync.revision, customerMeta: rows[0] ? mapMetaRow(rows[0]) : undefined }
}

export async function loadCustomerAuditLogDb(sql: Sql, customerId: string) {
  const rows = await safeQuery<Parameters<typeof mapAuditRow>[0]>(
    sql,
    `SELECT id, customer_id, action_type, actor_user_id, actor_account, follow_up_by, details,
            created_at::text AS created_at
       FROM follow_up_audit_log
      WHERE customer_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 100`,
    [customerId],
  )
  return { entries: rows.map(mapAuditRow) }
}

export async function deleteFollowUpEventDb(
  sql: Sql,
  actorUserId: string,
  actorAccount: string,
  customerId: string,
  eventId: string,
) {
  const found = await sql.query(
    `SELECT id, task_id, follow_up_by, contact_date::text AS contact_date,
            outcome, response, remarks, status
       FROM follow_up_events
      WHERE id = $1 AND customer_id = $2
      LIMIT 1`,
    [eventId, customerId],
  )
  const ev = found[0] as {
    id: string
    task_id: string | null
    follow_up_by: string | null
    contact_date: string
    outcome: string | null
    response: string
    remarks: string
    status: string
  } | undefined
  if (!ev) throw new Error("Follow-up update was not found.")

  await sql.query(
    `DELETE FROM follow_up_events WHERE id = $1 AND customer_id = $2`,
    [eventId, customerId],
  )

  if (ev.task_id) {
    const remainingForTask = await sql.query(
      `SELECT id, status, next_date::text AS next_date
         FROM follow_up_events
        WHERE task_id = $1 AND customer_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [ev.task_id, customerId],
    )
    const latest = remainingForTask[0] as { id: string; status: string; next_date: string | null } | undefined
    if (latest) {
      await safeQuery(
        sql,
        `UPDATE follow_up_tasks
            SET latest_event_id = $2, status = $3, next_date = $4, updated_at = now()
          WHERE id = $1 AND customer_id = $5`,
        [ev.task_id, latest.id, latest.status, latest.next_date, customerId],
      )
    } else {
      await safeQuery(
        sql,
        `DELETE FROM follow_up_tasks WHERE id = $1 AND customer_id = $2`,
        [ev.task_id, customerId],
      )
    }
  }

  await safeQuery(
    sql,
    `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
     VALUES ($1, 'status_changed', $2, $3, $4, $5::jsonb)`,
    [
      customerId,
      actorUserId,
      actorAccount,
      ev.follow_up_by,
      JSON.stringify({
        reason: "owner_deleted_entry",
        deletedEventId: ev.id,
        deletedContactDate: ev.contact_date,
        deletedOutcome: ev.outcome ?? ev.response,
        deletedStatus: ev.status,
        deletedRemarks: ev.remarks,
      }),
    ],
  )

  await bumpSync(sql)
  const [sync, events] = await Promise.all([
    getSyncState(sql),
    loadFollowUpEvents(sql, customerId),
  ])
  return {
    syncRevision: sync.revision,
    customerId,
    followUps: events.map(mapFollowUp),
  }
}

export interface CustomerEmailContextPayload {
  customerId: string
  email: string
  altEmails: string[]
  contactPerson: string
  valueTier: string
  valueCategory: string
  unsubscribed: boolean
  recentEmail: { date: string; email: string } | null
  zohoConfigured: boolean
}

function parseEmailContactNotes(raw: unknown): { person: string; tier: string; cat: string; alt: string[] } {
  if (typeof raw !== "string" || !raw.trim()) return { person: "", tier: "", cat: "", alt: [] }
  try {
    const parsed = JSON.parse(raw) as { person?: unknown; tier?: unknown; cat?: unknown; alt?: unknown }
    return {
      person: typeof parsed.person === "string" ? parsed.person.trim() : "",
      tier: typeof parsed.tier === "string" ? parsed.tier.trim() : "",
      cat: typeof parsed.cat === "string" ? parsed.cat.trim() : "",
      alt: Array.isArray(parsed.alt) ? parsed.alt.filter((e): e is string => typeof e === "string" && e.includes("@")) : [],
    }
  } catch {
    return { person: "", tier: "", cat: "", alt: [] }
  }
}

export async function loadCustomerEmailContextDb(
  sql: Sql,
  customerId: string,
  checkEmail?: string,
): Promise<CustomerEmailContextPayload> {
  const customerRows = await loadCustomerRows(sql, customerId)
  const customer = customerRows[0]
  if (!customer) throw new Error("Customer was not found.")

  const ecRows = await safeQuery<{ email: string; notes: string }>(
    sql,
    `SELECT email, notes FROM email_contacts WHERE customer_id = $1 LIMIT 1`,
    [customerId],
  )
  const meta = parseEmailContactNotes(ecRows[0]?.notes)
  const email = (ecRows[0]?.email ?? customer.email ?? "").trim().toLowerCase()
  const targetEmail = (checkEmail?.trim() || email).toLowerCase()

  let unsubscribed = false
  if (targetEmail) {
    const unsubRows = await safeQuery<{ id: string | number }>(
      sql,
      `SELECT id FROM email_unsubscribes WHERE normalized_email = $1 LIMIT 1`,
      [targetEmail],
    )
    unsubscribed = unsubRows.length > 0
  }

  let recentEmail: { date: string; email: string } | null = null
  const recentRows = await safeQuery<{ sent_date: string; recipient_email: string }>(
    sql,
    `SELECT to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS sent_date,
            recipient_email
       FROM email_logs
      WHERE (customer_id = $1 OR ($2 <> '' AND lower(recipient_email) = $2))
        AND status = 'sent'
        AND created_at >= now() - interval '7 days'
      ORDER BY created_at DESC
      LIMIT 1`,
    [customerId, targetEmail],
  )
  if (recentRows[0]) {
    recentEmail = { date: recentRows[0].sent_date, email: recentRows[0].recipient_email }
  }

  const zohoConfigured = Boolean(process.env.ZOHO_EMAIL?.trim() && process.env.ZOHO_APP_PASSWORD?.trim())
  return {
    customerId,
    email,
    altEmails: meta.alt,
    contactPerson: meta.person,
    valueTier: meta.tier,
    valueCategory: meta.cat,
    unsubscribed,
    recentEmail,
    zohoConfigured,
  }
}

export async function saveCustomerEmailDb(
  sql: Sql,
  customerId: string,
  email: string,
): Promise<{ email: string; syncRevision: string }> {
  const customerRows = await loadCustomerRows(sql, customerId)
  if (!customerRows[0]) throw new Error("Customer was not found.")
  const cleanEmail = email.trim().toLowerCase()

  // Keep updated_by NULL because email_contacts.updated_by references email_users(id).
  await sql.query(
    `INSERT INTO email_contacts (customer_id, email, normalized_email, source, verified, import_batch_id, notes, updated_by, updated_at)
     VALUES ($1, $2, $3, 'manual', false, 'manual-followup', '', NULL, now())
     ON CONFLICT (customer_id) DO UPDATE SET
       email = EXCLUDED.email,
       normalized_email = EXCLUDED.normalized_email,
       source = 'manual',
       updated_by = NULL,
       updated_at = now()`,
    [customerId, cleanEmail, cleanEmail],
  )
  await bumpSync(sql)
  const sync = await getSyncState(sql)
  return { email: cleanEmail, syncRevision: sync.revision }
}

export async function logCustomerEmailDb(
  sql: Sql,
  _role: UserRole,
  recordedByUserId: string,
  actorAccount: string,
  payload: {
    customerId: string
    toEmail: string
    subject: string
    templateKey: string
    followUpBy: string
    saveEmail?: boolean
    purchaseDate?: string | null
    creditedUserId?: string | null
  },
) {
  const customerRows = await loadCustomerRows(sql, payload.customerId)
  const customerRow = customerRows[0]
  if (!customerRow) throw new Error("Customer was not found.")

  const cleanEmail = payload.toEmail.trim().toLowerCase()
  const cleanSubject = payload.subject.trim().slice(0, 240)
  const contactDate = businessToday()
  const eventId = randomUUID()
  const createdAt = new Date().toISOString()
  const remarks = `Email sent via Zoho Mail to ${cleanEmail} — Subject: ${cleanSubject}`.slice(0, 500)

  if (payload.saveEmail) {
    await sql.query(
      `INSERT INTO email_contacts (customer_id, email, normalized_email, source, verified, import_batch_id, notes, updated_by, updated_at)
       VALUES ($1, $2, $3, 'manual', false, 'manual-followup', '', NULL, now())
       ON CONFLICT (customer_id) DO UPDATE SET
         email = EXCLUDED.email,
         normalized_email = EXCLUDED.normalized_email,
         source = 'manual',
         updated_by = NULL,
         updated_at = now()`,
      [payload.customerId, cleanEmail, cleanEmail],
    )
  }

  await sql.query(
    `INSERT INTO follow_up_events (
      id, customer_id, task_id, recorded_by, follow_up_by,
      communication_method, communication_methods, contact_date, purchase_date, response, remarks,
      next_date, status, reason_ids, created_at,
      authenticated_account, outcome, next_action, system_generated, credited_user_id
    ) VALUES ($1,$2,$3,$4,$5,'Email','["Email"]'::jsonb,$6,$7,'Other',$8,NULL,'Contacted','[]'::jsonb,$9,$10,'Customer Contacted','Email sent via Zoho Mail',false,$11)`,
    [
      eventId,
      payload.customerId,
      eventId,
      recordedByUserId,
      payload.followUpBy,
      contactDate,
      payload.purchaseDate || null,
      remarks,
      createdAt,
      actorAccount,
      payload.creditedUserId ?? null,
    ],
  )

  // Log in shared email_logs table (provider='dry_run', status='sent' obeys CHECK constraint
  // and keeps the 7-day cooldown aligned with Mail-Automation).
  await safeQuery(
    sql,
    `INSERT INTO email_logs (customer_id, recipient_email, subject, template_slug, provider, status, reason)
     VALUES ($1, $2, $3, $4, 'dry_run', 'sent', 'sent_via_zoho_mail')`,
    [payload.customerId, cleanEmail, cleanSubject, payload.templateKey.slice(0, 80)],
  )

  await safeQuery(
    sql,
    `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, follow_up_by, details)
     VALUES ($1, 'follow_up_recorded', $2, $3, $4, $5::jsonb)`,
    [
      payload.customerId,
      recordedByUserId,
      actorAccount,
      payload.followUpBy,
      JSON.stringify({
        eventId,
        method: "Email",
        methods: ["Email"],
        toEmail: cleanEmail,
        subject: cleanSubject,
        templateKey: payload.templateKey,
        via: "zoho_mail",
      }),
    ],
  )

  await bumpSync(sql)
  const [sync, events] = await Promise.all([
    getSyncState(sql),
    loadFollowUpEvents(sql),
  ])

  return {
    syncRevision: sync.revision,
    followUps: events.map(mapFollowUp),
    ...(payload.saveEmail
      ? { customer: mapCustomer({ ...customerRow, email: cleanEmail }) }
      : {}),
  }
}

export interface StaffProductRateRow {
  productId: string
  name: string
  categoryId: string
  categoryName: string
  nature: PurchasingNature
  unit: string | null
  standardRatePaise: number | null
  mrpPaise: number | null
  billedLines: number
  customerCount: number
  latestRatePaise: number | null
  latestDate: string | null
  latestBillNo: string | null
  minRatePaise: number | null
  maxRatePaise: number | null
  avgRatePaise: number | null
  rateChanged: boolean
  varianceVsStandardPaise: number | null
  varianceVsStandardPct: number | null
  discountVsMrpPct: number | null
}

export interface StaffProductRateHistoryRow {
  id: string
  billDate: string
  billNo: string
  customerName: string
  quantity: number
  unit: string | null
  ratePaise: number
}

/**
 * Read-only product rate summary safe for both Owner and Staff roles.
 * Intentionally excludes invoice totals, GST, and sales revenue amounts.
 */
export async function loadProductRatesDb(
  sql: Sql,
  fromDate?: string | null,
  toDate?: string | null,
): Promise<{ rows: StaffProductRateRow[]; coverageStart: string | null; coveredThrough: string | null }> {
  const from = fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : null
  const to = toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : null
  const [rows, coverageRows] = await Promise.all([
    sql.query(
      `WITH filtered AS (
         SELECT ii.id, ii.product_id, ii.invoice_bill_no, ii.quantity, ii.rate_paise, ii.amount_paise,
                ii.source_row, i.bill_date, i.customer_id
           FROM invoice_items ii
           JOIN invoices i ON i.bill_no = ii.invoice_bill_no
          WHERE ii.rate_paise > 0
            AND ($1::date IS NULL OR i.bill_date >= $1::date)
            AND ($2::date IS NULL OR i.bill_date <= $2::date)
       ),
       agg AS (
         SELECT product_id,
                count(*)::int AS billed_lines,
                count(DISTINCT customer_id)::int AS customer_count,
                min(rate_paise)::text AS min_rate_paise,
                max(rate_paise)::text AS max_rate_paise,
                CASE
                  WHEN COALESCE(sum(CASE WHEN quantity > 0 THEN quantity ELSE 0 END), 0) > 0
                    THEN round(sum(CASE WHEN quantity > 0 THEN amount_paise ELSE 0 END)::numeric
                      / sum(CASE WHEN quantity > 0 THEN quantity ELSE 0 END))::bigint::text
                  ELSE round(avg(rate_paise))::bigint::text
                END AS avg_rate_paise
           FROM filtered
          GROUP BY product_id
       ),
       latest AS (
         SELECT DISTINCT ON (product_id)
                product_id,
                rate_paise::text AS latest_rate_paise,
                bill_date::text AS latest_date,
                invoice_bill_no AS latest_bill_no
           FROM filtered
          ORDER BY product_id, bill_date DESC, invoice_bill_no DESC, source_row DESC, id DESC
       )
       SELECT p.id, p.name, p.category_id, COALESCE(pc.name, 'Unclassified') AS category_name,
              p.nature, p.unit,
              p.standard_rate_paise::text AS standard_rate_paise,
              p.mrp_paise::text AS mrp_paise,
              COALESCE(a.billed_lines, 0) AS billed_lines,
              COALESCE(a.customer_count, 0) AS customer_count,
              l.latest_rate_paise, l.latest_date, l.latest_bill_no,
              a.min_rate_paise, a.max_rate_paise, a.avg_rate_paise
         FROM products p
         LEFT JOIN product_categories pc ON pc.id = p.category_id
         LEFT JOIN agg a ON a.product_id = p.id
         LEFT JOIN latest l ON l.product_id = p.id
        ORDER BY (COALESCE(a.billed_lines, 0) > 0) DESC,
                 (p.standard_rate_paise IS NOT NULL OR p.mrp_paise IS NOT NULL) DESC,
                 p.name ASC`,
      [from, to],
    ),
    sql.query(`SELECT coverage_start::text AS coverage_start, covered_through::text AS covered_through FROM report_coverage WHERE report_type = 'items' LIMIT 1`),
  ])

  const mapped: StaffProductRateRow[] = (rows as Array<{
    id: string; name: string; category_id: string; category_name: string; nature: PurchasingNature;
    unit: string | null; standard_rate_paise: string | null; mrp_paise: string | null;
    billed_lines: number; customer_count: number; latest_rate_paise: string | null;
    latest_date: string | null; latest_bill_no: string | null;
    min_rate_paise: string | null; max_rate_paise: string | null; avg_rate_paise: string | null
  }>).map(row => {
    const standardRatePaise = row.standard_rate_paise != null ? Number(row.standard_rate_paise) : null
    const mrpPaise = row.mrp_paise != null ? Number(row.mrp_paise) : null
    const latestRatePaise = row.latest_rate_paise != null ? Number(row.latest_rate_paise) : null
    const minRatePaise = row.min_rate_paise != null ? Number(row.min_rate_paise) : null
    const maxRatePaise = row.max_rate_paise != null ? Number(row.max_rate_paise) : null
    const avgRatePaise = row.avg_rate_paise != null ? Number(row.avg_rate_paise) : null
    const varianceVsStandardPaise = latestRatePaise !== null && standardRatePaise !== null
      ? latestRatePaise - standardRatePaise
      : null
    const varianceVsStandardPct = varianceVsStandardPaise !== null && standardRatePaise !== null && standardRatePaise > 0
      ? (varianceVsStandardPaise / standardRatePaise) * 100
      : null
    const discountVsMrpPct = latestRatePaise !== null && mrpPaise !== null && mrpPaise > 0
      ? ((mrpPaise - latestRatePaise) / mrpPaise) * 100
      : null
    return {
      productId: row.id,
      name: row.name,
      categoryId: row.category_id,
      categoryName: row.category_name,
      nature: row.nature,
      unit: row.unit,
      standardRatePaise,
      mrpPaise,
      billedLines: Number(row.billed_lines ?? 0),
      customerCount: Number(row.customer_count ?? 0),
      latestRatePaise,
      latestDate: row.latest_date ?? null,
      latestBillNo: row.latest_bill_no ?? null,
      minRatePaise,
      maxRatePaise,
      avgRatePaise,
      rateChanged: minRatePaise !== null && maxRatePaise !== null && minRatePaise !== maxRatePaise,
      varianceVsStandardPaise,
      varianceVsStandardPct,
      discountVsMrpPct,
    }
  })
  const cov = coverageRows[0] as { coverage_start?: string | null; covered_through?: string | null } | undefined
  return {
    rows: mapped,
    coverageStart: cov?.coverage_start ?? null,
    coveredThrough: cov?.covered_through ?? null,
  }
}

/**
 * Read-only per-line billed rate history for one product (no revenue totals or GST).
 */
export async function loadProductRateHistoryDb(
  sql: Sql,
  productId: string,
  fromDate?: string | null,
  toDate?: string | null,
): Promise<{
  product: { id: string; name: string; unit: string | null; standardRatePaise: number | null; mrpPaise: number | null }
  entries: StaffProductRateHistoryRow[]
}> {
  const from = fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : null
  const to = toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : null
  const [products, rows] = await Promise.all([
    sql.query(
      `SELECT id, name, unit, standard_rate_paise::text AS standard_rate_paise, mrp_paise::text AS mrp_paise
         FROM products WHERE id = $1 LIMIT 1`,
      [productId],
    ),
    sql.query(
      `SELECT ii.id, i.bill_date::text AS bill_date, ii.invoice_bill_no AS bill_no,
              COALESCE(c.name, i.party_name) AS customer_name,
              ii.quantity::text AS quantity, p.unit, ii.rate_paise::text AS rate_paise
         FROM invoice_items ii
         JOIN invoices i ON i.bill_no = ii.invoice_bill_no
         JOIN products p ON p.id = ii.product_id
         LEFT JOIN customers c ON c.id = i.customer_id
        WHERE ii.product_id = $1
          AND ii.rate_paise > 0
          AND ($2::date IS NULL OR i.bill_date >= $2::date)
          AND ($3::date IS NULL OR i.bill_date <= $3::date)
        ORDER BY i.bill_date DESC, ii.invoice_bill_no DESC, ii.source_row DESC, ii.id DESC
        LIMIT 250`,
      [productId, from, to],
    ),
  ])
  const productRow = products[0] as {
    id: string; name: string; unit: string | null;
    standard_rate_paise: string | null; mrp_paise: string | null
  } | undefined
  if (!productRow) throw new Error("Product was not found.")
  return {
    product: {
      id: productRow.id,
      name: productRow.name,
      unit: productRow.unit,
      standardRatePaise: productRow.standard_rate_paise != null ? Number(productRow.standard_rate_paise) : null,
      mrpPaise: productRow.mrp_paise != null ? Number(productRow.mrp_paise) : null,
    },
    entries: (rows as Array<{
      id: string; bill_date: string; bill_no: string; customer_name: string;
      quantity: string; unit: string | null; rate_paise: string
    }>).map(row => ({
      id: row.id,
      billDate: row.bill_date,
      billNo: row.bill_no,
      customerName: row.customer_name,
      quantity: Number(row.quantity),
      unit: row.unit,
      ratePaise: Number(row.rate_paise),
    })),
  }
}

export async function saveProductDb(
  sql: Sql,
  productId: string,
  categoryId: string,
  nature: PurchasingNature,
  rates?: { standardRatePaise?: number | null; mrpPaise?: number | null },
  actorUserId?: string,
) {
  if (!PURCHASING_NATURES.includes(nature)) throw new Error("Choose a valid purchasing nature.")
  const products = await sql.query(
    `SELECT id, standard_rate_paise::text AS standard_rate_paise, mrp_paise::text AS mrp_paise, rate_updated_at::text AS rate_updated_at
       FROM products WHERE id = $1`,
    [productId],
  )
  if (!products.length) throw new Error("Product was not found.")
  if (categoryId !== unclassifiedCategory.id) {
    const categories = await sql.query(`SELECT id FROM product_categories WHERE id = $1`, [categoryId])
    if (!categories.length) throw new Error("Choose a valid product category.")
  } else {
    await sql.query(`INSERT INTO product_categories (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [unclassifiedCategory.id, unclassifiedCategory.name])
  }
  const existing = products[0] as { standard_rate_paise: string | null; mrp_paise: string | null; rate_updated_at: string | null }
  const hasRates = rates !== undefined
  const nextStandard = hasRates && rates.standardRatePaise !== undefined
    ? rates.standardRatePaise
    : (existing.standard_rate_paise != null ? Number(existing.standard_rate_paise) : null)
  const nextMrp = hasRates && rates.mrpPaise !== undefined
    ? rates.mrpPaise
    : (existing.mrp_paise != null ? Number(existing.mrp_paise) : null)
  let rateUpdatedAt: string | null = existing.rate_updated_at ?? null
  if (hasRates) {
    for (const [label, value] of [["Standard rate", nextStandard], ["MRP", nextMrp]] as const) {
      if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
        throw new Error(`${label} must be a non-negative amount.`)
      }
    }
    const updated = await sql.query(
      `UPDATE products
          SET category_id = $2, nature = $3,
              standard_rate_paise = $4, mrp_paise = $5,
              rate_updated_at = now(), rate_updated_by = $6, updated_at = now()
        WHERE id = $1
        RETURNING rate_updated_at::text AS rate_updated_at`,
      [productId, categoryId, nature, nextStandard, nextMrp, actorUserId ?? null],
    )
    rateUpdatedAt = (updated[0] as { rate_updated_at?: string | null } | undefined)?.rate_updated_at ?? new Date().toISOString()
  } else {
    await sql.query(
      `UPDATE products SET category_id = $2, nature = $3, updated_at = now() WHERE id = $1`,
      [productId, categoryId, nature],
    )
  }
  await bumpSync(sql)
  const sync = await getSyncState(sql)
  return {
    syncRevision: sync.revision,
    productId,
    categoryId,
    nature,
    ...(hasRates ? { standardRatePaise: nextStandard, mrpPaise: nextMrp, rateUpdatedAt } : {}),
  }
}

export async function saveSettingsDb(sql: Sql, settings: Settings) {
  await sql.query(
    `INSERT INTO workspace_settings (id, company_name, financial_year, amount_type, date_format, theme, updated_at)
     VALUES (1, $1, $2, $3, $4, $5, now())
     ON CONFLICT (id) DO UPDATE SET
       company_name = EXCLUDED.company_name,
       financial_year = EXCLUDED.financial_year,
       amount_type = EXCLUDED.amount_type,
       date_format = EXCLUDED.date_format,
       theme = EXCLUDED.theme,
       updated_at = now()`,
    [settings.companyName, settings.financialYear, settings.amountType, settings.dateFormat, settings.theme],
  )
  await bumpSync(sql)
  const sync = await getSyncState(sql)
  return { syncRevision: sync.revision, settings }
}

export async function markNotificationsReadDb(sql: Sql, ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))]
  if (unique.length) {
    const placeholders = unique.map((_, i) => `($${i + 1})`).join(",")
    await sql.query(`INSERT INTO read_notifications (notification_id) VALUES ${placeholders} ON CONFLICT DO NOTHING`, unique)
    await bumpSync(sql)
  }
  const [readRows, sync] = await Promise.all([
    sql.query(`SELECT notification_id FROM read_notifications`),
    getSyncState(sql),
  ])
  return { syncRevision: sync.revision, readNotifications: (readRows as Array<{ notification_id: string }>).map(r => r.notification_id) }
}

export function revisionOfState(id: string, syncRevision: string) {
  return createHash("sha256").update(id + "\n" + syncRevision).digest("hex")
}

export async function applyWorkbookToNeon(
  sql: Sql,
  userId: string,
  current: DemoState,
  plan: ReturnType<typeof planWorkbook>,
  importedAt: string,
) {
  const next = applyWorkbook(current, plan, importedAt)
  const record = next.imports[0]
  if (!record) return

  await sql.query(
    `INSERT INTO import_runs (
      id, report_type, source_label, imported_at, imported_by, added_count, duplicate_count, rejected_count,
      total_count, unmatched_count, review_count, replacements_count, coverage_through,
      reported_from, reported_to, latest_transaction, duplicate_refs, workbook_summary
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb)
    ON CONFLICT (id) DO NOTHING`,
    [
      record.id, record.reportType, record.fileName, record.importedAt, userId,
      record.added, record.duplicates, record.rejected,
      record.total ?? null, record.unmatched ?? null, record.review ?? null, record.replacements ?? null,
      record.coverageThrough || null, record.reportedFrom || null, record.reportedTo || null,
      record.latestTransaction || null,
      record.duplicateRefs ? JSON.stringify(record.duplicateRefs) : null,
      record.workbook ? JSON.stringify(record.workbook) : null,
    ],
  )

  const existingCustomers = new Set(current.customers.map(c => c.id))
  const newCustomers = next.customers.filter(c => !existingCustomers.has(c.id))
  for (let i = 0; i < newCustomers.length; i += 100) {
    const chunk = newCustomers.slice(i, i + 100)
    const placeholders = chunk.map((_, idx) => `($${idx * 5 + 1},$${idx * 5 + 2},$${idx * 5 + 3},$${idx * 5 + 4},$${idx * 5 + 5}::jsonb)`).join(",")
    await sql.query(
      `INSERT INTO customers (id, name, normalized_name, city, mobile_numbers) VALUES ${placeholders} ON CONFLICT (id) DO NOTHING`,
      chunk.flatMap(c => [c.id, c.name, normalizeName(c.name), c.city ?? "", JSON.stringify(c.mobileNumbers ?? [])]),
    )
  }

  const existingCategories = new Set(current.categories.map(c => c.id))
  for (const cat of next.categories.filter(c => !existingCategories.has(c.id))) {
    await sql.query(`INSERT INTO product_categories (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [cat.id, cat.name])
  }

  const existingProducts = new Set(current.products.map(p => p.id))
  const newProducts = next.products.filter(p => !existingProducts.has(p.id))
  for (let i = 0; i < newProducts.length; i += 100) {
    const chunk = newProducts.slice(i, i + 100)
    const placeholders = chunk.map((_, idx) => `($${idx * 7 + 1},$${idx * 7 + 2},$${idx * 7 + 3},$${idx * 7 + 4},$${idx * 7 + 5},$${idx * 7 + 6},$${idx * 7 + 7})`).join(",")
    await sql.query(
      `INSERT INTO products (id, name, normalized_name, category_id, nature, unit, active) VALUES ${placeholders} ON CONFLICT (id) DO NOTHING`,
      chunk.flatMap(p => [p.id, p.name, p.normalizedName, p.categoryId, p.nature, p.unit ?? null, p.active !== false]),
    )
  }

  const existingBills = new Set(current.invoices.map(inv => inv.source.billNo))
  const newInvoices = next.invoices.filter(inv => !existingBills.has(inv.source.billNo))
  for (let i = 0; i < newInvoices.length; i += 150) {
    const chunk = newInvoices.slice(i, i + 150)
    const placeholders = chunk.map((_, idx) => `(${Array.from({ length: 17 }, (_, j) => `$${idx * 17 + j + 1}`).join(",")})`).join(",")
    await sql.query(
      `INSERT INTO invoices (
        bill_no, customer_id, import_batch_id, po_no, bill_date, po_date, raw_po_date, cd,
        party_name, city_name, party_gstin_no, gst_assessable_paise, state_tax_paise,
        central_tax_paise, integrated_tax_paise, cess_paise, bill_amount_paise
      ) VALUES ${placeholders} ON CONFLICT (bill_no) DO NOTHING`,
      chunk.flatMap(inv => [
        inv.source.billNo, inv.customerId, inv.importBatch ?? record.id, inv.source.poNo ?? "",
        inv.source.billDate, inv.source.poDate || null, inv.source.rawPoDate ?? null, inv.source.cd ?? "",
        inv.source.partyName, inv.source.cityName ?? "", inv.source.partyGstinNo ?? "",
        inv.source.gstAssessableAmount, inv.source.stateTaxAmount ?? null,
        inv.source.centralTaxAmount ?? null, inv.source.integratedTaxAmount ?? null,
        inv.source.cessAmount ?? 0, inv.source.billAmount,
      ]),
    )
  }

  const existingItemIds = new Set(current.invoiceItems.map(it => it.id))
  const newItems = next.invoiceItems.filter(it => !existingItemIds.has(it.id))
  for (let i = 0; i < newItems.length; i += 200) {
    const chunk = newItems.slice(i, i + 200)
    const placeholders = chunk.map((_, idx) => `(${Array.from({ length: 13 }, (_, j) => `$${idx * 13 + j + 1}`).join(",")})`).join(",")
    await sql.query(
      `INSERT INTO invoice_items (
        id, invoice_bill_no, product_id, import_batch_id, quantity, rate_paise, amount_paise,
        source_bill_no_a, source_bill_no_c, source_ri, source_row, source_sheet, source_bill_date
      ) VALUES ${placeholders} ON CONFLICT (id) DO NOTHING`,
      chunk.flatMap(it => [
        it.id, it.invoiceBillNo, it.productId, it.source.batch || record.id,
        it.quantity, it.ratePaise, it.amountPaise,
        it.source.billNoA, it.source.billNoC, it.source.ri ?? "",
        it.source.row, it.source.sheet ?? null, it.source.billDate || null,
      ]),
    )
  }

  // Record non-destructive follow-up reassessment audit entries for customers
  // who received new invoices. Never delete historical follow-up records and never
  // close unrelated scheduled callbacks, complaints, or requirements.
  if (newInvoices.length > 0) {
    const affectedIds = [...new Set(newInvoices.map(inv => inv.customerId))]
    await reassessAfterInvoiceImport(sql, affectedIds, userId).catch(() => {})
    const prevInvoiceCustomers = new Set(current.invoices.map(inv => inv.customerId))
    for (const cid of affectedIds.slice(0, 500)) {
      const wasProspect = !prevInvoiceCustomers.has(cid)
      await safeQuery(
        sql,
        `INSERT INTO follow_up_audit_log (customer_id, action_type, actor_user_id, actor_account, details)
         VALUES ($1, 'import_reassessment', $2, 'system-import', $3::jsonb)`,
        [
          cid, userId,
          JSON.stringify({
            importId: record.id,
            convertedFromProspect: wasProspect,
            newInvoiceCount: newInvoices.filter(i => i.customerId === cid).length,
          }),
        ],
      )
    }
  }

  await bumpSync(sql)
}

export async function previewImportDeletionDb(sql: Sql, id: string) {
  const current = await loadWorkspaceState(sql, "owner")
  const plan = planImportDeletion(current, id)
  return { ...plan.preview, revision: revisionOfState(id, current.syncRevision) }
}

export async function confirmImportDeletionDb(sql: Sql, userId: string, id: string, revision: string) {
  const current = await loadWorkspaceState(sql, "owner")
  if (revisionOfState(id, current.syncRevision) !== revision) {
    throw new Error("The workspace changed. Reopen the deletion preview before confirming.")
  }
  const plan = planImportDeletion(current, id)
  const deletedAt = new Date().toISOString()
  const next = applyImportDeletion(current, plan, deletedAt, "neon-audit-snapshot")
  const deletedEntry = next.deletedImports?.[0]

  const keepBills = new Set(next.invoices.map(inv => inv.source.billNo))
  const removedBills = current.invoices.filter(inv => !keepBills.has(inv.source.billNo)).map(inv => inv.source.billNo)
  const keepItems = new Set(next.invoiceItems.map(it => it.id))
  const removedItems = current.invoiceItems.filter(it => !keepItems.has(it.id)).map(it => it.id)

  for (let i = 0; i < removedItems.length; i += 500) {
    const chunk = removedItems.slice(i, i + 500)
    await sql.query(`DELETE FROM invoice_items WHERE id = ANY($1::text[])`, [chunk])
  }
  for (let i = 0; i < removedBills.length; i += 500) {
    const chunk = removedBills.slice(i, i + 500)
    await sql.query(`DELETE FROM invoices WHERE bill_no = ANY($1::text[])`, [chunk])
  }
  if (deletedEntry) {
    await sql.query(
      `INSERT INTO deleted_import_runs (import_id, record_snapshot, deleted_at, deleted_by, removed_count, shared_count, dependent_count, backup_label)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8)`,
      [id, JSON.stringify(deletedEntry.record), deletedAt, userId, deletedEntry.removed, deletedEntry.shared, deletedEntry.dependent, deletedEntry.backup],
    )
  }
  await sql.query(`DELETE FROM import_runs WHERE id = $1`, [id])
  for (const type of ["invoice", "items"] as const) {
    await sql.query(
      `UPDATE report_coverage SET coverage_start = $2, covered_through = $3, updated_at = now() WHERE report_type = $1`,
      [type, next.coverageStart?.[type] ?? null, next.coverage[type] || null],
    )
  }
  await bumpSync(sql)
}
