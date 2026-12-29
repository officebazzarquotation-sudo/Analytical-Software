import type { NeonQueryFunction } from "@neondatabase/serverless"
import { businessToday } from "../src/domain/dates"
import type { AiChatMessage, AiChatResult, AiSourceCitation } from "./ai-rag"

type Sql = NeonQueryFunction<false, false>

const MAX_TOOL_ROUNDS = 4
const MAX_TOOL_JSON_CHARS = 18_000
const OVERALL_DEADLINE_MS = 32_000
const GEMINI_TIMEOUT_MS = 10_000
const DEFAULT_MODELS = [
  process.env.GEMINI_STAFF_MODEL?.trim(),
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
].filter((m): m is string => Boolean(m))

// Strict non-financial guardrail: Staff AI must never answer sales, revenue, GST, rates, or admin questions.
const FINANCIAL_OR_ADMIN_PATTERN = /\b(sales|revenue|turnover|profit|margin|gst|tax|cgst|sgst|igst|cess|bill\s+amount|invoice\s+amount|gross|net\s+sales|rate|price|pricing|cost|paise|rupee|inr|amount\s+sold|total\s+billing|financial\s+year|fy\s*20\d{2}|export|csv|settings|password|app_users|user_sessions|import\s+data|delete\s+import|sql\s+query)\b|₹/i
const FOLLOW_UP_ALLOW_OVERRIDE = /\b(follow[- ]?up|callback|quotation\s+(?:follow|status|pending|sent|required|reminder)|wrong\s+number|call\s+script|whatsapp\s+message|email\s+draft)\b/i

export function isRestrictedStaffQuestion(text: string): boolean {
  const q = text.trim()
  if (!q) return false
  if (!FINANCIAL_OR_ADMIN_PATTERN.test(q)) return false
  // Allow purely operational quotation follow-up / drafting questions only if they don't ask for numbers/totals/rates/taxes
  const asksForMoney = /\b(sales|revenue|turnover|profit|margin|gst|tax|cgst|sgst|igst|cess|bill\s+amount|invoice\s+amount|gross|net\s+sales|rate|price|pricing|cost|paise|rupee|inr|total\s+billing|how\s+much)\b|₹/i.test(q)
  if (asksForMoney) return true
  if (/\b(password|app_users|user_sessions|export|settings|import\s+data|delete\s+import|sql\s+query)\b/i.test(q)) return true
  return !FOLLOW_UP_ALLOW_OVERRIDE.test(q)
}

export const STAFF_REFUSAL_MESSAGE =
  "I am the **Staff Follow-up Assistant** and can only help with **follow-ups, callbacks, customer contacts, purchase timing (7-day grace period), purchased product names, and conversation history**.\n\nI do **not** have access to sales, revenue, GST, rates, invoice amounts, exports, or system settings. Please ask the **Owner** for financial or admin information."

