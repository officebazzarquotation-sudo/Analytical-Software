import type { NeonQueryFunction } from "@neondatabase/serverless"
import { businessToday, fyLabel } from "../src/domain/dates"

type Sql = NeonQueryFunction<false, false>

export interface AiChatMessage {
  role: "user" | "assistant"
  content: string
}

export interface AiSourceCitation {
  tool: string
  label: string
  rowCount?: number
}

export interface AiChatResult {
  reply: string
  sources: AiSourceCitation[]
  model: string
  elapsedMs: number
}

const MAX_TOOL_ROUNDS = 4
const MAX_SQL_ROWS = 60
const MAX_TOOL_JSON_CHARS = 18_000
const OVERALL_DEADLINE_MS = 45_000
const GEMINI_TIMEOUT_MS = 18_000
const DEFAULT_MODELS = [
  process.env.GEMINI_MODEL?.trim(),
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.5-flash",
].filter((m): m is string => Boolean(m))

const FORBIDDEN_SQL_PATTERN = /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|copy|call|do|execute|prepare|deallocate|vacuum|analyze|reindex|cluster|lock|listen|notify|unlisten|discard|set|reset|show|comment|rename|merge|replace|pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_terminate_backend|pg_cancel_backend|dblink|lo_import|lo_export|lo_unlink|txid_current)\b/i
const FORBIDDEN_TABLES_PATTERN = /\b(app_users|user_sessions|password_hash|token_hash|pg_catalog|information_schema|pg_shadow|pg_authid|pg_roles|pg_user|pg_stat_activity)\b/i

export function formatInr(paise: number | string | null | undefined): string {
  const numeric = Number(paise ?? 0)
  if (!Number.isFinite(numeric)) return "₹0.00"
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric / 100)
}

export function formatSqlRowsWithInr(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map(row => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) {
      if (/_paise$/i.test(k) && v !== null && v !== undefined) {
        const inrKey = k.replace(/_paise$/i, "_inr")
        out[inrKey] = formatInr(v as string | number)
      } else {
        out[k] = v
      }
    }
    return out
  })
}

export function validateReadOnlySql(rawQuery: string): { ok: true; sql: string } | { ok: false; error: string } {
  const trimmed = String(rawQuery ?? "").trim().replace(/;+\s*$/, "").trim()
  if (!trimmed) return { ok: false, error: "SQL query is empty." }
  if (trimmed.length > 4000) return { ok: false, error: "SQL query is too long." }
  if (trimmed.includes(";")) return { ok: false, error: "Only a single SQL statement is allowed." }
  if (/--|\/\*/.test(trimmed)) return { ok: false, error: "SQL comments are not allowed." }
  if (!/^(select|with)\b/i.test(trimmed)) return { ok: false, error: "Only SELECT or WITH read-only queries are allowed." }
  if (FORBIDDEN_SQL_PATTERN.test(trimmed)) return { ok: false, error: "Query contains a forbidden keyword or mutating operation." }
  if (FORBIDDEN_TABLES_PATTERN.test(trimmed)) return { ok: false, error: "Query references a restricted system or authentication table." }

  const limitMatch = trimmed.match(/\blimit\s+(\d+)\b/i)
  if (limitMatch) {
    const requested = Number(limitMatch[1])
    if (requested > 100) {
      return { ok: true, sql: trimmed.replace(/\blimit\s+\d+\b/i, "LIMIT 100") }
    }
    return { ok: true, sql: trimmed }
  }
  return { ok: true, sql: `${trimmed} LIMIT 100` }
}

function truncateToolPayload(value: unknown): string {
  const serialized = JSON.stringify(value)
  if (serialized.length <= MAX_TOOL_JSON_CHARS) return serialized
  return serialized.slice(0, MAX_TOOL_JSON_CHARS) + "... [truncated]"
}

function parseNumber(val: unknown): number {
  const n = Number(val ?? 0)
  return Number.isFinite(n) ? n : 0
}

function fyStartEnd(year: number) {
  return { from: `${year}-04-01`, to: `${year + 1}-03-31` }
}

function medianOf(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000
  return new Date(ms).toISOString().slice(0, 10)
}

function diffDaysIso(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000)
}

