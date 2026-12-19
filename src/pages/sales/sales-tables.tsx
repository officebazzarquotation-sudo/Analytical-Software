import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Link } from "react-router-dom"
import { DataTable } from "@/components/tables/data-table"
import { amountLabels, inr } from "@/domain/financial/invoices"
import type { AmountType } from "@/domain/types"
import { recordedAmount, type Coverage, type SalesAnalysis, type SalesComparison } from "@/services/sales-analysis"

export const amountKeys = ["gross", "gst", "net"] as const
export const amountHeaders = amountKeys.map(key => amountLabels[key] + " Amount")

type Amounts = SalesAnalysis["totals"]
type Month = SalesAnalysis["months"][number]
type Account = SalesAnalysis["accounts"][number]
type Group = SalesAnalysis["groups"][number]
type GroupMonth = SalesAnalysis["matrix"][number]

function currency(value: number | null) {
  return value === null ? "—" : inr(value)
}

function moneyColumns<T extends Amounts>(amount: AmountType, coverage: Coverage | ((row: T) => Coverage)): ColumnDef<T>[] {
  return amountKeys.map(key => ({
    id: key, header: amountLabels[key] + " Amount",
    accessorFn: row => recordedAmount(row[key], typeof coverage === "function" ? coverage(row) : coverage, row.invoiceCount) ?? undefined,
    cell: ({ getValue }) => <span className={key === amount ? "strong-number" : undefined}>{currency(getValue<number | undefined>() ?? null)}</span>,
  }))
}

function countColumns<T extends Amounts>(coverage: Coverage | ((row: T) => Coverage)): ColumnDef<T>[] {
  return (["invoiceCount", "customerCount"] as const).map(key => ({
    id: key, header: key === "invoiceCount" ? "Invoice Count" : "Unique Customer Count",
    accessorFn: row => recordedAmount(row[key], typeof coverage === "function" ? coverage(row) : coverage, row.invoiceCount) ?? undefined,
    cell: ({ getValue }) => getValue<number | undefined>() ?? "—",
  }))
}

type ComparisonKey = "current" | "previous" | "difference" | "percentage"
export const comparisonLabels = {
  current: "Current Period Amount", previous: "Previous Period Amount",
  difference: "Difference Amount", percentage: "Growth / Decline",
}
export const monthlyComparisonKeys = ["current", "previous", "difference", "percentage"] as const
export const customerComparisonKeys = ["previous", "difference", "percentage"] as const

function comparisonColumns<T extends { comparison?: SalesComparison }>(keys: readonly ComparisonKey[]): ColumnDef<T>[] {
  return keys.map(key => ({
    id: key, header: comparisonLabels[key], accessorFn: row => row.comparison?.[key] ?? undefined,
    cell: ({ row, getValue }) => {
      const value = getValue<number | undefined>()
      if (key !== "percentage") return currency(value ?? null)
      if (value !== undefined) return (value > 0 ? "+" : "") + value.toFixed(1) + "%"
      const note = row.original.comparison?.note
      return note === "New sales" ? note : <span className="comparison-na">N/A{note && <small className="cell-note">{note}</small>}</span>
    },
  }))
}

function monthColumns<T extends { amounts: Amounts[] }>(months: Month[], amount: AmountType): ColumnDef<T>[] {
  return months.map((month, index) => ({
    id: month.key, header: () => <span>{month.short} {month.key.slice(2, 4)}
      {month.coverage !== "Complete" && <small className="cell-note">{month.coverage}</small>}</span>,
    accessorFn: row => recordedAmount(row.amounts[index][amount], month.coverage, row.amounts[index].invoiceCount) ?? undefined,
    cell: ({ getValue }) => currency(getValue<number | undefined>() ?? null),
  }))
}

function totalsCells(totals: Amounts, coverage: Coverage) {
  return <>
    {amountKeys.map(key => <td key={key}>{currency(recordedAmount(totals[key], coverage, totals.invoiceCount))}</td>)}
    <td>{recordedAmount(totals.invoiceCount, coverage, totals.invoiceCount) ?? "—"}</td>
    <td>{recordedAmount(totals.customerCount, coverage, totals.invoiceCount) ?? "—"}</td>
  </>
}

export function MonthlySalesTable({ report, amount, compare, onMonth }: {
  report: SalesAnalysis; amount: AmountType; compare: boolean; onMonth: (month: Month) => void
}) {
  const columns: ColumnDef<Month>[] = [
    { id: "month", header: "Month", accessorKey: "key", sortDescFirst: false, cell: ({ row: { original } }) =>
      <><button type="button" className="table-link" onClick={() => onMonth(original)}>{original.label}</button>
        {original.coverage !== "Complete" && <small className="cell-note">{original.coverage === "Partial" ? "Partial coverage" : original.coverage}</small>}</> },
    ...moneyColumns<Month>(amount, row => row.coverage), ...countColumns<Month>(row => row.coverage),
    ...(compare ? comparisonColumns<Month>(monthlyComparisonKeys) : []),
  ]
  return <DataTable caption="Monthly sales" data={report.months} columns={columns} tableClassName="sales-numeric monthly-sales-table" pageSize={12}
    footer={<tr><th scope="row">Total</th>{totalsCells(report.totals, report.coverage)}
      {compare && <td colSpan={4} className="sales-note">Comparisons apply per month</td>}</tr>} />
}