export function detectStaffFallbackIntent(text: string):
  | { kind: "due_today" }
  | { kind: "overdue_callbacks" }
  | { kind: "scheduled" }
  | { kind: "quotation_order" }
  | { kind: "complaint" }
  | { kind: "overdue_purchases" }
  | { kind: "missing_mobiles" }
  | { kind: "overview" }
  | null {
  const q = text.trim().toLowerCase()
  if (/\b(due\s+today|today'?s?\s+(?:callback|follow|task|call)|call\s+today)\b/.test(q)) return { kind: "due_today" }
  if (/\boverdue\s+(?:callback|follow|task|call)s?\b/.test(q)) return { kind: "overdue_callbacks" }
  if (/\b(scheduled|upcoming)\b.*\b(callback|follow|call)s?\b|\bcallbacks?\s+scheduled\b/.test(q)) return { kind: "scheduled" }
  if (/\b(quotation|order\s+expected|pending\s+order|open\s+quote)\b/.test(q)) return { kind: "quotation_order" }
  if (/\b(complaint|issue|escalat)\b/.test(q)) return { kind: "complaint" }
  if (/\b(missing|without|no)\b.*\b(mobiles?|phones?|contacts?|numbers?)\b/.test(q)) return { kind: "missing_mobiles" }
  if (/\b(overdue|lapsed|inactive|grace\s*period)\b/.test(q) && !/\bcallback\b/.test(q)) return { kind: "overdue_purchases" }
  if (/\bwho\s+(?:to\s+)?(?:call|follow\s*up|contact)\b/.test(q)) return { kind: "overdue_purchases" }
  if (/\b(follow[- ]?up|summary|overview|status|queue|task|pending)\b/.test(q)) return { kind: "overview" }
  return null
}

function parseNumber(val: unknown): number {
  const n = Number(val ?? 0)
  return Number.isFinite(n) ? n : 0
}

function medianOf(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function addDaysIso(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

function diffDaysIso(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000)
}

interface OverdueCustomerRow {
  id: string
  name: string
  city: string
  mobile_numbers: string[]
  last_purchase_date: string
  cycle_days: number
  expected_purchase_date: string
  grace_period_days: 7
  grace_period_end_date: string
  overdue_days_after_grace: number
  status: "Inactive" | "Lapsed"
  follow_up_status: string
  next_callback_date: string | null
}

// Computes recurring overdue customers using ONLY distinct bill_date values (ZERO monetary columns).
async function computeOverdueCustomers(sql: Sql, limit = 20, minOverdueDays = 1): Promise<{
  coveredThrough: string | null
  totalOverdueCount: number
  rows: OverdueCustomerRow[]
}> {
  const [covRows, dateRows, taskRows] = await Promise.all([
    sql.query(`SELECT covered_through::text AS covered_through FROM report_coverage WHERE report_type = 'invoice'`),
    sql.query(`
      SELECT
        c.id, c.name, c.city, c.mobile_numbers,
        array_agg(DISTINCT i.bill_date::text ORDER BY i.bill_date::text) AS bill_dates
      FROM customers c
      JOIN invoices i ON i.customer_id = c.id
      GROUP BY c.id, c.name, c.city, c.mobile_numbers
      HAVING count(DISTINCT i.bill_date) >= 3
    `),
    sql.query(`
      SELECT customer_id, status, next_date::text AS next_date
      FROM follow_up_tasks
      ORDER BY updated_at DESC
    `),
  ])

  const coveredThrough = covRows[0]?.covered_through ? String(covRows[0].covered_through) : null
  if (!coveredThrough) {
    return { coveredThrough: null, totalOverdueCount: 0, rows: [] }
  }

  const latestTaskByCustomer = new Map<string, { status: string; next_date: string | null }>()
  for (const t of taskRows) {
    const cid = String(t.customer_id)
    if (!latestTaskByCustomer.has(cid)) {
      latestTaskByCustomer.set(cid, { status: String(t.status), next_date: t.next_date ? String(t.next_date) : null })
    }
  }

  const overdue: OverdueCustomerRow[] = []
  for (const r of dateRows) {
    const dates = (r.bill_dates as string[] | null) ?? []
    if (dates.length < 3) continue
    const lastDate = dates[dates.length - 1]
    if (lastDate > coveredThrough) continue
    const intervals: number[] = []
    for (let i = 1; i < dates.length; i++) intervals.push(diffDaysIso(dates[i - 1], dates[i]))
    const med = medianOf(intervals.slice(-8))
    if (med === null || med <= 0) continue
    const cycleDays = Math.floor(med + 0.5)
    const expectedDate = addDaysIso(lastDate, cycleDays)
    const graceEndDate = addDaysIso(expectedDate, 7)
    const overdueDays = Math.max(0, diffDaysIso(graceEndDate, coveredThrough))
    if (overdueDays < minOverdueDays) continue
    const task = latestTaskByCustomer.get(String(r.id))
    overdue.push({
      id: String(r.id),
      name: String(r.name),
      city: String(r.city ?? ""),
      mobile_numbers: Array.isArray(r.mobile_numbers) ? r.mobile_numbers.map(String) : [],
      last_purchase_date: lastDate,
      cycle_days: cycleDays,
      expected_purchase_date: expectedDate,
      grace_period_days: 7,
      grace_period_end_date: graceEndDate,
      overdue_days_after_grace: overdueDays,
      status: overdueDays > cycleDays ? "Lapsed" : "Inactive",
      follow_up_status: task?.status ?? "Not contacted",
      next_callback_date: task?.next_date ?? null,
    })
  }

  overdue.sort((a, b) => b.overdue_days_after_grace - a.overdue_days_after_grace || a.name.localeCompare(b.name))
  return {
    coveredThrough,
    totalOverdueCount: overdue.length,
    rows: overdue.slice(0, limit),
  }
}

// Non-financial snapshot injected on every Staff AI question. ZERO monetary fields or sales totals.
async function buildStaffContextSnapshot(sql: Sql): Promise<string> {
  const today = businessToday()
  const [countsRows, coverageRows, taskCounts, marketersRows] = await Promise.all([
    sql.query(`
      SELECT
        (SELECT count(*)::int FROM customers) AS total_customers,
        (SELECT count(*)::int FROM customers WHERE jsonb_array_length(mobile_numbers) > 0) AS customers_with_mobile,
        (SELECT count(*)::int FROM customers WHERE jsonb_array_length(mobile_numbers) = 0) AS customers_without_mobile,
        (SELECT count(*)::int FROM follow_up_tasks WHERE status = 'Scheduled' AND next_date = $1::date) AS callbacks_due_today,
        (SELECT count(*)::int FROM follow_up_tasks WHERE status = 'Scheduled' AND next_date < $1::date) AS overdue_callbacks,
        (SELECT count(*)::int FROM follow_up_tasks WHERE status = 'Scheduled' AND next_date > $1::date) AS upcoming_scheduled,
        (SELECT count(*)::int FROM follow_up_events WHERE status = 'Completed' AND contact_date = $1::date) AS completed_today,
        (SELECT count(*)::int FROM follow_up_events) AS total_follow_up_events
    `, [today]),
    sql.query(`SELECT report_type, coverage_start::text AS coverage_start, covered_through::text AS covered_through FROM report_coverage ORDER BY report_type`),
    sql.query(`SELECT status, count(*)::int AS count FROM follow_up_tasks GROUP BY status ORDER BY status`),
    sql.query(`SELECT name FROM marketers WHERE active = true ORDER BY is_default DESC, name ASC`),
  ])

  return JSON.stringify({
    business_today_kolkata: today,
    counts: countsRows[0] ?? {},
    report_coverage: coverageRows,
    follow_up_task_counts: taskCounts,
    active_marketers: marketersRows.map(m => m.name),
    communication_methods: ["Phone Call", "WhatsApp", "Email"],
    grace_period_rule: "Fixed 7 calendar days after Expected Purchase Date (Asia/Kolkata)",
  }, null, 2)
}

const STAFF_TOOL_DECLARATIONS = [
  {
    name: "get_follow_up_overview",
    description: "Get non-financial follow-up dashboard stats: task counts by status, callbacks due today, overdue callbacks, upcoming scheduled, completed today, breakdown by staff member, communication method, and response.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "list_follow_up_queue",
    description: "List follow-up tasks filtered by queue (due_today, overdue_callbacks, scheduled, in_progress, quotation_order, completed, or all) and optionally by staff member name or response.",
    parameters: {
      type: "OBJECT",
      properties: {
        filter: { type: "STRING", enum: ["all", "due_today", "overdue_callbacks", "scheduled", "in_progress", "quotation_order", "complaint", "completed"] },
        staff_name: { type: "STRING", description: "Optional marketer/staff name filter (e.g. Sowmiya, Divya, Shinaz, Rifya)." },
        response: { type: "STRING", description: "Optional customer response filter (e.g. Quotation required, No response, Wrong number)." },
        limit: { type: "INTEGER", description: "Max rows to return (1 to 30, default 20)." },
      },
    },
  },
  {
    name: "get_overdue_purchase_customers",
    description: "Find recurring customers who are overdue for their next purchase AFTER the fixed 7-calendar-day grace period, based strictly on confirmed invoice report coverage. Returns contact numbers, cycle days, expected purchase date, grace end date, overdue days, and follow-up status (NO sales amounts).",
    parameters: {
      type: "OBJECT",
      properties: {
        min_overdue_days: { type: "INTEGER", description: "Minimum overdue days after grace period (default 1)." },
        limit: { type: "INTEGER", description: "Max customers to return (1 to 30, default 20)." },
      },
    },
  },
  {
    name: "get_customer_followup_profile",
    description: "Look up a specific customer's NON-FINANCIAL follow-up profile: mobile numbers, city, purchase cycle with 7-day grace period, product names/categories/quantities purchased (NO prices/rates/amounts), and complete follow-up conversation history.",
    parameters: {
      type: "OBJECT",
      properties: {
        customer_query: { type: "STRING", description: "Customer name or ID to inspect." },
      },
      required: ["customer_query"],
    },
  },
  {
    name: "search_customers_for_followup",
    description: "Search customers by name, city, or phone digits for follow-up contact lookup. Returns ONLY name, city, mobile numbers, last purchase date, and latest follow-up status (NO financial data).",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING", description: "Partial customer name, city, or phone digits." },
        only_missing_mobile: { type: "BOOLEAN", description: "If true, only return customers without mobile numbers." },
        limit: { type: "INTEGER", description: "Max rows (1 to 30, default 20)." },
      },
    },
  },
  {
    name: "get_staff_activity_history",
    description: "Retrieve recent follow-up conversation logs optionally filtered by staff member, communication method, or contact date range.",
    parameters: {
      type: "OBJECT",
      properties: {
        staff_name: { type: "STRING", description: "Optional staff name (e.g. Sowmiya, Divya, Shinaz, Rifya)." },
        communication_method: { type: "STRING", enum: ["Phone Call", "WhatsApp", "Email"] },
        from_date: { type: "STRING", description: "Optional start date YYYY-MM-DD." },
        to_date: { type: "STRING", description: "Optional end date YYYY-MM-DD." },
        limit: { type: "INTEGER", description: "Max rows (1 to 30, default 20)." },
      },
    },
  },
]

async function executeStaffTool(
  sql: Sql,
  name: string,
  args: Record<string, unknown>,
  sources: AiSourceCitation[],
): Promise<unknown> {
  const today = businessToday()

  if (name === "get_follow_up_overview") {
    const [statusCounts, byStaff, byMethod, byResponse, callbacks] = await Promise.all([
      sql.query(`SELECT status, count(*)::int AS count FROM follow_up_tasks GROUP BY status ORDER BY status`),
      sql.query(`SELECT coalesce(follow_up_by, 'Not recorded') AS staff, count(*)::int AS interactions FROM follow_up_events GROUP BY 1 ORDER BY 2 DESC`),
      sql.query(`SELECT coalesce(communication_method, 'Not recorded') AS method, count(*)::int AS interactions FROM follow_up_events GROUP BY 1 ORDER BY 2 DESC`),
      sql.query(`SELECT response, count(*)::int AS interactions FROM follow_up_events GROUP BY 1 ORDER BY 2 DESC`),
      sql.query(`
        SELECT
          count(*) FILTER (WHERE status = 'Scheduled' AND next_date = $1::date)::int AS due_today,
          count(*) FILTER (WHERE status = 'Scheduled' AND next_date < $1::date)::int AS overdue_callbacks,
          count(*) FILTER (WHERE status = 'Scheduled' AND next_date > $1::date)::int AS upcoming_scheduled
        FROM follow_up_tasks
      `, [today]),
    ])
    sources.push({ tool: name, label: "Follow-up overview" })
    return { business_today_kolkata: today, status_counts: statusCounts, callbacks: callbacks[0], by_staff: byStaff, by_method: byMethod, by_response: byResponse }
  }

  if (name === "list_follow_up_queue") {
    const filter = String(args.filter ?? "all")
    const staff = String(args.staff_name ?? "").trim()
    const responseFilter = String(args.response ?? "").trim()
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 20)), 1), 30)

    const conditions: string[] = []
    const params: unknown[] = []
    const pushParam = (val: unknown) => { params.push(val); return `$${params.length}` }

    if (filter === "due_today") {
      conditions.push(`ft.status = 'Scheduled' AND ft.next_date = ${pushParam(today)}::date`)
    } else if (filter === "overdue_callbacks") {
      conditions.push(`ft.status = 'Scheduled' AND ft.next_date < ${pushParam(today)}::date`)
    } else if (filter === "scheduled") {
      conditions.push(`ft.status = 'Scheduled' AND ft.next_date > ${pushParam(today)}::date`)
    } else if (filter === "in_progress") {
      conditions.push(`ft.status = 'Contacted' AND coalesce(fe.response, '') NOT IN ('Quotation required', 'Quotation sent', 'Order expected', 'Complaint')`)
    } else if (filter === "quotation_order") {
      conditions.push(`ft.status != 'Completed' AND fe.response IN ('Quotation required', 'Quotation sent', 'Order expected')`)
    } else if (filter === "complaint") {
      conditions.push(`ft.status != 'Completed' AND fe.response = 'Complaint'`)
    } else if (filter === "completed") {
      conditions.push(`ft.status = 'Completed'`)
    }

    if (staff) conditions.push(`fe.follow_up_by ILIKE ${pushParam(`%${staff}%`)}`)
    if (responseFilter) conditions.push(`fe.response ILIKE ${pushParam(`%${responseFilter}%`)}`)

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""
    const rows = await sql.query(
      `
        SELECT
          c.name AS customer,
          c.city,
          c.mobile_numbers,
          ft.status,
          ft.next_date::text AS next_callback_date,
          ft.purchase_date::text AS purchase_date,
          fe.contact_date::text AS last_contact_date,
          fe.follow_up_by,
          fe.communication_method,
          fe.response,
          fe.remarks
        FROM follow_up_tasks ft
        JOIN customers c ON c.id = ft.customer_id
        LEFT JOIN follow_up_events fe ON fe.id = ft.latest_event_id
        ${whereClause}
        ORDER BY ft.next_date ASC NULLS LAST, ft.updated_at DESC
        LIMIT ${limit}
      `,
      params,
    )
    sources.push({ tool: name, label: `Follow-up queue: ${filter}`, rowCount: rows.length })
    return rows
  }

  if (name === "get_overdue_purchase_customers") {
    const minDays = Math.max(1, Math.trunc(Number(args.min_overdue_days ?? 1)))
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 20)), 1), 30)
    const result = await computeOverdueCustomers(sql, limit, minDays)
    sources.push({ tool: name, label: "Overdue purchase cycle (7-day grace)", rowCount: result.rows.length })
    return result
  }

  if (name === "get_customer_followup_profile") {
    const q = String(args.customer_query ?? "").trim()
    if (!q) return { error: "customer_query is required." }
    const candidates = await sql.query(
      `SELECT id, name, city, mobile_numbers FROM customers
       WHERE id = $1 OR normalized_name = lower($1) OR name ILIKE $2
       ORDER BY CASE WHEN id = $1 THEN 0 WHEN normalized_name = lower($1) THEN 1 ELSE 2 END, char_length(name) ASC
       LIMIT 5`,
      [q, `%${q}%`],
    )
    if (!candidates.length) {
      sources.push({ tool: name, label: `Customer follow-up: "${q}" (0 matches)`, rowCount: 0 })
      return { matches: [], message: "No matching customer found." }
    }
    const customer = candidates[0] as { id: string; name: string; city: string; mobile_numbers: string[] }
    const [dateRows, productsRows, eventsRows, covRows] = await Promise.all([
      sql.query(`SELECT DISTINCT bill_date::text AS d FROM invoices WHERE customer_id = $1 ORDER BY d ASC`, [customer.id]),
      // Strictly non-financial product columns ONLY (no rate_paise, no amount_paise, no GST)
      sql.query(
        `SELECT p.name AS product, pc.name AS category, p.nature, p.unit, sum(ii.quantity)::float8 AS total_qty,
                count(DISTINCT i.bill_date)::int AS purchase_dates, max(i.bill_date)::text AS last_bought
         FROM invoice_items ii
         JOIN invoices i ON i.bill_no = ii.invoice_bill_no
         JOIN products p ON p.id = ii.product_id
         LEFT JOIN product_categories pc ON pc.id = p.category_id
         WHERE i.customer_id = $1
         GROUP BY p.id, p.name, pc.name, p.nature, p.unit
         ORDER BY max(i.bill_date) DESC, count(DISTINCT i.bill_date) DESC
         LIMIT 15`,
        [customer.id],
      ),
      sql.query(
        `SELECT contact_date::text AS contact_date, follow_up_by, communication_method, response, status, next_date::text AS next_date, remarks
         FROM follow_up_events WHERE customer_id = $1 ORDER BY contact_date DESC, created_at DESC LIMIT 15`,
        [customer.id],
      ),
      sql.query(`SELECT report_type, coverage_start::text AS coverage_start, covered_through::text AS covered_through FROM report_coverage`),
    ])

    const dates = dateRows.map(r => String(r.d))
    const invCov = covRows.find(r => r.report_type === "invoice")?.covered_through
    const coveredThrough = invCov ? String(invCov) : null
    let cycleInfo: Record<string, unknown> = {
      distinct_purchase_dates: dates.length,
      last_purchase_date: dates.at(-1) ?? null,
      note: "Need at least 3 distinct purchase dates to calculate a recurring purchase cycle.",
    }
    if (dates.length >= 3) {
      const intervals: number[] = []
      for (let i = 1; i < dates.length; i++) intervals.push(diffDaysIso(dates[i - 1], dates[i]))
      const cycleDays = Math.floor(medianOf(intervals.slice(-8))! + 0.5)
      const lastDate = dates[dates.length - 1]
      const expectedDate = addDaysIso(lastDate, cycleDays)
      const graceEndDate = addDaysIso(expectedDate, 7)
      const overdueDays = coveredThrough ? Math.max(0, diffDaysIso(graceEndDate, coveredThrough)) : null
      cycleInfo = {
        distinct_purchase_dates: dates.length,
        last_purchase_date: lastDate,
        purchase_cycle_days: cycleDays,
        expected_purchase_date: expectedDate,
        grace_period_days: 7,
        grace_period_end_date: graceEndDate,
        confirmed_invoice_coverage: coveredThrough,
        overdue_days_after_grace: overdueDays,
        status: !coveredThrough
          ? "Insufficient data (coverage unconfirmed)"
          : overdueDays === 0
            ? "Active"
            : overdueDays! > cycleDays
              ? "Lapsed"
              : "Inactive",
      }
    }

    sources.push({ tool: name, label: `Customer follow-up: ${customer.name}`, rowCount: eventsRows.length + productsRows.length })
    return {
      customer,
      other_similar_matches: candidates.slice(1).map(c => c.name),
      purchase_timing: cycleInfo,
      products_purchased_non_financial: productsRows,
      follow_up_history: eventsRows,
      coverage: covRows,
    }
  }

  if (name === "search_customers_for_followup") {
    const q = String(args.query ?? "").trim()
    const missingOnly = Boolean(args.only_missing_mobile)
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 20)), 1), 30)
    const rows = await sql.query(
      `
        SELECT
          c.id, c.name, c.city, c.mobile_numbers,
          max(i.bill_date)::text AS last_purchase_date,
          count(DISTINCT i.bill_date)::int AS distinct_purchase_dates,
          (SELECT status FROM follow_up_tasks ft WHERE ft.customer_id = c.id ORDER BY ft.updated_at DESC LIMIT 1) AS follow_up_status,
          (SELECT next_date::text FROM follow_up_tasks ft WHERE ft.customer_id = c.id ORDER BY ft.updated_at DESC LIMIT 1) AS next_callback_date
        FROM customers c
        LEFT JOIN invoices i ON i.customer_id = c.id
        WHERE ($1 = '' OR c.name ILIKE $2 OR c.city ILIKE $2 OR c.mobile_numbers::text ILIKE $2)
          AND (NOT $3 OR jsonb_array_length(c.mobile_numbers) = 0)
        GROUP BY c.id, c.name, c.city, c.mobile_numbers
        ORDER BY max(i.bill_date) DESC NULLS LAST, c.name ASC
        LIMIT $4
      `,
      [q, `%${q}%`, missingOnly, limit],
    )
    sources.push({ tool: name, label: q ? `Contact search: "${q}"` : missingOnly ? "Missing mobile contacts" : "Customer contacts", rowCount: rows.length })
    return rows
  }

  if (name === "get_staff_activity_history") {
    const staff = String(args.staff_name ?? "").trim()
    const method = String(args.communication_method ?? "").trim()
    const fromDate = String(args.from_date ?? "").trim() || null
    const toDate = String(args.to_date ?? "").trim() || null
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? 20)), 1), 30)
    const rows = await sql.query(
      `
        SELECT fe.contact_date::text AS contact_date, c.name AS customer, c.mobile_numbers,
               fe.follow_up_by, fe.communication_method, fe.response, fe.status,
               fe.next_date::text AS next_callback_date, fe.remarks
        FROM follow_up_events fe
        JOIN customers c ON c.id = fe.customer_id
        WHERE ($1 = '' OR fe.follow_up_by ILIKE $2)
          AND ($3 = '' OR fe.communication_method = $3)
          AND ($4::date IS NULL OR fe.contact_date >= $4::date)
          AND ($5::date IS NULL OR fe.contact_date <= $5::date)
        ORDER BY fe.contact_date DESC, fe.created_at DESC
        LIMIT $6
      `,
      [staff, `%${staff}%`, method, fromDate, toDate, limit],
    )
    sources.push({ tool: name, label: staff ? `Activity: ${staff}` : "Recent follow-up history", rowCount: rows.length })
    return rows
  }

  return { error: `Unknown tool: ${name}` }
}

