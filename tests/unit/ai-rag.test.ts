import { describe, expect, it } from "vitest"
import { detectLocalFallbackIntent, formatInr, formatSqlRowsWithInr, validateReadOnlySql } from "../../server/ai-rag"

describe("AI RAG read-only SQL validator", () => {
  it("allows clean SELECT and WITH queries and adds a safe LIMIT", () => {
    const res = validateReadOnlySql("SELECT bill_no, gross_amount_paise FROM invoices")
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.sql).toBe("SELECT bill_no, gross_amount_paise FROM invoices LIMIT 100")

    const cte = validateReadOnlySql("WITH x AS (SELECT customer_id FROM invoices) SELECT count(*) FROM x;")
    expect(cte.ok).toBe(true)
    if (cte.ok) expect(cte.sql.endsWith("LIMIT 100")).toBe(true)
  })

  it("caps excessive LIMIT clauses to 100", () => {
    const res = validateReadOnlySql("SELECT name FROM customers LIMIT 5000")
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.sql).toContain("LIMIT 100")
  })

  it("blocks mutating statements, multiple statements, and comments", () => {
    expect(validateReadOnlySql("DELETE FROM customers").ok).toBe(false)
    expect(validateReadOnlySql("UPDATE customers SET name = 'x'").ok).toBe(false)
    expect(validateReadOnlySql("DROP TABLE invoices").ok).toBe(false)
    expect(validateReadOnlySql("INSERT INTO customers (id, name) VALUES ('1','a')").ok).toBe(false)
    expect(validateReadOnlySql("SELECT 1; DROP TABLE invoices").ok).toBe(false)
    expect(validateReadOnlySql("SELECT 1 -- comment").ok).toBe(false)
    expect(validateReadOnlySql("SELECT /* x */ 1").ok).toBe(false)
    expect(validateReadOnlySql("SELECT pg_sleep(10)").ok).toBe(false)
  })

  it("blocks authentication and system tables", () => {
    expect(validateReadOnlySql("SELECT * FROM app_users").ok).toBe(false)
    expect(validateReadOnlySql("SELECT * FROM user_sessions").ok).toBe(false)
    expect(validateReadOnlySql("SELECT password_hash FROM app_users").ok).toBe(false)
    expect(validateReadOnlySql("SELECT * FROM information_schema.tables").ok).toBe(false)
  })

  it("formats paise to INR with Indian digit grouping", () => {
    expect(formatInr(15504288796)).toBe("₹15,50,42,887.96")
    expect(formatInr(0)).toBe("₹0.00")
    expect(formatInr(null)).toBe("₹0.00")
  })

  it("auto-converts *_paise SQL columns to exact *_inr strings", () => {
    const out = formatSqlRowsWithInr([
      { fy: "FY 2026-27", gross_paise: "15504288796", gst_paise: 2596278274, invoices: 11707 },
    ])
    expect(out[0]).toEqual({
      fy: "FY 2026-27",
      gross_inr: "₹15,50,42,887.96",
      gst_inr: "₹2,59,62,782.74",
      invoices: 11707,
    })
  })

  it("detects direct Neon fallback intents when Gemini is rate-limited", () => {
    expect(detectLocalFallbackIntent("sales of december")).toMatchObject({ kind: "month_sales", month: 12, year: 2026 })
    expect(detectLocalFallbackIntent("top 10 customers")).toEqual({ kind: "top_customers" })
    expect(detectLocalFallbackIntent("top selling products")).toEqual({ kind: "top_products" })
    expect(detectLocalFallbackIntent("customers missing mobile")).toEqual({ kind: "missing_mobiles" })
    expect(detectLocalFallbackIntent("sales summary")).toEqual({ kind: "fy_sales" })
    expect(detectLocalFallbackIntent("hi")).toBeNull()
  })
})