async function buildLiveContextSnapshot(sql: Sql): Promise<string> {
  const today = businessToday()
  const [countsRows, coverageRows, fyRows, recentImports, followUpStats] = await Promise.all([
    sql.query(`
      SELECT
        (SELECT count(*)::int FROM customers) AS customers,
        (SELECT count(*)::int FROM customers WHERE jsonb_array_length(mobile_numbers) > 0) AS customers_with_mobile,
        (SELECT count(*)::int FROM customers WHERE jsonb_array_length(mobile_numbers) = 0) AS customers_without_mobile,
        (SELECT count(*)::int FROM products) AS products,
        (SELECT count(*)::int FROM product_categories) AS categories,
        (SELECT count(*)::int FROM invoices) AS invoices,
        (SELECT count(*)::int FROM invoice_items) AS invoice_items,
        (SELECT min(bill_date)::text FROM invoices) AS min_bill_date,
        (SELECT max(bill_date)::text FROM invoices) AS max_bill_date,
        (SELECT count(*)::int FROM follow_up_events) AS follow_up_events,
        (SELECT count(*)::int FROM follow_up_tasks) AS follow_up_tasks
    `),
    sql.query(`
      SELECT report_type, coverage_start::text AS coverage_start, covered_through::text AS covered_through
      FROM report_coverage
      ORDER BY report_type
    `),
    sql.query(`
      SELECT
        CASE WHEN EXTRACT(MONTH FROM bill_date) >= 4 THEN EXTRACT(YEAR FROM bill_date)::int ELSE EXTRACT(YEAR FROM bill_date)::int - 1 END AS fy_year,
        count(*)::int AS invoice_count,
        count(DISTINCT customer_id)::int AS customer_count,
        sum(gross_amount_paise)::bigint AS gross_paise,
        sum(gst_amount_paise)::bigint AS gst_paise,
        sum(net_amount_paise)::bigint AS net_paise,
        min(bill_date)::text AS first_bill,
        max(bill_date)::text AS last_bill
      FROM invoices
      GROUP BY 1
      ORDER BY 1
    `),
    sql.query(`
      SELECT report_type, source_label, imported_at::text AS imported_at, added_count, duplicate_count, rejected_count, total_count
      FROM import_runs
      ORDER BY imported_at DESC
      LIMIT 5
    `),
    sql.query(`
      SELECT status, count(*)::int AS count
      FROM follow_up_tasks
      GROUP BY status
      ORDER BY status
    `),
  ])

  const counts = countsRows[0] ?? {}
  const fySummary = fyRows.map(r => ({
    fy: fyLabel(parseNumber(r.fy_year)),
    invoices: parseNumber(r.invoice_count),
    customers: parseNumber(r.customer_count),
    gross_inr: formatInr(r.gross_paise as string),
    gst_inr: formatInr(r.gst_paise as string),
    net_inr: formatInr(r.net_paise as string),
    date_range: `${r.first_bill} to ${r.last_bill}`,
  }))

  return JSON.stringify({
    business_today_kolkata: today,
    counts,
    report_coverage: coverageRows,
    financial_years: fySummary,
    recent_imports: recentImports,
    follow_up_task_counts: followUpStats,
  }, null, 2)
}

const TOOL_DECLARATIONS = [
  {
    name: "search_customers",
    description: "Search customers by name, city, or phone number, and return matching records with contact numbers, invoice count, lifetime gross/GST/net sales, and first/last purchase dates.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Partial customer name, city, or phone digits. Leave empty to list top customers by sales." },
        only_missing_mobile: { type: "BOOLEAN", description: "If true, only return customers with no mobile number recorded." },
        limit: { type: "INTEGER", description: "Max rows to return (1 to 30, default 15)." },
      },
    },
  },
  {
    name: "get_customer_360",
    description: "Retrieve a complete 360-degree profile for a customer: contact details, sales by financial year, recent invoices, top products purchased, recurring purchase cycle with fixed 7-day grace period, and follow-up history.",
    parameters: {
      type: "OBJECT",
      properties: {
        customer_query: { type: "STRING", description: "Customer name (or exact ID) to inspect." },
      },
      required: ["customer_query"],
    },
  },
  {
    name: "get_sales_summary",
    description: "Compute exact invoice-header sales totals (gross, GST, net in INR, invoice count, distinct customers) for an optional date range or financial year, grouped by none, month, financial_year, customer, or city.",
    parameters: {
      type: "OBJECT",
      properties: {
        financial_year: { type: "INTEGER", description: "Starting year of FY, e.g. 2024 for FY 2024-25, 2025 for FY 2025-26, 2026 for FY 2026-27." },
        from_date: { type: "STRING", description: "Optional inclusive start date YYYY-MM-DD." },
        to_date: { type: "STRING", description: "Optional inclusive end date YYYY-MM-DD." },
        group_by: { type: "STRING", enum: ["none", "month", "financial_year", "customer", "city"], description: "Aggregation dimension." },
        limit: { type: "INTEGER", description: "Max rows for grouped output (1 to 50, default 25)." },
      },
    },
  },
  {
    name: "search_products",
    description: "Search products or retrieve top-selling products from verified invoice item lines with total quantity, value in INR, distinct customers, purchase dates, category, and purchasing nature.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Optional partial product name filter." },
        financial_year: { type: "INTEGER", description: "Optional starting year of FY (e.g. 2026 for FY 2026-27)." },
        limit: { type: "INTEGER", description: "Max rows to return (1 to 30, default 15)." },
      },
    },
  },
  {
    name: "get_follow_up_summary",
    description: "Get live follow-up management statistics: task status counts, recent follow-up interactions, staff/marketer breakdown, communication methods, and scheduled callbacks.",
    parameters: {
      type: "OBJECT",
      properties: {
        limit: { type: "INTEGER", description: "Number of recent follow-up events to include (1 to 30, default 15)." },
      },
    },
  },
  {
    name: "run_readonly_sql",
    description: "Execute a safe read-only PostgreSQL SELECT/WITH query against Neon for custom analytics, comparisons, retention/churn, cross-selling, or complex filtering. Never query app_users or user_sessions.",
    parameters: {
      type: "OBJECT",
      properties: {
        sql_query: { type: "STRING", description: "A single read-only PostgreSQL SELECT or WITH query. Monetary columns end in _paise (divide by 100.0 for INR)." },
        reason: { type: "STRING", description: "Brief human-readable label for what this query calculates." },
      },
      required: ["sql_query", "reason"],
    },
  },
]

