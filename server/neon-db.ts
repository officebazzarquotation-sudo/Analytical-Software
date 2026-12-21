import { createHash, randomUUID } from "node:crypto"
import type { NeonQueryFunction } from "@neondatabase/serverless"
import { businessToday } from "../src/domain/dates"
import { followUpSchema, mobileNumbersSchema } from "../src/domain/follow-ups/follow-ups"
import { PURCHASING_NATURES, unclassifiedCategory } from "../src/domain/products/types"
import type { InvoiceItem, Product, ProductCategory, PurchasingNature, ReportType, TransactionReportType } from "../src/domain/products/types"
import type {
  CommunicationMethod, Customer, DemoState, FollowUpEvent, FollowUpInput,
  ImportDeletion, ImportRecord, Invoice, Settings,
} from "../src/domain/types"
import { applyImportDeletion, planImportDeletion } from "../src/services/import-deletion"
import { applyWorkbook, planWorkbook } from "../src/services/workbook-import"
import type { MobileEdit } from "../src/repositories/demo-repository"
import { customerOverview } from "../src/services/selectors"
import type { UserRole } from "./auth"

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

function mapCustomer(row: { id: string; name: string; city: string; mobile_numbers: string[] | null }): Customer {
  return {
    id: row.id,
    name: row.name,
    city: row.city ?? "",
    mobileNumbers: Array.isArray(row.mobile_numbers) ? row.mobile_numbers : [],
  }
}

