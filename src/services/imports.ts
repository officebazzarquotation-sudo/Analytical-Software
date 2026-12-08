import { z } from "zod"
import { importFixture } from "../data/demo/seed"
import type { DemoState } from "../domain/types"
import { demoImportLines } from "../data/demo/products"

const paise = z.number().int().nonnegative()
const invoiceSchema = (today: string) => z.object({
  customerId: z.string().min(1),
  source: z.object({
    billNo: z.string().trim().min(1, "Bill number is required."),
    billDate: z.iso.date().refine(date => date <= today, "Bill date cannot be in the future."),
    gstAssessableAmount: paise,
    stateTaxAmount: paise.nullable(),
    centralTaxAmount: paise.nullable(),
    integratedTaxAmount: paise.nullable(),
    cessAmount: paise,
    billAmount: paise,
  }),
})

export function previewImport(state: DemoState, today: string) {
  const known = new Set(state.invoices.map(({ source }) => source.billNo))
  const customers = new Set(state.customers.map(customer => customer.id))
  const schema = invoiceSchema(today)
  const rows = importFixture(today).map(invoice => {
    const check = schema.safeParse(invoice)
    if (!check.success) return { invoice, status: "Invalid" as const, message: check.error.issues[0].message }
    if (!customers.has(invoice.customerId)) return { invoice, status: "Invalid" as const, message: "Customer is unknown." }
    if (known.has(invoice.source.billNo)) return { invoice, status: "Duplicate" as const, message: "Bill number already exists." }
    known.add(invoice.source.billNo)
    return { invoice, status: "Ready" as const, message: "Ready to import." }
  })
  return {
    reportType: "invoice" as const, rows,
    added: rows.filter(row => row.status === "Ready").length,
    duplicates: rows.filter(row => row.status === "Duplicate").length,
    rejected: rows.filter(row => row.status === "Invalid").length,
  }
}

const itemSchema = z.object({
  id: z.string().min(1), productId: z.string().min(1), quantity: z.number().positive().finite(),
  ratePaise: paise, amountPaise: paise,
})

export function previewItemImport(state: DemoState, today: string) {
  const imported = state.invoiceItems.find(item => item.source.batch === "seed")
  const invoices = new Map(state.invoices.map(invoice => [invoice.source.billNo, invoice]))
  const products = new Set(state.products.map(product => product.id))
  const known = new Set(state.invoiceItems.map(item => item.id))
  const batch = importFixture(today).slice(0, 3).flatMap(demoImportLines)
  if (imported) batch.push(imported)
  // The conflicting raw references have no verified demo invoice mapping.
  batch.push({ ...batch[0], id: "detail-sample:unverified:1", invoiceBillNo: "",
    source: { ...batch[0].source, billNoA: "DEMO-UNKNOWN-A", billNoC: "DEMO-UNKNOWN-C", row: 99 } })
  const rows = batch.map(item => {
    if (!itemSchema.safeParse(item).success || !products.has(item.productId)) {
      return { item, status: "Invalid" as const, message: "Invalid item, quantity, or product reference." }
    }
    if (!invoices.has(item.invoiceBillNo)) return { item, status: "Invalid" as const,
      message: item.invoiceBillNo ? "Import the matching Invoice Report first." : "Unverified invoice reference." }
    if (known.has(item.id)) return { item, status: "Duplicate" as const, message: "This source row is already recorded." }
    known.add(item.id)
    return { item, status: "Ready" as const, message: "Linked to a verified demo invoice." }
  })
  return {
    reportType: "items" as const, rows,
    added: rows.filter(row => row.status === "Ready").length,
    duplicates: rows.filter(row => row.status === "Duplicate").length,
    rejected: rows.filter(row => row.status === "Invalid").length,
  }
}