async function executeTool(
  sql: Sql,
  name: string,
  args: Record<string, unknown>,
  sources: AiSourceCitation[],
): Promise<unknown> {
  if (name === "search_customers") {
    const q = String(args.query ?? "").trim()
    const missingOnly = Boolean(args.only_missing_mobile)
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 15)), 1), 30)
    const pattern = `%${q}%`
    const rows = await sql.query(
      `
        SELECT
          c.id,
          c.name,
          c.city,
          c.mobile_numbers,
          count(i.bill_no)::int AS invoice_count,
          coalesce(sum(i.gross_amount_paise), 0)::bigint AS gross_paise,
          coalesce(sum(i.gst_amount_paise), 0)::bigint AS gst_paise,
          coalesce(sum(i.net_amount_paise), 0)::bigint AS net_paise,
          min(i.bill_date)::text AS first_bill,
          max(i.bill_date)::text AS last_bill
        FROM customers c
        LEFT JOIN invoices i ON i.customer_id = c.id
        WHERE ($1 = '' OR c.name ILIKE $2 OR c.city ILIKE $2 OR c.mobile_numbers::text ILIKE $2)
          AND (NOT $3 OR jsonb_array_length(c.mobile_numbers) = 0)
        GROUP BY c.id
        ORDER BY coalesce(sum(i.net_amount_paise), 0) DESC, c.name ASC
        LIMIT $4
      `,
      [q, pattern, missingOnly, limit],
    )
    sources.push({ tool: name, label: q ? `Customer search: "${q}"` : missingOnly ? "Customers missing mobile" : "Top customers", rowCount: rows.length })
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      city: r.city,
      mobile_numbers: r.mobile_numbers,
      invoices: parseNumber(r.invoice_count),
      gross_inr: formatInr(r.gross_paise as string),
      gst_inr: formatInr(r.gst_paise as string),
      net_inr: formatInr(r.net_paise as string),
      first_bill: r.first_bill,
      last_bill: r.last_bill,
    }))
  }

  if (name === "get_customer_360") {
    const q = String(args.customer_query ?? "").trim()
    if (!q) return { error: "customer_query is required." }
    const candidates = await sql.query(
      `SELECT id, name, city, mobile_numbers FROM customers WHERE id = $1 OR normalized_name = lower($1) OR name ILIKE $2 ORDER BY CASE WHEN id = $1 THEN 0 WHEN normalized_name = lower($1) THEN 1 ELSE 2 END, char_length(name) ASC LIMIT 5`,
      [q, `%${q}%`],
    )
    if (!candidates.length) {
      sources.push({ tool: name, label: `Customer 360: "${q}" (0 matches)`, rowCount: 0 })
      return { matches: [], message: "No matching customer found." }
    }
    const customer = candidates[0] as { id: string; name: string; city: string; mobile_numbers: string[] }
    const [fyRows, recentInvoices, topProducts, billDatesRows, followUps, coverageRows] = await Promise.all([
      sql.query(
        `SELECT
           CASE WHEN EXTRACT(MONTH FROM bill_date) >= 4 THEN EXTRACT(YEAR FROM bill_date)::int ELSE EXTRACT(YEAR FROM bill_date)::int - 1 END AS fy_year,
           count(*)::int AS invoices,
           sum(gross_amount_paise)::bigint AS gross_paise,
           sum(gst_amount_paise)::bigint AS gst_paise,
           sum(net_amount_paise)::bigint AS net_paise
         FROM invoices WHERE customer_id = $1 GROUP BY 1 ORDER BY 1`,
        [customer.id],
      ),
      sql.query(
        `SELECT bill_no, bill_date::text AS bill_date, po_no, gross_amount_paise::bigint AS gross_paise, gst_amount_paise::bigint AS gst_paise, net_amount_paise::bigint AS net_paise
         FROM invoices WHERE customer_id = $1 ORDER BY bill_date DESC, bill_no DESC LIMIT 10`,
        [customer.id],
      ),
      sql.query(
        `SELECT p.name AS product_name, pc.name AS category_name, p.nature, sum(ii.quantity)::float8 AS total_qty, sum(ii.amount_paise)::bigint AS amount_paise, count(DISTINCT i.bill_date)::int AS purchase_dates, max(i.bill_date)::text AS last_bought
         FROM invoice_items ii
         JOIN invoices i ON i.bill_no = ii.invoice_bill_no
         JOIN products p ON p.id = ii.product_id
         LEFT JOIN product_categories pc ON pc.id = p.category_id
         WHERE i.customer_id = $1
         GROUP BY p.id, p.name, pc.name, p.nature
         ORDER BY amount_paise DESC
         LIMIT 12`,
        [customer.id],
      ),
      sql.query(`SELECT DISTINCT bill_date::text AS d FROM invoices WHERE customer_id = $1 ORDER BY d ASC`, [customer.id]),
      sql.query(
        `SELECT contact_date::text AS contact_date, follow_up_by, communication_method, response, status, next_date::text AS next_date, remarks
         FROM follow_up_events WHERE customer_id = $1 ORDER BY contact_date DESC, created_at DESC LIMIT 10`,
        [customer.id],
      ),
      sql.query(`SELECT covered_through::text AS covered_through FROM report_coverage WHERE report_type = 'invoice'`),
    ])

    const dates = billDatesRows.map(r => String(r.d))
    const coveredThrough = coverageRows[0]?.covered_through ? String(coverageRows[0].covered_through) : null
    let cycleInfo: Record<string, unknown> = { distinct_purchase_dates: dates.length, note: "Need at least 3 distinct purchase dates for cycle estimation." }
    if (dates.length >= 3) {
      const intervals: number[] = []
      for (let i = 1; i < dates.length; i++) intervals.push(diffDaysIso(dates[i - 1], dates[i]))
      const rawMedian = medianOf(intervals.slice(-8))!
      const cycleDays = Math.floor(rawMedian + 0.5)
      const lastDate = dates[dates.length - 1]
      const expectedDate = addDaysIso(lastDate, cycleDays)
      const graceEndDate = addDaysIso(expectedDate, 7)
      const overdueAfterGrace = coveredThrough ? Math.max(0, diffDaysIso(graceEndDate, coveredThrough)) : null
      cycleInfo = {
        distinct_purchase_dates: dates.length,
        last_purchase_date: lastDate,
        estimated_cycle_days: cycleDays,
        expected_purchase_date: expectedDate,
        grace_period_days: 7,
        grace_period_end_date: graceEndDate,
        invoice_covered_through: coveredThrough,
        overdue_days_after_grace: overdueAfterGrace,
        status: !coveredThrough
          ? "Insufficient data (coverage unconfirmed)"
          : overdueAfterGrace === 0
            ? "Active"
            : overdueAfterGrace! > cycleDays
              ? "Lapsed"
              : "Inactive",
      }
    }

    sources.push({ tool: name, label: `Customer 360: ${customer.name}`, rowCount: recentInvoices.length + topProducts.length })
    return {
      customer,
      other_similar_matches: candidates.slice(1).map(c => c.name),
      purchase_cycle: cycleInfo,
      by_financial_year: fyRows.map(r => ({
        fy: fyLabel(parseNumber(r.fy_year)),
        invoices: parseNumber(r.invoices),
        gross_inr: formatInr(r.gross_paise as string),
        gst_inr: formatInr(r.gst_paise as string),
        net_inr: formatInr(r.net_paise as string),
      })),
      recent_invoices: recentInvoices.map(r => ({
        bill_no: r.bill_no,
        bill_date: r.bill_date,
        po_no: r.po_no,
        gross_inr: formatInr(r.gross_paise as string),
        gst_inr: formatInr(r.gst_paise as string),
        net_inr: formatInr(r.net_paise as string),
      })),
      top_products: topProducts.map(r => ({
        product: r.product_name,
        category: r.category_name,
        nature: r.nature,
        total_qty: r.total_qty,
        amount_inr: formatInr(r.amount_paise as string),
        purchase_dates: parseNumber(r.purchase_dates),
        last_bought: r.last_bought,
      })),
      follow_up_history: followUps,
    }
  }

  if (name === "get_sales_summary") {
    const fy = args.financial_year !== undefined && args.financial_year !== null ? Math.trunc(Number(args.financial_year)) : undefined
    const bounds = fy ? fyStartEnd(fy) : undefined
    const fromDate = String(args.from_date ?? bounds?.from ?? "").trim() || null
    const toDate = String(args.to_date ?? bounds?.to ?? "").trim() || null
    const groupBy = String(args.group_by ?? "month")
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 25)), 1), 50)

    const params = [fromDate, toDate]
    const whereClause = `WHERE ($1::date IS NULL OR i.bill_date >= $1::date) AND ($2::date IS NULL OR i.bill_date <= $2::date)`

    let queryText: string
    if (groupBy === "none") {
      queryText = `SELECT 'Total' AS label, count(*)::int AS invoices, count(DISTINCT i.customer_id)::int AS customers, coalesce(sum(i.gross_amount_paise),0)::bigint AS gross_paise, coalesce(sum(i.gst_amount_paise),0)::bigint AS gst_paise, coalesce(sum(i.net_amount_paise),0)::bigint AS net_paise FROM invoices i ${whereClause}`
    } else if (groupBy === "financial_year") {
      queryText = `SELECT (CASE WHEN EXTRACT(MONTH FROM i.bill_date)>=4 THEN EXTRACT(YEAR FROM i.bill_date)::int ELSE EXTRACT(YEAR FROM i.bill_date)::int-1 END)::text AS label, count(*)::int AS invoices, count(DISTINCT i.customer_id)::int AS customers, sum(i.gross_amount_paise)::bigint AS gross_paise, sum(i.gst_amount_paise)::bigint AS gst_paise, sum(i.net_amount_paise)::bigint AS net_paise FROM invoices i ${whereClause} GROUP BY 1 ORDER BY 1`
    } else if (groupBy === "customer") {
      queryText = `SELECT c.name AS label, count(*)::int AS invoices, 1::int AS customers, sum(i.gross_amount_paise)::bigint AS gross_paise, sum(i.gst_amount_paise)::bigint AS gst_paise, sum(i.net_amount_paise)::bigint AS net_paise FROM invoices i JOIN customers c ON c.id = i.customer_id ${whereClause} GROUP BY c.id, c.name ORDER BY gross_paise DESC LIMIT ${limit}`
    } else if (groupBy === "city") {
      queryText = `SELECT coalesce(nullif(trim(i.city_name), ''), '(blank)') AS label, count(*)::int AS invoices, count(DISTINCT i.customer_id)::int AS customers, sum(i.gross_amount_paise)::bigint AS gross_paise, sum(i.gst_amount_paise)::bigint AS gst_paise, sum(i.net_amount_paise)::bigint AS net_paise FROM invoices i ${whereClause} GROUP BY 1 ORDER BY gross_paise DESC LIMIT ${limit}`
    } else {
      queryText = `SELECT to_char(i.bill_date, 'YYYY-MM') AS label, count(*)::int AS invoices, count(DISTINCT i.customer_id)::int AS customers, sum(i.gross_amount_paise)::bigint AS gross_paise, sum(i.gst_amount_paise)::bigint AS gst_paise, sum(i.net_amount_paise)::bigint AS net_paise FROM invoices i ${whereClause} GROUP BY 1 ORDER BY 1 ASC LIMIT ${limit}`
    }

    const rows = await sql.query(queryText, params)
    sources.push({ tool: name, label: `Sales summary (${groupBy}${fy ? `, ${fyLabel(fy)}` : ""})`, rowCount: rows.length })
    return rows.map(r => ({
      label: groupBy === "financial_year" ? fyLabel(parseNumber(r.label)) : r.label,
      invoices: parseNumber(r.invoices),
      customers: parseNumber(r.customers),
      gross_inr: formatInr(r.gross_paise as string),
      gst_inr: formatInr(r.gst_paise as string),
      net_inr: formatInr(r.net_paise as string),
    }))
  }

  if (name === "search_products") {
    const q = String(args.query ?? "").trim()
    const fy = args.financial_year !== undefined && args.financial_year !== null ? Math.trunc(Number(args.financial_year)) : undefined
    const bounds = fy ? fyStartEnd(fy) : undefined
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 15)), 1), 30)
    const rows = await sql.query(
      `
        SELECT
          p.name AS product_name,
          pc.name AS category_name,
          p.nature,
          p.unit,
          coalesce(sum(ii.quantity), 0)::float8 AS total_qty,
          coalesce(sum(ii.amount_paise), 0)::bigint AS amount_paise,
          count(DISTINCT i.customer_id)::int AS customers,
          count(DISTINCT i.bill_date)::int AS purchase_dates,
          max(i.bill_date)::text AS last_sold
        FROM products p
        LEFT JOIN product_categories pc ON pc.id = p.category_id
        LEFT JOIN invoice_items ii ON ii.product_id = p.id
        LEFT JOIN invoices i ON i.bill_no = ii.invoice_bill_no
          AND ($3::date IS NULL OR i.bill_date >= $3::date)
          AND ($4::date IS NULL OR i.bill_date <= $4::date)
        WHERE ($1 = '' OR p.name ILIKE $2)
        GROUP BY p.id, p.name, pc.name, p.nature, p.unit
        ORDER BY coalesce(sum(ii.amount_paise), 0) DESC, p.name ASC
        LIMIT $5
      `,
      [q, `%${q}%`, bounds?.from ?? null, bounds?.to ?? null, limit],
    )
    sources.push({ tool: name, label: q ? `Product search: "${q}"` : "Top products", rowCount: rows.length })
    return rows.map(r => ({
      product: r.product_name,
      category: r.category_name,
      nature: r.nature,
      unit: r.unit,
      total_qty: r.total_qty,
      amount_inr: formatInr(r.amount_paise as string),
      customers: parseNumber(r.customers),
      purchase_dates: parseNumber(r.purchase_dates),
      last_sold: r.last_sold,
    }))
  }

  if (name === "get_follow_up_summary") {
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 15)), 1), 30)
    const [statusCounts, byStaff, byMethod, recentEvents, scheduled] = await Promise.all([
      sql.query(`SELECT status, count(*)::int AS count FROM follow_up_tasks GROUP BY status ORDER BY status`),
      sql.query(`SELECT coalesce(follow_up_by, 'Not recorded') AS staff, count(*)::int AS count FROM follow_up_events GROUP BY 1 ORDER BY 2 DESC`),
      sql.query(`SELECT coalesce(communication_method, 'Not recorded') AS method, count(*)::int AS count FROM follow_up_events GROUP BY 1 ORDER BY 2 DESC`),
      sql.query(
        `SELECT fe.contact_date::text AS contact_date, c.name AS customer, fe.follow_up_by, fe.communication_method, fe.response, fe.status, fe.next_date::text AS next_date, fe.remarks
         FROM follow_up_events fe JOIN customers c ON c.id = fe.customer_id
         ORDER BY fe.contact_date DESC, fe.created_at DESC LIMIT $1`,
        [limit],
      ),
      sql.query(
        `SELECT c.name AS customer, c.mobile_numbers, ft.next_date::text AS next_date, ft.status
         FROM follow_up_tasks ft JOIN customers c ON c.id = ft.customer_id
         WHERE ft.status = 'Scheduled' AND ft.next_date IS NOT NULL
         ORDER BY ft.next_date ASC LIMIT 20`,
      ),
    ])
    sources.push({ tool: name, label: "Follow-up summary", rowCount: recentEvents.length })
    return { status_counts: statusCounts, by_staff: byStaff, by_method: byMethod, recent_events: recentEvents, scheduled_callbacks: scheduled }
  }

  if (name === "run_readonly_sql") {
    const rawSql = String(args.sql_query ?? "")
    const reason = String(args.reason ?? "Custom analytics query").trim().slice(0, 80)
    const validated = validateReadOnlySql(rawSql)
    if (!validated.ok) {
      return { error: validated.error }
    }
    const rows = await sql.query(validated.sql)
    const formatted = formatSqlRowsWithInr(rows.slice(0, MAX_SQL_ROWS) as Array<Record<string, unknown>>)
    sources.push({ tool: name, label: `SQL: ${reason}`, rowCount: rows.length })
    return {
      returned_rows: formatted.length,
      total_fetched: rows.length,
      truncated: rows.length > MAX_SQL_ROWS,
      rows: formatted,
    }
  }

  return { error: `Unknown tool: ${name}` }
}

