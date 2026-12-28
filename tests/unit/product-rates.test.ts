import { describe, expect, it } from "vitest"
import { createDemoState } from "../../src/data/demo/seed"
import { DEMO_TODAY } from "../../src/domain/dates"
import { formatPaiseInput, parseRupeesToPaise, rateVariance } from "../../src/domain/products/rates"
import { createLocalRepository, STORAGE_KEY } from "../../src/repositories/mock/local-repository"
import { loadProductRateHistoryDb, loadProductRatesDb } from "../../server/neon-db"
import { productRateSummaries, productTransactions } from "../../src/services/product-analytics"

describe("product rate helpers", () => {
  it("parses rupee strings safely into integer paise without floating-point drift", () => {
    expect(parseRupeesToPaise("")).toBeNull()
    expect(parseRupeesToPaise("   ")).toBeNull()
    expect(parseRupeesToPaise("0")).toBe(0)
    expect(parseRupeesToPaise("19.99")).toBe(1999)
    expect(parseRupeesToPaise("₹1,250.5")).toBe(125050)
    expect(parseRupeesToPaise("145")).toBe(14500)
    expect(() => parseRupeesToPaise("-10")).toThrow(/non-negative/i)
    expect(() => parseRupeesToPaise("10.123")).toThrow(/2 decimal/i)
    expect(() => parseRupeesToPaise("abc")).toThrow(/non-negative/i)
  })

  it("formats paise cleanly for input boxes and computes variance accurately", () => {
    expect(formatPaiseInput(null)).toBe("")
    expect(formatPaiseInput(undefined)).toBe("")
    expect(formatPaiseInput(14500)).toBe("145")
    expect(formatPaiseInput(14550)).toBe("145.5")
    expect(formatPaiseInput(1999)).toBe("19.99")
    expect(rateVariance(12000, 10000)).toEqual({ differencePaise: 2000, percentage: 20 })
    expect(rateVariance(8000, 10000)).toEqual({ differencePaise: -2000, percentage: -20 })
    expect(rateVariance(8000, null)).toEqual({ differencePaise: null, percentage: null })
    expect(rateVariance(8000, 0)).toEqual({ differencePaise: 8000, percentage: null })
  })
})

describe("productRateSummaries", () => {
  it("computes latest, min, max, quantity-weighted average, variance vs standard, and discount vs MRP", () => {
    const state = createDemoState()
    const baseTx = productTransactions(state)[0]
    const product = {
      ...baseTx.product,
      id: "rate-test-item",
      name: "A4 Copy Paper",
      standardRatePaise: 25000,
      mrpPaise: 30000,
    }
    const tx1 = {
      ...baseTx,
      product,
      date: "2026-10-01",
      item: { ...baseTx.item, id: "t1", productId: product.id, invoiceBillNo: "B1", quantity: 100, ratePaise: 20000, amountPaise: 2000000, source: { ...baseTx.item.source, row: 1 } },
    }
    const tx2 = {
      ...baseTx,
      product,
      date: "2026-10-15",
      item: { ...baseTx.item, id: "t2", productId: product.id, invoiceBillNo: "B2", quantity: 1, ratePaise: 24000, amountPaise: 24000, source: { ...baseTx.item.source, row: 2 } },
    }
    // Zero-rate sample line should not pull min/latest down to ₹0.
    const freeSample = {
      ...baseTx,
      product,
      date: "2026-10-20",
      item: { ...baseTx.item, id: "t3", productId: product.id, invoiceBillNo: "B3", quantity: 1, ratePaise: 0, amountPaise: 0, source: { ...baseTx.item.source, row: 3 } },
    }

    const [summary] = productRateSummaries([product], [tx1, tx2, freeSample], state.categories)
    expect(summary.billedLines).toBe(3)
    expect(summary.latestRatePaise).toBe(24000)
    expect(summary.latestDate).toBe("2026-10-15")
    expect(summary.previousRatePaise).toBe(20000)
    expect(summary.minRatePaise).toBe(20000)
    expect(summary.maxRatePaise).toBe(24000)
    // Weighted average: (2000000 + 24000) / 101 = 20039.60 → 20040 paise
    expect(summary.avgRatePaise).toBe(20040)
    expect(summary.rateChanged).toBe(true)
    expect(summary.varianceVsStandardPaise).toBe(-1000)
    expect(summary.varianceVsStandardPct).toBeCloseTo(-4, 5)
    expect(summary.discountVsMrpPct).toBeCloseTo(20, 5)
    expect(summary.history.map(row => row.item.id)).toEqual(["t3", "t2", "t1"])
  })

  it("persists standard and MRP rates via saveProduct without clearing them on category-only updates", async () => {
    const initial = createDemoState()
    const memory = new Map([[STORAGE_KEY, JSON.stringify(initial)]])
    const repo = createLocalRepository({
      getItem: key => memory.get(key) ?? null,
      setItem: (key, value) => { memory.set(key, value) },
    }, () => DEMO_TODAY)

    const updated = await repo.saveProduct("paper", "unclassified", "Recurring Consumable", {
      standardRatePaise: 26500,
      mrpPaise: 32000,
    })
    const saved = updated.products.find(row => row.id === "paper")!
    expect(saved.standardRatePaise).toBe(26500)
    expect(saved.mrpPaise).toBe(32000)

    const categoryOnly = await repo.saveProduct("paper", "unclassified", "Durable")
    const afterCategoryOnly = categoryOnly.products.find(row => row.id === "paper")!
    expect(afterCategoryOnly.nature).toBe("Durable")
    expect(afterCategoryOnly.standardRatePaise).toBe(26500)
    expect(afterCategoryOnly.mrpPaise).toBe(32000)

    const cleared = await repo.saveProduct("paper", "unclassified", "Durable", {
      standardRatePaise: null,
      mrpPaise: null,
    })
    const afterClear = cleared.products.find(row => row.id === "paper")!
    expect(afterClear.standardRatePaise).toBeNull()
    expect(afterClear.mrpPaise).toBeNull()
  })
})

