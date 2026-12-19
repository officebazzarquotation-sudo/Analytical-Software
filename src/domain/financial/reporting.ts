import { customerGroup } from "../customer-activity/activity"
import { financialYear, monthInfo, monthKeys, periodBounds } from "../dates"
import type { Period } from "../dates"
import { GROUPS } from "../types"
import type { Customer, Invoice } from "../types"
import { summarizeInvoices } from "./invoices"

export function availableYears(invoices: Invoice[], selected: number) {
  return [...new Set([selected, ...invoices.map(invoice => financialYear(invoice.source.billDate))])]
    .sort((a, b) => b - a)
}

export function invoicesInPeriod(invoices: Invoice[], period: Period) {
  const { from, to } = periodBounds(period)
  return invoices.filter(({ source }) => source.billDate >= from && source.billDate <= to)
}

export function uniqueInvoices(invoices: Invoice[]) {
  return [...new Map(invoices.map(invoice => [invoice.source.billNo, invoice])).values()]
}

export function monthlySales(invoices: Invoice[], from: string, to: string) {
  return monthKeys(from, to).map(key => ({
    ...monthInfo(key),
    ...summarizeInvoices(invoices.filter(invoice => invoice.source.billDate.startsWith(key))),
  }))
}

export function groupSales(customers: Customer[], invoices: Invoice[]) {
  const groupsById = new Map(customers.map(customer => [customer.id, customerGroup(customer.name)]))
  return GROUPS.map(group => ({
    group,
    ...summarizeInvoices(invoices.filter(invoice => groupsById.get(invoice.customerId) === group)),
  }))
}

export function compareSales(current: ReturnType<typeof summarizeInvoices>, prior: ReturnType<typeof summarizeInvoices>, key: keyof typeof current) {
  return prior[key] ? (current[key] - prior[key]) / prior[key] * 100 : null
}