const DB_SCHEMA_PROMPT = `
You are the private, owner-only AI Database Assistant for **OB Analytical Software** (Office Bazzar).
You have live read-only RAG access to the company's Neon PostgreSQL database via tool calls.

### Core Business Rules (Always Follow Exactly)
1. **Financial Year (FY):** Runs 1 April to 31 March (e.g. FY 2026–27 is 2026-04-01 to 2027-03-31).
2. **Time Zone:** Asia/Kolkata. Never assume missing purchases using today's date when report coverage is incomplete.
3. **Monetary Units:** All DB monetary columns end in \`_paise\` (integer paise). Divide by 100.0 for INR and format with en-IN grouping (e.g. \`₹15,50,42,887.96\`).
   - \`gst_amount_paise = COALESCE(state_tax_paise,0) + COALESCE(central_tax_paise,0) + COALESCE(integrated_tax_paise,0)\`
   - \`gross_amount_paise = bill_amount_paise\` if GST is 0 else \`gst_assessable_paise\`
   - \`net_amount_paise = bill_amount_paise\`
   - Cess is excluded from GST sum.
4. **Purchase Cycle & Grace Period:** Require ≥3 distinct purchase dates. Cycle = rounded median of consecutive intervals (up to latest 8). Expected Purchase Date = Last Purchase + Cycle. Fixed **7-calendar-day grace period** (Grace Period End Date = Expected + 7 days). Overdue days after grace = \`max(0, confirmed_coverage - grace_end_date)\`.
5. **Follow-ups:** Marketers are Sowmiya, Divya, Shinaz, Rifya, or custom. Methods: Phone Call, WhatsApp, Email.
6. **Security:** You serve the Owner only. You cannot modify data or read auth tables (\`app_users\`, \`user_sessions\`).

### PostgreSQL Schema (Read-Only Reference)
- \`customers(id, name, normalized_name, city, mobile_numbers jsonb, created_at, updated_at)\`
- \`product_categories(id, name, active)\`
- \`products(id, name, normalized_name, category_id, nature, unit, active)\`
- \`invoices(bill_no, customer_id, import_batch_id, po_no, bill_date, po_date, cd, party_name, city_name, party_gstin_no, gst_assessable_paise, state_tax_paise, central_tax_paise, integrated_tax_paise, cess_paise, bill_amount_paise, gst_amount_paise, gross_amount_paise, net_amount_paise)\`
- \`invoice_items(id, invoice_bill_no, product_id, import_batch_id, quantity, rate_paise, amount_paise, source_bill_no_a, source_bill_no_c, source_ri, source_row, source_bill_date)\`
- \`purchase_history\` (view joining \`invoice_items\`, \`invoices\`, \`customers\`, \`products\`, \`product_categories\`)
- \`follow_up_events(id, customer_id, task_id, follow_up_by, communication_method, contact_date, purchase_date, response, remarks, next_date, status, reason_ids, created_at)\`
- \`follow_up_tasks(id, customer_id, status, purchase_date, reason_ids, latest_event_id, next_date, updated_at)\`
- \`report_coverage(report_type ['invoice'|'items'], coverage_start, covered_through)\`
- \`import_runs(id, report_type, source_label, imported_at, added_count, duplicate_count, rejected_count, total_count, unmatched_count, review_count)\`
- \`marketers(id, name, is_default, active)\`
- \`workspace_settings(company_name, financial_year, amount_type, date_format, theme)\`

### Monetary Precision (CRITICAL)
- **ALWAYS prefer** \`get_sales_summary\`, \`search_customers\`, \`get_customer_360\`, \`search_products\`, and \`get_follow_up_summary\` FIRST because they return exact server-formatted INR strings (e.g. \`₹15,50,42,887.96\`).
- Also check the **Current Live Database Snapshot** above — if exact FY totals are already there, copy them VERBATIM.
- When you do use \`run_readonly_sql\`, ALWAYS alias monetary sums ending in \`_paise\` (e.g. \`sum(gross_amount_paise) AS gross_paise\`). The server automatically converts every \`*_paise\` column to an exact \`*_inr\` string (\`₹XX,XX,XXX.XX\`). **NEVER divide paise by 10 or 100 in SQL or mentally — copy the \`*_inr\` string verbatim.**

### Answering Style
- Always ground numbers in live database results via your tools — never guess, round roughly, or shift decimal places.
- Be concise, executive-friendly, and clear. Use compact Markdown tables for rankings/comparisons and bold key totals.
- Explicitly mention date ranges / coverage limits when relevant (for example, note that verified \`invoice_items\` currently cover FY 2026–27 if querying older item details).
`.trim()