function mapFollowUp(row: {
  id: string; customer_id: string; task_id: string | null; follow_up_by: string | null;
  communication_method: CommunicationMethod | null; contact_date: string; purchase_date: string | null;
  response: FollowUpEvent["response"]; remarks: string; next_date: string | null;
  status: FollowUpEvent["status"]; reason_ids: string[] | null; created_at: string | null
}): FollowUpEvent {
  return {
    id: row.id,
    customerId: row.customer_id,
    taskId: row.task_id ?? undefined,
    followUpBy: row.follow_up_by ?? undefined,
    communicationMethod: row.communication_method ?? undefined,
    contactDate: row.contact_date,
    purchaseDate: row.purchase_date ?? null,
    response: row.response,
    remarks: row.remarks ?? "",
    nextDate: row.next_date ?? "",
    status: row.status,
    reasonIds: Array.isArray(row.reason_ids) ? row.reason_ids : [],
    createdAt: row.created_at ?? undefined,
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
    countsRow, importRows, deletedRows,
  ] = await Promise.all([
    sql.query(`SELECT id, name, city, mobile_numbers FROM customers ORDER BY name`),
    sql.query(`SELECT id, name FROM product_categories ORDER BY name`),
    sql.query(`SELECT id, name, normalized_name, category_id, nature, unit, active FROM products ORDER BY name`),
    sql.query(
      `SELECT id, customer_id, task_id, follow_up_by, communication_method,
              contact_date::text AS contact_date, purchase_date::text AS purchase_date,
              response, remarks, next_date::text AS next_date, status, reason_ids,
              created_at::text AS created_at
         FROM follow_up_events
        ORDER BY created_at ASC, id ASC`,
    ),
    sql.query(`SELECT report_type, coverage_start::text AS coverage_start, covered_through::text AS covered_through FROM report_coverage`),
    sql.query(`SELECT company_name, financial_year, amount_type, date_format, theme FROM workspace_settings WHERE id = 1`),
    sql.query(`SELECT notification_id FROM read_notifications`),
    getSyncState(sql),
    sql.query(
      `SELECT
        (SELECT count(*)::int FROM invoices) AS invoice_count,
        (SELECT count(*)::int FROM invoice_items) AS item_count`,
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

  const imports: ImportRecord[] = isOwner
    ? (importRows as Array<{
        id: string; report_type: ReportType; source_label: string; imported_at: string;
        added_count: number; duplicate_count: number; rejected_count: number;
        total_count: number | null; unmatched_count: number | null; review_count: number | null;
        replacements_count: number | null; coverage_through: string | null;
        reported_from: string | null; reported_to: string | null; latest_transaction: string | null;
        duplicate_refs: string[] | null; workbook_summary: ImportRecord["workbook"] | null
      }>).map(row => ({
        id: row.id,
        reportType: row.report_type,
        fileName: row.source_label,
        importedAt: row.imported_at,
        added: Number(row.added_count),
        duplicates: Number(row.duplicate_count),
        rejected: Number(row.rejected_count),
        total: row.total_count ?? undefined,
        unmatched: row.unmatched_count ?? undefined,
        review: row.review_count ?? undefined,
        replacements: row.replacements_count ?? undefined,
        coverageThrough: row.coverage_through ?? undefined,
        reportedFrom: row.reported_from ?? undefined,
        reportedTo: row.reported_to ?? undefined,
        latestTransaction: row.latest_transaction ?? undefined,
        duplicateRefs: row.duplicate_refs ?? undefined,
        workbook: row.workbook_summary ?? undefined,
      }))
    : []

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
      nature: PurchasingNature; unit: string | null; active: boolean
    }>).map(row => ({
      id: row.id, name: row.name, normalizedName: row.normalized_name, categoryId: row.category_id,
      nature: row.nature, unit: row.unit, active: row.active,
    })),
    followUps: (followUpRows as Parameters<typeof mapFollowUp>[0][]).map(mapFollowUp),
    imports,
    deletedImports,
    readNotifications: (readRows as Array<{ notification_id: string }>).map(row => row.notification_id),
    settings,
    coverage,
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
  ] = await Promise.all([
    sql.query(`SELECT id, name, city, mobile_numbers FROM customers ORDER BY name`),
    sql.query(`SELECT id, name FROM product_categories ORDER BY name`),
    sql.query(`SELECT id, name, normalized_name, category_id, nature, unit, active FROM products ORDER BY name`),
    sql.query(
      `SELECT id, customer_id, task_id, follow_up_by, communication_method,
              contact_date::text AS contact_date, purchase_date::text AS purchase_date,
              response, remarks, next_date::text AS next_date, status, reason_ids,
              created_at::text AS created_at
         FROM follow_up_events
        ORDER BY created_at ASC, id ASC`,
    ),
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
  ])

  const customers: Customer[] = (customerRows as Array<{ id: string; name: string; city: string; mobile_numbers: string[] | null }>).map(row => ({
    id: row.id,
    name: row.name,
    city: row.city ?? "",
    mobileNumbers: Array.isArray(row.mobile_numbers) ? row.mobile_numbers : [],
  }))

  const categories: ProductCategory[] = (categoryRows as Array<{ id: string; name: string }>).map(row => ({
    id: row.id,
    name: row.name,
  }))

  const products: Product[] = (productRows as Array<{
    id: string; name: string; normalized_name: string; category_id: string;
    nature: PurchasingNature; unit: string | null; active: boolean
  }>).map(row => ({
    id: row.id,
    name: row.name,
    normalizedName: row.normalized_name,
    categoryId: row.category_id,
    nature: row.nature,
    unit: row.unit,
    active: row.active,
  }))

  const followUps: FollowUpEvent[] = (followUpRows as Array<{
    id: string; customer_id: string; task_id: string | null; follow_up_by: string | null;
    communication_method: CommunicationMethod | null; contact_date: string; purchase_date: string | null;
    response: FollowUpEvent["response"]; remarks: string; next_date: string | null;
    status: FollowUpEvent["status"]; reason_ids: string[] | null; created_at: string | null
  }>).map(row => ({
    id: row.id,
    customerId: row.customer_id,
    taskId: row.task_id ?? undefined,
    followUpBy: row.follow_up_by ?? undefined,
    communicationMethod: row.communication_method ?? undefined,
    contactDate: row.contact_date,
    purchaseDate: row.purchase_date ?? null,
    response: row.response,
    remarks: row.remarks ?? "",
    nextDate: row.next_date ?? "",
    status: row.status,
    reasonIds: Array.isArray(row.reason_ids) ? row.reason_ids : [],
    createdAt: row.created_at ?? undefined,
  }))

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

  const imports: ImportRecord[] = isOwner
    ? (importRows as Array<{
        id: string; report_type: ReportType; source_label: string; imported_at: string;
        added_count: number; duplicate_count: number; rejected_count: number;
        total_count: number | null; unmatched_count: number | null; review_count: number | null;
        replacements_count: number | null; coverage_through: string | null;
        reported_from: string | null; reported_to: string | null; latest_transaction: string | null;
        duplicate_refs: string[] | null; workbook_summary: ImportRecord["workbook"] | null
      }>).map(row => ({
        id: row.id,
        reportType: row.report_type,
        fileName: row.source_label,
        importedAt: row.imported_at,
        added: Number(row.added_count),
        duplicates: Number(row.duplicate_count),
        rejected: Number(row.rejected_count),
        total: row.total_count ?? undefined,
        unmatched: row.unmatched_count ?? undefined,
        review: row.review_count ?? undefined,
        replacements: row.replacements_count ?? undefined,
        coverageThrough: row.coverage_through ?? undefined,
        reportedFrom: row.reported_from ?? undefined,
        reportedTo: row.reported_to ?? undefined,
        latestTransaction: row.latest_transaction ?? undefined,
        duplicateRefs: row.duplicate_refs ?? undefined,
        workbook: row.workbook_summary ?? undefined,
      }))
    : []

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
) {
  const id = "follow-up-" + (submissionId ?? randomUUID())
  if (submissionId) {
    const existing = await sql.query(`SELECT id, customer_id FROM follow_up_events WHERE id = $1 OR submission_id = $2 LIMIT 1`, [id, submissionId])
    const found = existing[0] as { id: string; customer_id: string } | undefined
    if (found) {
      if (found.customer_id === customerId) {
        const [evRows, sync] = await Promise.all([
          sql.query(
            `SELECT id, customer_id, task_id, follow_up_by, communication_method,
                    contact_date::text AS contact_date, purchase_date::text AS purchase_date,
                    response, remarks, next_date::text AS next_date, status, reason_ids,
                    created_at::text AS created_at
               FROM follow_up_events WHERE customer_id = $1 ORDER BY created_at ASC, id ASC`,
            [customerId],
          ),
          getSyncState(sql),
        ])
        return { syncRevision: sync.revision, customerId, followUps: (evRows as Parameters<typeof mapFollowUp>[0][]).map(mapFollowUp) }
      }
      throw new Error("This follow-up submission ID is already in use.")
    }
  }
  const today = businessToday()
  const data = followUpSchema(today).parse(input)

  // Fast single-customer load (avoids loading all 114k+ rows on Vercel for every follow-up save).
  const isOwner = role === "owner"
  const [customerRows, categoryRows, productRows, eventRows, coverageRows, settingsRows, invoiceRows, itemRows] = await Promise.all([
    sql.query(`SELECT id, name, city, mobile_numbers FROM customers WHERE id = $1`, [customerId]),
    sql.query(`SELECT id, name FROM product_categories`),
    sql.query(`SELECT id, name, normalized_name, category_id, nature, unit, active FROM products`),
    sql.query(
      `SELECT id, customer_id, task_id, follow_up_by, communication_method,
              contact_date::text AS contact_date, purchase_date::text AS purchase_date,
              response, remarks, next_date::text AS next_date, status, reason_ids,
              created_at::text AS created_at
         FROM follow_up_events WHERE customer_id = $1 ORDER BY created_at ASC, id ASC`,
      [customerId],
    ),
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
  ])

  const custRow = customerRows[0] as { id: string; name: string; city: string; mobile_numbers: string[] | null } | undefined
  if (!custRow) throw new Error("Customer was not found.")
  const customer = mapCustomer(custRow)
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
      nature: PurchasingNature; unit: string | null; active: boolean
    }>).map(row => ({
      id: row.id, name: row.name, normalizedName: row.normalized_name, categoryId: row.category_id,
      nature: row.nature, unit: row.unit, active: row.active,
    })),
    followUps: (eventRows as Parameters<typeof mapFollowUp>[0][]).map(mapFollowUp),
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
  if (expectedReasonIds && expectedReasonIds.slice().sort().join(",") !== account.followUp.allReasons.map(reason => reason.id).sort().join(",")) {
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

  const taskId = account.followUp.tab === "completed"
    ? id
    : account.followUp.currentInteraction?.taskId ?? account.followUp.attemptId ?? id
  const createdAt = new Date().toISOString()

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
        communication_method, contact_date, purchase_date, response, remarks,
        next_date, status, reason_ids, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15)`,
      [
        id, customerId, taskId, submissionId ?? null, recordedByUserId, data.followUpBy,
        data.communicationMethod, data.contactDate, account.activity.last, data.response,
        data.remarks, data.nextDate || null, data.status, JSON.stringify(reasonIds), createdAt,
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
      `INSERT INTO sync_state (id, revision, updated_at) VALUES (1, 2, now())
       ON CONFLICT (id) DO UPDATE SET revision = sync_state.revision + 1, updated_at = now()`,
    ),
  ]

  await sql.transaction(statements)
  const sync = await getSyncState(sql)
  const newEvent: FollowUpEvent = {
    ...data, id, taskId, createdAt, customerId, purchaseDate: account.activity.last, reasonIds,
  }
  return {
    syncRevision: sync.revision,
    customerId,
    followUps: [...scopedState.followUps, newEvent],
    customer: updatedMobiles !== null ? { ...customer, mobileNumbers: updatedMobiles } : undefined,
  }
}

export async function saveProductDb(sql: Sql, productId: string, categoryId: string, nature: PurchasingNature) {
  if (!PURCHASING_NATURES.includes(nature)) throw new Error("Choose a valid purchasing nature.")
  const products = await sql.query(`SELECT id FROM products WHERE id = $1`, [productId])
  if (!products.length) throw new Error("Product was not found.")
  if (categoryId !== unclassifiedCategory.id) {
    const categories = await sql.query(`SELECT id FROM product_categories WHERE id = $1`, [categoryId])
    if (!categories.length) throw new Error("Choose a valid product category.")
  } else {
    await sql.query(`INSERT INTO product_categories (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [unclassifiedCategory.id, unclassifiedCategory.name])
  }
  await sql.query(
    `UPDATE products SET category_id = $2, nature = $3, updated_at = now() WHERE id = $1`,
    [productId, categoryId, nature],
  )
  await bumpSync(sql)
  const sync = await getSyncState(sql)
  return { syncRevision: sync.revision, productId, categoryId, nature }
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
