import type { AmountType, Invoice, InvoiceSource } from "../types"

export const amountLabels: Record<AmountType, string> = { gross: "Gross", gst: "GST", net: "Net" }
export const invoiceColumns = [
  "PO No.", "Bill Date", "PO Date", "Bill No", "C/D", "Party Name", "City Name", "Party GSTIN No",
  "GST Assessable Amount", "State/UT Tax Amount", "Central Tax Amount", "Integrated Tax Amount",
  "Cess Amount", "Bill Amount",
]

export function calculateAmounts(source: InvoiceSource) {
  const gst = (source.stateTaxAmount ?? 0) + (source.centralTaxAmount ?? 0) + (source.integratedTaxAmount ?? 0)
  return {
    gross: gst === 0 ? source.billAmount : source.gstAssessableAmount,
    gst,
    net: source.billAmount,
  }
}

export function summarizeInvoices(invoices: Invoice[]) {
  const totals = { gross: 0, gst: 0, net: 0, invoiceCount: invoices.length, customerCount: 0 }
  const customers = new Set<string>()
  for (const invoice of invoices) {
    const amounts = calculateAmounts(invoice.source)
    totals.gross += amounts.gross
    totals.gst += amounts.gst
    totals.net += amounts.net
    customers.add(invoice.customerId)
  }
  totals.customerCount = customers.size
  return totals
}

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 2,
})

export function inr(paise: number) {
  return rupees.format(paise / 100)
}

export function chartInr(paise: number) {
  const amount = paise / 100
  if (Math.abs(amount) >= 100_000) return "₹" + Number((amount / 100_000).toFixed(1)) + "L"
  if (Math.abs(amount) >= 1_000) return "₹" + Number((amount / 1_000).toFixed(1)) + "K"
  return "₹" + amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })
}

export function lastPurchase(invoices: Invoice[]) {
  return invoices.reduce<string | null>((last, { source }) => (
    last && last > source.billDate ? last : source.billDate
  ), null)
}

export function invoiceSourceValues(source: InvoiceSource) {
  return [
    source.poNo, source.billDate, source.poDate, source.billNo, source.cd, source.partyName,
    source.cityName, source.partyGstinNo, source.gstAssessableAmount / 100,
    source.stateTaxAmount === null ? "" : source.stateTaxAmount / 100,
    source.centralTaxAmount === null ? "" : source.centralTaxAmount / 100,
    source.integratedTaxAmount === null ? "" : source.integratedTaxAmount / 100,
    source.cessAmount / 100, source.billAmount / 100,
  ]
}