export function CustomerSalesTable({ report, amount, compare }: { report: SalesAnalysis; amount: AmountType; compare: boolean }) {
  const columns: ColumnDef<Account>[] = [
    { header: "Customer Name", accessorKey: "name", cell: ({ row }) => <Link className="table-link" to={"/customers/" + row.original.id}>{row.original.name}</Link> },
    { id: "total", header: "Total " + amountLabels[amount], accessorFn: row => recordedAmount(row[amount], report.coverage, row.invoiceCount) ?? undefined,
      cell: ({ getValue }) => <strong>{currency(getValue<number | undefined>() ?? null)}</strong> },
    ...monthColumns<Account>(report.months, amount),
    { header: "Invoice Count", accessorKey: "invoiceCount" },
    { header: "Last Purchase Date", accessorKey: "last", cell: ({ row }) => dateForRow(row.original.last) },
    ...(compare ? comparisonColumns<Account>(customerComparisonKeys) : []),
  ]
  const { date: dateForRow } = useDemo()
  return <DataTable caption="Customer-wise sales" data={report.accounts} columns={columns} tableClassName="sales-numeric customer-sales-matrix"
    footer={<tr><th scope="row">Grand Total</th><td>{currency(recordedAmount(report.totals[amount], report.coverage, report.totals.invoiceCount))}</td>
      {report.months.map(month => <td key={month.key}>{currency(recordedAmount(month[amount], month.coverage, month.invoiceCount))}</td>)}
      <td>{recordedAmount(report.totals.invoiceCount, report.coverage, report.totals.invoiceCount) ?? "—"}</td><td>—</td>
      {compare && <td colSpan={3} className="sales-note">Comparisons apply per customer</td>}</tr>} />
}

export function GroupSalesTables({ report, amount, onGroup, exportMatrix }: {
  report: SalesAnalysis; amount: AmountType; onGroup: (group: string) => void; exportMatrix: () => void
}) {
  const groupColumn: ColumnDef<Group> = { header: "Customer Group", accessorKey: "group", cell: ({ row }) =>
    <button type="button" className="table-link" onClick={() => onGroup(row.original.group)}>{row.original.group}</button> }
  const columns: ColumnDef<Group>[] = [
    groupColumn, ...moneyColumns<Group>(amount, report.coverage), ...countColumns<Group>(report.coverage),
    { id: "share", header: "Sales Contribution", accessorFn: row => {
      const value = recordedAmount(row[amount], report.coverage, row.invoiceCount)
      return value === null ? undefined : report.share(value) ?? undefined
    }, cell: ({ getValue }) => {
      const share = getValue<number | undefined>()
      return share === undefined ? "—" : share.toFixed(1) + "%"
    } },
  ]
  const matrix: ColumnDef<GroupMonth>[] = [
    { header: "Customer Group", accessorKey: "group", cell: ({ row }) =>
      <button type="button" className="table-link" onClick={() => onGroup(row.original.group)}>{row.original.group}</button> },
    ...monthColumns<GroupMonth>(report.months, amount),
    { header: "Total " + amountLabels[amount], accessorFn: row => recordedAmount(row[amount], report.coverage, row.invoiceCount) ?? undefined,
      cell: ({ getValue }) => <strong>{currency(getValue<number | undefined>() ?? null)}</strong> },
  ]

  return <>
    <DataTable caption="Group-wise sales" data={report.groups} columns={columns} tableClassName="sales-numeric"
      footer={<tr><th scope="row">Grand Total</th>{totalsCells(report.totals, report.coverage)}<td>{report.share(report.totals[amount]) === 100 ? "100%" : "—"}</td></tr>} />
    <div className="sales-subheading"><h2>Monthly Group Sales</h2>
      <button type="button" className="text-link" onClick={exportMatrix}>Export monthly group CSV</button></div>
    <DataTable caption="Group sales by month" data={report.matrix} columns={matrix} tableClassName="sales-numeric sales-group-matrix"
      footer={<tr><th scope="row">Grand Total</th>
        {report.months.map(month => <td key={month.key}>{currency(recordedAmount(month[amount], month.coverage, month.invoiceCount))}</td>)}
        <td>{currency(recordedAmount(report.totals[amount], report.coverage, report.totals.invoiceCount))}</td></tr>} />
  </>
}