type GeminiPart = {
  text?: string
  thought?: boolean
  thoughtSignature?: string
  functionCall?: { name: string; args?: Record<string, unknown> }
  functionResponse?: { name: string; response: { result: unknown } }
}

type GeminiContent = {
  role: "user" | "model" | "function"
  parts: GeminiPart[]
}

function withModelGenerationConfig(model: string, base: Record<string, unknown>, disableThinkingConfig = false) {
  const existing = (base.generationConfig as Record<string, unknown> | undefined) ?? {}
  // gemini-3.5-flash-lite defaults to minimal thinking; gemini-3.8-flash uses LOW for speed
  if (disableThinkingConfig || !/^gemini-3/i.test(model) || /flash-lite/i.test(model)) {
    const clean = { ...existing }
    delete clean.thinkingConfig
    return { ...base, generationConfig: clean }
  }
  return {
    ...base,
    generationConfig: {
      ...existing,
      thinkingConfig: { thinkingLevel: "LOW" },
    },
  }
}

function isRetryableGeminiError(err: unknown): boolean {
  const name = (err as { name?: string })?.name
  if (name === "TimeoutError" || name === "AbortError") return true
  const status = (err as { status?: number })?.status
  return status === 404 || status === 400 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504
}

async function callGemini(apiKey: string, model: string, body: Record<string, unknown>, timeoutMs = GEMINI_TIMEOUT_MS) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const t0 = Date.now()
  let res: Response
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (fetchErr) {
    console.log("[ai-rag] gemini-error", { model, name: (fetchErr as { name?: string })?.name, ms: Date.now() - t0 })
    const err = new Error(`AI service timed out on ${model}.`)
    err.name = (fetchErr as { name?: string })?.name || "FetchError"
    throw err
  }
  const elapsed = Date.now() - t0
  console.log("[ai-rag] gemini", { model, status: res.status, ms: elapsed })
  if (!res.ok) {
    const errText = await res.text().catch(() => "")
    const status = res.status
    const safeMsg = errText.replace(/AIza[0-9A-Za-z\-_]{20,}/g, "[REDACTED]").slice(0, 300)
    const err = new Error(`Gemini request failed (${status}): ${safeMsg}`)
    ;(err as Error & { status?: number }).status = status
    throw err
  }
  return res.json() as Promise<{
    candidates?: Array<{ content?: GeminiContent; finishReason?: string }>
  }>
}

