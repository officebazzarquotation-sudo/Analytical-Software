import { Download } from "lucide-react"
import type { ColumnDef } from "@tanstack/react-table"
import { useDemo } from "@/app/demo-provider"
import { Field, Panel, SearchField } from "@/components/common"
import { Button } from "@/components/ui/button"
import { SalesTrend } from "@/components/charts/sales-charts"
import { DataTable } from "@/components/tables/data-table"
import { InvoiceTable } from "@/components/tables/invoice-table"
import { amountLabels, calculateAmounts, inr } from "@/domain/financial/invoices"
import type { AmountType } from "@/domain/types"
import { invoiceMatchesReference, recordedAmount, type SalesAnalysis } from "@/services/sales-analysis"
import { downloadCsv } from "@/utils/csv"

const amounts = ["gross", "gst", "net"] as const
const headers = amounts.map(amount => amountLabels[amount] + " Amount (INR)")
const money = (amount: number | null) => amount === null ? "—" : inr(amount)
const csvMoney = (amount: number | null) => amount === null ? "" : amount / 100

export function CustomerSalesChart({ report, amount }: { report: SalesAnalysis; amount: AmountType }) {
  const months = report.months.map(month => ({
    ...month,
    gross: recordedAmount(month.gross, month.coverage, month.invoiceCount),
    gst: recordedAmount(month.gst, month.coverage, month.invoiceCount),
    net: recordedAmount(month.net, month.coverage, month.invoiceCount),
    coverageNote: month.coverage === "Complete" ? undefined : month.coverage,
  }))
  return <Panel title="Monthly sales trend" description={amountLabels[amount] + " amount from invoices in the selected period"}>
    <SalesTrend months={months} amount={amount} label="Customer monthly sales trend" />
  </Panel>
}

export function CustomerSalesHistory({ report, amount, reference, setReference }: {
  report: SalesAnalysis; amount: AmountType; reference: string; setReference: (value: string) => void
}) {
  const { date } = useDemo()
  const { totals, coverage, range, priorYear } = report
  const compare = report.accounts[0]?.comparison
  const invoices = report.invoices.filter(invoice => invoiceMatchesReference(invoice, reference))
  const columns: ColumnDef<SalesAnalysis["months"][number]>[] = [
    { header: "Month", accessorKey: "key", cell: ({ row }) => <>{row.original.label}
      {row.original.coverage !== "Complete" && <small className="cell-note">{row.original.coverage} coverage</small>}</> },
    ...amounts.map((key): ColumnDef<SalesAnalysis["months"][number]> => ({
      header: amountLabels[key] + " Amount", accessorFn: row => recordedAmount(row[key], row.coverage, row.invoiceCount) ?? undefined,
      cell: ({ getValue }) => <span className={amount === key ? "strong-number" : undefined}>{money(getValue<number | undefined>() ?? null)}</span>,
    })),
    { header: "Invoice Count", accessorFn: row => recordedAmount(row.invoiceCount, row.coverage, row.invoiceCount) ?? undefined,
      cell: ({ getValue }) => getValue<number | undefined>() ?? "—" },
  ]
  const exportRange = range.from + "_to_" + range.to
  const span = (dates: typeof range) => date(dates.from) + " – " + date(dates.to)

  function exportMonths() {
    downloadCsv("ob-customer-monthly-sales-" + exportRange + ".csv", [
      ["Month", ...headers, "Invoice Count", "Coverage"],
      ...[...report.months, { ...totals, label: "Total", coverage }].map(row => [row.label,
        ...amounts.map(key => csvMoney(recordedAmount(row[key], row.coverage, row.invoiceCount))),
        recordedAmount(row.invoiceCount, row.coverage, row.invoiceCount) ?? "", row.coverage]),
    ])
  }

  function exportInvoices() {
    downloadCsv("ob-customer-invoices-" + exportRange + ".csv", [
      ["Bill Date", "Bill Number", "PO Number", ...headers],
      ...invoices.map(({ source }) => {
        const values = calculateAmounts(source)
        return [date(source.billDate), source.billNo, source.poNo, ...amounts.map(key => values[key] / 100)]
      }),
    ])
  }

  return <>
    <Panel title="Previous financial year comparison" description={amountLabels[amount] + " amount for corresponding periods"}>
      <dl className="customer-comparison">
        <div><dt>Current period</dt><dd>{compare?.current == null ? "N/A" : inr(compare.current)}</dd><small>{span(range)}</small></div>
        <div><dt>Previous financial year</dt><dd>{compare?.previous == null ? "N/A" : inr(compare.previous)}</dd><small>{span(priorYear)}</small></div>
        <div><dt>Difference</dt><dd>{compare?.difference == null ? "N/A" : inr(compare.difference)}</dd></div>
        <div><dt>Growth / Decline</dt><dd>{compare?.percentage != null ? compare.percentage.toFixed(1) + "%" : compare?.note === "New sales" ? "New sales" : "N/A"}</dd></div>
      </dl>
      {compare?.note && <p className="customer-panel-note">{compare.note}.</p>}
    </Panel>
    <Panel title="Monthly sales" action={<Button variant="outline" onClick={exportMonths}><Download /> Export monthly CSV</Button>}>
      <DataTable columns={columns} data={report.months} caption="Customer monthly sales" pageSize={12} tableClassName="sales-numeric"
        footer={<tr><th scope="row">Total</th>
          {amounts.map(key => <td key={key}>{money(recordedAmount(totals[key], coverage, totals.invoiceCount))}</td>)}
          <td>{recordedAmount(totals.invoiceCount, coverage, totals.invoiceCount) ?? "—"}</td>
        </tr>} />
    </Panel>
    <Panel title="Invoice history" description={invoices.length + " matching invoices in the selected period"}
      action={<Button variant="outline" disabled={!invoices.length} onClick={exportInvoices}><Download /> Export invoice CSV</Button>}>
      <div className="table-tools customer-tools"><Field label="Bill or PO number">
        <SearchField label="Search bill or PO number" value={reference} onChange={setReference} />
      </Field></div>
      <InvoiceTable showCustomer={false} register amount={amount} invoices={invoices} />
    </Panel>
  </>
}