describe("Staff-safe product rate DB queries", () => {
  it("returns only rate metadata and never leaks sales totals, GST, or line amountPaise", async () => {
    const fakeSql = {
      query: async (text: string) => {
        if (text.includes("FROM report_coverage")) {
          return [{ coverage_start: "2026-04-01", covered_through: "2026-12-19" }]
        }
        if (text.includes("WITH filtered AS")) {
          return [{
            id: "p-1",
            name: "A4 Paper",
            category_id: "paper",
            category_name: "Paper",
            nature: "Recurring Consumable",
            unit: "Ream",
            standard_rate_paise: "25000",
            mrp_paise: "30000",
            billed_lines: 3,
            customer_count: 2,
            latest_rate_paise: "24000",
            latest_date: "2026-12-10",
            latest_bill_no: "INV-1",
            min_rate_paise: "22000",
            max_rate_paise: "24000",
            avg_rate_paise: "23000",
          }]
        }
        if (text.includes("FROM products WHERE id = $1")) {
          return [{ id: "p-1", name: "A4 Paper", unit: "Ream", standard_rate_paise: "25000", mrp_paise: "30000" }]
        }
        return [{
          id: "ii-1",
          bill_date: "2026-12-10",
          bill_no: "INV-1",
          customer_name: "Test Co",
          quantity: "5",
          unit: "Ream",
          rate_paise: "24000",
        }]
      },
    } as never

    const rates = await loadProductRatesDb(fakeSql, "2026-04-01", "2026-12-19")
    expect(rates.rows[0]).toMatchObject({
      productId: "p-1",
      standardRatePaise: 25000,
      mrpPaise: 30000,
      latestRatePaise: 24000,
      avgRatePaise: 23000,
      varianceVsStandardPaise: -1000,
      rateChanged: true,
    })
    expect("amountPaise" in rates.rows[0]).toBe(false)
    expect("totalValue" in rates.rows[0]).toBe(false)
    expect("gstAmount" in rates.rows[0]).toBe(false)

    const history = await loadProductRateHistoryDb(fakeSql, "p-1", "2026-04-01", "2026-12-19")
    expect(history.entries[0]).toEqual({
      id: "ii-1",
      billDate: "2026-12-10",
      billNo: "INV-1",
      customerName: "Test Co",
      quantity: 5,
      unit: "Ream",
      ratePaise: 24000,
    })
    expect("amountPaise" in history.entries[0]).toBe(false)
  })
})