async function callGeminiWithFallback(apiKey: string, initialModel: string, body: Record<string, unknown>) {
  const candidates = [...new Set([initialModel, ...DEFAULT_MODELS])]
  let lastError: unknown
  for (const model of candidates) {
    try {
      const json = await callGemini(apiKey, model, withModelGenerationConfig(model, body))
      return { model, json, useThinkingConfig: /^gemini-3/i.test(model) && !/flash-lite/i.test(model) }
    } catch (err) {
      lastError = err
      const status = (err as { status?: number }).status
      // Retry same model once without thinkingConfig if it rejected the field with 400
      if (status === 400 && /^gemini-3/i.test(model) && !/flash-lite/i.test(model)) {
        try {
          const json = await callGemini(apiKey, model, withModelGenerationConfig(model, body, true))
          return { model, json, useThinkingConfig: false }
        } catch (retryErr) {
          lastError = retryErr
          if (!isRetryableGeminiError(retryErr)) throw retryErr
          continue
        }
      }
      if (!isRetryableGeminiError(err)) throw err
    }
  }
  // Auto-discover available flash model if static names failed
  const listRes = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
    headers: { "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(8_000),
  })
  if (listRes.ok) {
    const data = await listRes.json() as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> }
    const discovered = (data.models ?? [])
      .filter(m => m.name && m.supportedGenerationMethods?.includes("generateContent") && /flash/i.test(m.name) && !/preview|image|audio|tts/i.test(m.name))
      .map(m => m.name!.replace(/^models\//, ""))
      .filter(m => !candidates.includes(m))
      .sort()
      .reverse()
    if (discovered.length) {
      const model = discovered[0]
      const json = await callGemini(apiKey, model, withModelGenerationConfig(model, body, true))
      return { model, json, useThinkingConfig: false }
    }
  }
  throw lastError ?? new Error("No available Gemini model found.")
}