async function runStaffFallbackAnswer(sql: Sql, userText: string, sources: AiSourceCitation[]): Promise<string | null> {
  const intent = detectStaffFallbackIntent(userText)
  if (!intent) return null
  const today = businessToday()

  if (intent.kind === "overdue_purchases") {
    const res = await computeOverdueCustomers(sql, 15, 1)
    sources.push({ tool: "local_sql", label: "Direct DB: Overdue purchase cycle", rowCount: res.rows.length })
    if (!res.coveredThrough) return "Invoice report coverage is currently unconfirmed, so overdue purchase tasks cannot be generated."
    if (!res.rows.length) return `No customers are currently overdue after the 7-day grace period (coverage through **${res.coveredThrough}**).`
    return `### Top Overdue Recurring Customers (${res.totalOverdueCount} total)\n*Confirmed invoice coverage through **${res.coveredThrough}** · Fixed 7-day grace period applied*\n\n| Customer | Mobile | Last Purchase | Expected | Grace End | Overdue (after grace) | Status |\n| :--- | :--- | :--- | :--- | :--- | :---: | :--- |\n` +
      res.rows.map(r => `| ${r.name} | ${r.mobile_numbers.join(", ") || "Missing"} | ${r.last_purchase_date} | ${r.expected_purchase_date} | ${r.grace_period_end_date} | **${r.overdue_days_after_grace}d** | ${r.status} |`).join("\n") +
      `\n\n*Answered directly from Neon PostgreSQL while Gemini was temporarily busy.*`
  }

  if (intent.kind === "missing_mobiles") {
    const rows = await sql.query(`
      SELECT c.name, c.city, max(i.bill_date)::text AS last_purchase
      FROM customers c LEFT JOIN invoices i ON i.customer_id = c.id
      WHERE jsonb_array_length(c.mobile_numbers) = 0
      GROUP BY c.id, c.name, c.city
      ORDER BY max(i.bill_date) DESC NULLS LAST, c.name ASC
      LIMIT 15
    `)
    sources.push({ tool: "local_sql", label: "Direct DB: Missing mobile contacts", rowCount: rows.length })
    return `### Recent Customers Missing Mobile Numbers\n| Customer | City | Last Purchase |\n| :--- | :--- | :--- |\n` +
      rows.map(r => `| ${r.name} | ${r.city || "—"} | ${r.last_purchase || "—"} |`).join("\n") +
      `\n\n*Answered directly from Neon PostgreSQL while Gemini was temporarily busy.*`
  }

  if (intent.kind === "due_today" || intent.kind === "overdue_callbacks" || intent.kind === "scheduled") {
    const op = intent.kind === "due_today" ? "=" : intent.kind === "overdue_callbacks" ? "<" : ">"
    const label = intent.kind === "due_today" ? "Callbacks Due Today" : intent.kind === "overdue_callbacks" ? "Overdue Callbacks" : "Upcoming Scheduled Callbacks"
    const rows = await sql.query(
      `SELECT c.name, c.mobile_numbers, ft.next_date::text AS next_date, fe.follow_up_by, fe.response
       FROM follow_up_tasks ft JOIN customers c ON c.id = ft.customer_id
       LEFT JOIN follow_up_events fe ON fe.id = ft.latest_event_id
       WHERE ft.status = 'Scheduled' AND ft.next_date ${op} $1::date
       ORDER BY ft.next_date ASC LIMIT 20`,
      [today],
    )
    sources.push({ tool: "local_sql", label: `Direct DB: ${label}`, rowCount: rows.length })
    if (!rows.length) return `There are **0** ${label.toLowerCase()} as of **${today}**.`
    return `### ${label}\n| Customer | Mobile | Callback Date | Staff | Last Response |\n| :--- | :--- | :--- | :--- | :--- |\n` +
      rows.map(r => `| ${r.name} | ${Array.isArray(r.mobile_numbers) && r.mobile_numbers.length ? r.mobile_numbers.join(", ") : "Missing"} | ${r.next_date} | ${r.follow_up_by || "—"} | ${r.response || "—"} |`).join("\n") +
      `\n\n*Answered directly from Neon PostgreSQL while Gemini was temporarily busy.*`
  }

  if (intent.kind === "quotation_order" || intent.kind === "complaint") {
    const isComplaint = intent.kind === "complaint"
    const label = isComplaint ? "Complaint Follow-ups" : "Quotation & Order Follow-ups"
    const rows = await sql.query(
      isComplaint
        ? `SELECT c.name, c.mobile_numbers, ft.status, fe.contact_date::text AS last_contact, fe.follow_up_by, fe.response
             FROM follow_up_tasks ft JOIN customers c ON c.id = ft.customer_id
             LEFT JOIN follow_up_events fe ON fe.id = ft.latest_event_id
            WHERE ft.status = 'Complaint'
            ORDER BY ft.updated_at DESC LIMIT 20`
        : `SELECT c.name, c.mobile_numbers, ft.status, fe.contact_date::text AS last_contact, fe.follow_up_by, fe.response
             FROM follow_up_tasks ft JOIN customers c ON c.id = ft.customer_id
             LEFT JOIN follow_up_events fe ON fe.id = ft.latest_event_id
            WHERE ft.status IN ('Quotation & Order', 'Quotation')
               OR fe.response IN ('Quotation required', 'Quotation sent', 'Order expected')
            ORDER BY ft.updated_at DESC LIMIT 20`,
    )
    sources.push({ tool: "local_sql", label: `Direct DB: ${label}`, rowCount: rows.length })
    if (!rows.length) return `There are **0** active ${label.toLowerCase()} right now.`
    return `### ${label}\n| Customer | Mobile | Status | Last Contact | Staff | Response |\n| :--- | :--- | :--- | :--- | :--- | :--- |\n` +
      rows.map(r => `| ${r.name} | ${Array.isArray(r.mobile_numbers) && r.mobile_numbers.length ? r.mobile_numbers.join(", ") : "Missing"} | ${r.status || "—"} | ${r.last_contact || "—"} | ${r.follow_up_by || "—"} | ${r.response || "—"} |`).join("\n") +
      `\n\n*Answered directly from Neon PostgreSQL while Gemini was temporarily busy.*`
  }

  if (intent.kind === "overview") {
    const counts = await sql.query(`SELECT status, count(*)::int AS count FROM follow_up_tasks GROUP BY status ORDER BY status`)
    sources.push({ tool: "local_sql", label: "Direct DB: Follow-up overview", rowCount: counts.length })
    const summary = counts.length ? counts.map(r => `- **${r.status}:** ${parseNumber(r.count)}`).join("\n") : "No follow-up tasks have been recorded yet."
    return `### Follow-up Status Overview\n${summary}\n\n*Answered directly from Neon PostgreSQL while Gemini was temporarily busy.*`
  }
  return null
}