export async function runOwnerAiChat(
  sql: Sql,
  apiKey: string,
  messages: AiChatMessage[],
): Promise<AiChatResult> {
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured on the server.")
  }
  const started = Date.now()
  const liveSnapshot = await buildLiveContextSnapshot(sql)
  console.log("[ai-rag] snapshot", { ms: Date.now() - started })
  const sources: AiSourceCitation[] = [{ tool: "snapshot", label: "Live DB Snapshot" }]

  const systemInstruction = {
    parts: [{
      text: `${DB_SCHEMA_PROMPT}\n\n### Current Live Database Snapshot\n\`\`\`json\n${liveSnapshot}\n\`\`\``,
    }],
  }

  const contents: GeminiContent[] = messages.map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }))

  let activeModel = DEFAULT_MODELS[0]
  let useThinkingConfig = /^gemini-3/i.test(activeModel)
  let finalReply = ""

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (Date.now() - started > OVERALL_DEADLINE_MS) break
    const payload = {
      systemInstruction,
      contents,
      tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1536,
      },
    }

    let responseJson: { candidates?: Array<{ content?: GeminiContent }> }
    if (round === 0) {
      const first = await callGeminiWithFallback(apiKey, activeModel, payload)
      activeModel = first.model
      useThinkingConfig = first.useThinkingConfig
      responseJson = first.json
    } else {
      const remaining = Math.max(8_000, OVERALL_DEADLINE_MS - (Date.now() - started))
      responseJson = await callGemini(
        apiKey,
        activeModel,
        withModelGenerationConfig(activeModel, payload, !useThinkingConfig),
        Math.min(GEMINI_TIMEOUT_MS, remaining),
      )
    }

    const candidateContent = responseJson.candidates?.[0]?.content
    if (!candidateContent?.parts?.length) {
      break
    }

    const functionCalls = candidateContent.parts.filter(p => p.functionCall)
    if (!functionCalls.length) {
      finalReply = candidateContent.parts
        .filter(p => !p.thought && typeof p.text === "string")
        .map(p => p.text)
        .join("")
        .trim()
      break
    }

    // Preserve exact model content (including any thoughtSignature required by Gemini 2.5/3)
    contents.push(candidateContent)

    const responseParts: GeminiPart[] = []
    for (const part of functionCalls) {
      const fc = part.functionCall!
      let result: unknown
      const tTool = Date.now()
      try {
        result = await executeTool(sql, fc.name, fc.args ?? {}, sources)
      } catch (toolError) {
        result = { error: toolError instanceof Error ? toolError.message : "Tool execution failed." }
      }
      console.log("[ai-rag] tool", { tool: fc.name, ms: Date.now() - tTool })
      let safePayload: unknown = result
      if (JSON.stringify(result).length > MAX_TOOL_JSON_CHARS) {
        safePayload = { note: "Result truncated for size.", preview: truncateToolPayload(result) }
      }
      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: { result: safePayload },
        },
      })
    }

    contents.push({ role: "user", parts: responseParts })
  }

  // If we hit MAX_TOOL_ROUNDS without final text, do one final synthesis call without tools
  if (!finalReply) {
    const synthesis = await callGemini(
      apiKey,
      activeModel,
      withModelGenerationConfig(activeModel, {
        systemInstruction,
        contents,
        generationConfig: { temperature: 0.2, maxOutputTokens: 1536 },
      }, !useThinkingConfig),
      15_000,
    )
    finalReply = synthesis.candidates?.[0]?.content?.parts
      ?.filter(p => !p.thought && typeof p.text === "string")
      .map(p => p.text)
      .join("")
      .trim() || "I queried the database but could not generate a complete answer. Please try rephrasing your question."
  }

  // Deduplicate source labels cleanly while preserving order
  const dedupedSources: AiSourceCitation[] = []
  const seenKeys = new Set<string>()
  for (const s of sources) {
    const key = `${s.tool}:${s.label}`
    if (!seenKeys.has(key)) {
      seenKeys.add(key)
      dedupedSources.push(s)
    }
  }

  return {
    reply: finalReply,
    sources: dedupedSources,
    model: activeModel,
    elapsedMs: Date.now() - started,
  }
}