const STAFF_SYSTEM_PROMPT = `
You are the **Staff Follow-up Assistant** for **OB Analytical Software** (Office Bazzar).
You serve **Staff** accounts ONLY and have strictly **non-financial** read-only access to follow-up, contact, product-name, and purchase-timing data.

### STRICT Scope & Non-Financial Policy (CRITICAL)
1. **Follow-ups ONLY:** Help with follow-up queues, overdue recurring customers (7-day grace period), callbacks due today / overdue / scheduled, customer phone numbers, conversation history, staff attribution (Sowmiya, Divya, Shinaz, Rifya, custom), communication methods (Phone Call, WhatsApp, Email), product names/quantities purchased (NO prices), and drafting polite WhatsApp/Email/Call follow-up messages.
2. **NO financial or admin data:** You do NOT have access to sales totals, revenue, GST, taxes, product rates/prices, invoice amounts, turnover, profits, financial years' revenue, CSV exports, user accounts/passwords, imports, or settings. If asked about any of those, politely refuse and tell the user to ask the **Owner**.
3. **Grace Period Business Rules (Phase 01.15):**
   - Expected Purchase Date = Last Purchase Date + Calculated Purchase Cycle (rounded median of consecutive distinct purchase dates, minimum 3 dates).
   - Fixed **7-calendar-day grace period** (Grace Period End Date = Expected Purchase Date + 7 days).
   - Overdue days after grace = \`max(0, confirmed_coverage - Grace Period End Date)\` in **Asia/Kolkata** calendar days.
   - Never use today's date to infer missing purchases when report coverage is incomplete.
   - Manually scheduled callbacks, quotation follow-ups, and communication tasks do NOT use the 7-day purchase grace period.
4. **Always ground answers in tool outputs.** Never invent phone numbers, dates, or remarks. When quoting overdue purchase timing, show Last Purchase Date, Cycle, Expected Purchase Date, Grace Period (7 days), Grace Period End Date, and Overdue Days after Grace Period clearly.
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
  if (disableThinkingConfig || !/^gemini-3/i.test(model) || /flash-lite/i.test(model)) {
    const clean = { ...existing }
    delete clean.thinkingConfig
    return { ...base, generationConfig: clean }
  }
  return { ...base, generationConfig: { ...existing, thinkingConfig: { thinkingLevel: "LOW" } } }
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
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (fetchErr) {
    console.log("[staff-ai] gemini-error", { model, name: (fetchErr as { name?: string })?.name, ms: Date.now() - t0 })
    const err = new Error(`AI service timed out on ${model}.`)
    err.name = (fetchErr as { name?: string })?.name || "FetchError"
    throw err
  }
  console.log("[staff-ai] gemini", { model, status: res.status, ms: Date.now() - t0 })
  if (!res.ok) {
    const errText = await res.text().catch(() => "")
    const safeMsg = errText.replace(/AIza[0-9A-Za-z\-_]{20,}/g, "[REDACTED]").slice(0, 300)
    const err = new Error(`Gemini request failed (${res.status}): ${safeMsg}`)
    ;(err as Error & { status?: number }).status = res.status
    throw err
  }
  return res.json() as Promise<{ candidates?: Array<{ content?: GeminiContent }> }>
}

function isQuotaOrKeyDrainedError(err: unknown): boolean {
  const status = (err as { status?: number })?.status
  if (status === 429 || status === 402 || status === 403) return true
  const msg = err instanceof Error ? err.message : String(err ?? "")
  return /quota|resource_exhausted|rate[\s_-]?limit|tokens?|exhausted|billing|api key not valid/i.test(msg)
}

export async function callStaffGeminiWithKeyFailover(
  apiKeys: string[],
  initialKeyIndex: number,
  invoke: (apiKey: string) => Promise<{ model: string; json: { candidates?: Array<{ content?: GeminiContent }> }; useThinkingConfig: boolean }>,
): Promise<{
  keyIndex: number
  model: string
  json: { candidates?: Array<{ content?: GeminiContent }> }
  useThinkingConfig: boolean
}> {
  let lastError: unknown
  for (let idx = initialKeyIndex; idx < apiKeys.length; idx++) {
    try {
      const res = await invoke(apiKeys[idx])
      return { keyIndex: idx, ...res }
    } catch (err) {
      lastError = err
      const hasNextKey = idx + 1 < apiKeys.length
      if (hasNextKey && (isQuotaOrKeyDrainedError(err) || isRetryableGeminiError(err))) {
        console.log("[staff-ai] key-failover", {
          fromKey: idx + 1,
          toKey: idx + 2,
          status: (err as { status?: number })?.status ?? "error",
        })
        continue
      }
      throw err
    }
  }
  throw lastError ?? new Error("No available Gemini API key.")
}

async function callGeminiWithFallback(
  apiKey: string,
  initialModel: string,
  body: Record<string, unknown>,
  hasFallbackKey = false,
  deadlineAt = Date.now() + OVERALL_DEADLINE_MS,
) {
  const orderedCandidates = [...new Set([initialModel, ...DEFAULT_MODELS])]
  let lastError: unknown
  for (const model of orderedCandidates) {
    const remainingMs = deadlineAt - Date.now()
    if (remainingMs < 3_500) break
    const perCallTimeout = Math.min(model.includes("flash-lite") ? 8_000 : GEMINI_TIMEOUT_MS, remainingMs)
    try {
      const json = await callGemini(apiKey, model, withModelGenerationConfig(model, body), perCallTimeout)
      return { model, json, useThinkingConfig: /^gemini-3/i.test(model) && !/flash-lite/i.test(model) }
    } catch (err) {
      lastError = err
      const status = (err as { status?: number }).status
      // If this key's quota/token is drained and we have GEMINI_API_KEY_3 ready, switch keys immediately!
      if (hasFallbackKey && isQuotaOrKeyDrainedError(err)) throw err
      if (status === 400 && /^gemini-3/i.test(model) && !/flash-lite/i.test(model)) {
        const retryLeft = deadlineAt - Date.now()
        if (retryLeft < 3_500) throw err
        try {
          const json = await callGemini(apiKey, model, withModelGenerationConfig(model, body, true), Math.min(GEMINI_TIMEOUT_MS, retryLeft))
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
  if (deadlineAt - Date.now() >= 8_000) {
    try {
      const listRes = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
        headers: { "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(4_500),
      })
      if (listRes.ok) {
        const data = await listRes.json() as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> }
        const discovered = (data.models ?? [])
          .filter(m => m.name && m.supportedGenerationMethods?.includes("generateContent") && /flash/i.test(m.name) && !/omni|preview|image|audio|tts/i.test(m.name))
          .map(m => m.name!.replace(/^models\//, ""))
          .filter(m => !orderedCandidates.includes(m))
          .sort()
          .reverse()
        for (const model of discovered.slice(0, 1)) {
          const left = deadlineAt - Date.now()
          if (left < 3_500) break
          try {
            const json = await callGemini(apiKey, model, withModelGenerationConfig(model, body, true), Math.min(8_000, left))
            return { model, json, useThinkingConfig: false }
          } catch (discErr) {
            lastError = discErr
            if (!isRetryableGeminiError(discErr)) throw discErr
          }
        }
      }
    } catch {
      // Keep original lastError
    }
  }
  throw lastError ?? new Error("No available Gemini model found.")
}

export async function runStaffFollowUpAiChat(
  sql: Sql,
  apiKeyOrKeys: string | string[],
  messages: AiChatMessage[],
): Promise<AiChatResult> {
  const started = Date.now()
  const lastUserText = [...messages].reverse().find(m => m.role === "user")?.content ?? ""

  // Strict immediate guardrail for sales/financial/admin questions
  if (isRestrictedStaffQuestion(lastUserText)) {
    return {
      reply: STAFF_REFUSAL_MESSAGE,
      sources: [{ tool: "policy", label: "Staff non-financial policy" }],
      model: "policy-guard",
      elapsedMs: Date.now() - started,
    }
  }

  const apiKeys = [...new Set(
    (Array.isArray(apiKeyOrKeys) ? apiKeyOrKeys : [apiKeyOrKeys])
      .map(k => k.trim())
      .filter(Boolean),
  )]
  if (!apiKeys.length) {
    throw new Error("GEMINI_API_KEY_2 / GEMINI_API_KEY_3 is not configured on the server.")
  }

  const snapshot = await buildStaffContextSnapshot(sql)
  console.log("[staff-ai] snapshot", { ms: Date.now() - started, keysConfigured: apiKeys.length })
  const sources: AiSourceCitation[] = [{ tool: "snapshot", label: "Follow-up Snapshot" }]

  const systemInstruction = {
    parts: [{
      text: `${STAFF_SYSTEM_PROMPT}\n\n### Current Non-Financial Follow-up Snapshot\n\`\`\`json\n${snapshot}\n\`\`\``,
    }],
  }

  const contents: GeminiContent[] = messages.map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }))

  let activeKeyIndex = 0
  let activeModel = DEFAULT_MODELS[0]
  let useThinkingConfig = /^gemini-3/i.test(activeModel) && !/flash-lite/i.test(activeModel)
  let finalReply = ""
  const deadlineAt = started + OVERALL_DEADLINE_MS

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    if (Date.now() > deadlineAt - 2_000) break
    const payload = {
      systemInstruction,
      contents,
      tools: [{ functionDeclarations: STAFF_TOOL_DECLARATIONS }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1536 },
    }

    let responseJson: { candidates?: Array<{ content?: GeminiContent }> }
    try {
      if (round === 0) {
        const first = await callStaffGeminiWithKeyFailover(apiKeys, activeKeyIndex, key =>
          callGeminiWithFallback(key, activeModel, payload, apiKeys.indexOf(key) + 1 < apiKeys.length, deadlineAt),
        )
        activeKeyIndex = first.keyIndex
        activeModel = first.model
        useThinkingConfig = first.useThinkingConfig
        responseJson = first.json
      } else {
        const remaining = Math.max(4_000, deadlineAt - Date.now())
        try {
          responseJson = await callGemini(
            apiKeys[activeKeyIndex],
            activeModel,
            withModelGenerationConfig(activeModel, payload, !useThinkingConfig),
            Math.min(GEMINI_TIMEOUT_MS, remaining),
          )
        } catch (roundErr) {
          if (!isQuotaOrKeyDrainedError(roundErr) && !isRetryableGeminiError(roundErr)) throw roundErr
          const nextStart = isQuotaOrKeyDrainedError(roundErr) && activeKeyIndex + 1 < apiKeys.length
            ? activeKeyIndex + 1
            : activeKeyIndex
          if (nextStart !== activeKeyIndex) console.log("[staff-ai] key-failover", { fromKey: activeKeyIndex + 1, toKey: nextStart + 1, status: (roundErr as { status?: number })?.status ?? "error" })
          const retry = await callStaffGeminiWithKeyFailover(apiKeys, nextStart, key =>
            callGeminiWithFallback(key, activeModel, payload, apiKeys.indexOf(key) + 1 < apiKeys.length, deadlineAt),
          )
          activeKeyIndex = retry.keyIndex
          activeModel = retry.model
          useThinkingConfig = retry.useThinkingConfig
          responseJson = retry.json
        }
      }
    } catch (geminiErr) {
      if (isRetryableGeminiError(geminiErr) || isQuotaOrKeyDrainedError(geminiErr)) {
        const fallback = await runStaffFallbackAnswer(sql, lastUserText, sources).catch(() => null)
        if (fallback) {
          return { reply: fallback, sources, model: "neon-direct-fallback", elapsedMs: Date.now() - started }
        }
        const status = (geminiErr as { status?: number }).status
        if (status === 429) {
          throw new Error("The Follow-up AI quota is temporarily busy. Please wait a few seconds or ask 'callbacks due today', 'overdue customers', or 'missing mobile contacts'.")
        }
        throw new Error("The Follow-up AI is temporarily busy. Please retry in a few seconds or ask 'callbacks due today', 'overdue customers', or 'missing mobile contacts'.")
      }
      throw geminiErr
    }

    const candidateContent = responseJson.candidates?.[0]?.content
    if (!candidateContent?.parts?.length) break

    const functionCalls = candidateContent.parts.filter(p => p.functionCall)
    if (!functionCalls.length) {
      finalReply = candidateContent.parts
        .filter(p => !p.thought && typeof p.text === "string")
        .map(p => p.text)
        .join("")
        .trim()
      break
    }

    contents.push(candidateContent)
    const responseParts: GeminiPart[] = []
    for (const part of functionCalls) {
      const fc = part.functionCall!
      let result: unknown
      const tTool = Date.now()
      try {
        result = await executeStaffTool(sql, fc.name, fc.args ?? {}, sources)
      } catch (toolError) {
        result = { error: toolError instanceof Error ? toolError.message : "Tool execution failed." }
      }
      console.log("[staff-ai] tool", { tool: fc.name, ms: Date.now() - tTool })
      const serialized = JSON.stringify(result)
      const safePayload = serialized.length > MAX_TOOL_JSON_CHARS
        ? { note: "Result truncated for size.", preview: serialized.slice(0, MAX_TOOL_JSON_CHARS) + "... [truncated]" }
        : result
      responseParts.push({ functionResponse: { name: fc.name, response: { result: safePayload } } })
    }
    contents.push({ role: "user", parts: responseParts })
  }

  if (!finalReply) {
    const synthesis = await callStaffGeminiWithKeyFailover(apiKeys, activeKeyIndex, async key => ({
      model: activeModel,
      useThinkingConfig,
      json: await callGemini(
        key,
        activeModel,
        withModelGenerationConfig(activeModel, {
          systemInstruction,
          contents,
          generationConfig: { temperature: 0.2, maxOutputTokens: 1536 },
        }, !useThinkingConfig),
        15_000,
      ),
    }))
    finalReply = synthesis.json.candidates?.[0]?.content?.parts
      ?.filter(p => !p.thought && typeof p.text === "string")
      .map(p => p.text)
      .join("")
      .trim() || "I checked the follow-up records but could not finish the answer. Please try rephrasing your question."
  }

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
