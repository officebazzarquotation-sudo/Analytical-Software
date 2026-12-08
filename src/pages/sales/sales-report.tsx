import { useMemo, useState } from "react"
import { Download } from "lucide-react"
import type { ColumnDef } from "@tanstack/react-table"
import { Link, useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, SearchField, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PeriodFilter } from "@/components/filters/period-filter"
import { DataTable } from "@/components/tables/data-table"
import { InvoiceTable } from "@/components/tables/invoice-table"
import { periodBounds } from "@/domain/dates"
import { amountLabels, calculateAmounts, inr, lastPurchase, summarizeInvoices } from "@/domain/financial/invoices"
import { groupSales, invoicesInPeriod, monthlySales } from "@/domain/financial/reporting"
import { GROUPS } from "@/domain/types"
import type { AmountType } from "@/domain/types"
import { downloadCsv } from "@/utils/csv"

const views = [
  ["monthly", "Monthly Sales"], ["customers", "Customer-wise Sales"], ["groups", "Group-wise Sales"], ["invoices", "Invoice Register"],
] as const

export function SalesReport() {
  const { state, overview, period, date } = useDemo()
  const [params, setParams] = useSearchParams()
  const tab = views.find(([key]) => key === params.get("tab"))?.[0] ?? "monthly"
  const [search, setSearch] = useState("")
  const [group, setGroup] = useState("")
  const [amountOverride, setAmountOverride] = useState<AmountType>()
  const amount = amountOverride ?? state.settings.amountType

  const eligible = useMemo(() => overview.filter(row => (
    (!group || row.group === group) && row.customer.name.toLowerCase().includes(search.trim().toLowerCase())
  )), [overview, group, search])
  const invoices = useMemo(() => {
    const ids = new Set(eligible.map(row => row.customer.id))
    return invoicesInPeriod(state.invoices, period)
      .filter(invoice => ids.has(invoice.customerId))
      .sort((a, b) => b.source.billDate.localeCompare(a.source.billDate))
  }, [eligible, period, state.invoices])
  const totals = summarizeInvoices(invoices)
  const { from, to } = periodBounds(period)
  const months = monthlySales(invoices, from, to)
  const monthRows = invoices.length ? months : []
  const groups = groupSales(state.customers, invoices).filter(row => !group || row.group === group)
  const groupRows = invoices.length ? groups : []
  const accounts = eligible.flatMap(row => {
    const rows = invoices.filter(invoice => invoice.customerId === row.customer.id)
    if (!rows.length) return []
    return [{
      ...row.customer,
      last: lastPurchase(row.invoices),
      ...summarizeInvoices(rows),
      months: monthlySales(rows, from, to),
    }]
  })

  type Totals = ReturnType<typeof summarizeInvoices>
  function moneyColumn<T extends Totals>(key: AmountType, label: string): ColumnDef<T> {
    return {
      id: key, accessorFn: row => row[key], header: label,
      cell: ({ getValue }) => <span className={key === amount ? "strong-number" : ""}>{inr(Number(getValue()))}</span>,
    }
  }

  const monthlyColumns: ColumnDef<typeof months[number]>[] = [
    { header: "Month", accessorKey: "key", cell: ({ row }) => <strong>{row.original.label}</strong> },
    moneyColumn("gross", "Gross Amount"), moneyColumn("gst", "GST Amount"), moneyColumn("net", "Net Amount"),
    { header: "Invoice Count", accessorKey: "invoiceCount" }, { header: "Customer Count", accessorKey: "customerCount" },
  ]

  const accountColumns: ColumnDef<typeof accounts[number]>[] = [
    { header: "Customer Name", accessorKey: "name", cell: ({ row }) => <Link className="table-link" to={"/customers/" + row.original.id}>{row.original.name}</Link> },
    moneyColumn(amount, "Total " + amountLabels[amount]),
    { header: "Invoice Count", accessorKey: "invoiceCount" },
    { header: "Last Purchase Date", accessorKey: "last", cell: ({ row }) => date(row.original.last) },
    ...months.map((month, index): ColumnDef<typeof accounts[number]> => ({
      id: month.key, header: month.short + " " + month.key.slice(2, 4),
      accessorFn: row => row.months[index][amount], cell: ({ getValue }) => inr(Number(getValue())),
    })),
  ]

  const groupColumns: ColumnDef<typeof groups[number]>[] = [
    { header: "Customer Group", accessorKey: "group", cell: ({ row }) => <strong>{row.original.group}</strong> },
    moneyColumn(amount, amountLabels[amount] + " Amount"),
    { header: "Share of Sales", accessorFn: row => totals[amount] ? row[amount] / totals[amount] : 0,
      cell: ({ getValue }) => (Number(getValue()) * 100).toFixed(1) + "%" },
    { header: "Invoice Count", accessorKey: "invoiceCount" }, { header: "Customer Count", accessorKey: "customerCount" },
  ]

  function exportCsv() {
    if (tab === "monthly") downloadCsv("ob-monthly-sales.csv", [
      ["Month", "Gross Amount (INR)", "GST Amount (INR)", "Net Amount (INR)", "Invoice Count", "Customer Count"],
      ...months.map(row => [row.label, row.gross / 100, row.gst / 100, row.net / 100, row.invoiceCount, row.customerCount]),
      ["Total", totals.gross / 100, totals.gst / 100, totals.net / 100, totals.invoiceCount, totals.customerCount],
    ])
    if (tab === "customers") downloadCsv("ob-customer-sales.csv", [
      ["Customer Name", "Total " + amountLabels[amount] + " (INR)", "Invoice Count", "Last Purchase Date", ...months.map(month => month.label + " (INR)")],
      ...accounts.map(row => [row.name, row[amount] / 100, row.invoiceCount, date(row.last), ...row.months.map(month => month[amount] / 100)]),
      ["Total", totals[amount] / 100, totals.invoiceCount, "", ...months.map(month => month[amount] / 100)],
    ])
    if (tab === "groups") downloadCsv("ob-group-sales.csv", [
      ["Customer Group", amountLabels[amount] + " Amount (INR)", "Share (%)", "Invoice Count", "Customer Count"],
      ...groups.map(row => [row.group, row[amount] / 100, totals[amount] ? (row[amount] / totals[amount] * 100).toFixed(2) : 0, row.invoiceCount, row.customerCount]),
      ["Total", totals[amount] / 100, totals[amount] ? 100 : 0, totals.invoiceCount, totals.customerCount],
    ])
    if (tab === "invoices") downloadCsv("ob-invoice-register.csv", [
      ["Bill No", "Bill Date", "Customer", "City", "Gross Amount (INR)", "GST Amount (INR)", "Net Amount (INR)"],
      ...invoices.map(({ source }) => {
        const values = calculateAmounts(source)
        return [source.billNo, date(source.billDate), source.partyName, source.cityName, values.gross / 100, values.gst / 100, values.net / 100]
      }),
    ])
  }

  return <>
    <PageHeader title="Sales Analysis" description="Analyse sales by month, customer, group or individual invoice."
      actions={<Button onClick={exportCsv} disabled={!invoices.length}><Download /> Export CSV</Button>} />
    <section className="filter-panel report-filters" aria-label="Sales report filters">
      <PeriodFilter />
      <div className="secondary-filters">
        <Field label="Customer"><SearchField value={search} onChange={setSearch} /></Field>
        <Field label="Customer group"><Select value={group} onChange={e => setGroup(e.target.value)}><option value="">All groups</option>
          {GROUPS.map(item => <option key={item}>{item}</option>)}</Select></Field>
        <Field label="Amount type"><Select value={amount} onChange={e => setAmountOverride(e.target.value as AmountType)}>
          <option value="gross">Gross</option><option value="gst">GST</option><option value="net">Net</option>
        </Select></Field>
      </div>
    </section>

    <section className="panel report-panel">
      <Tabs value={tab} onValueChange={value => setParams({ tab: value }, { replace: true })}>
        <div className="tabs-heading"><TabsList variant="line" aria-label="Sales views">{views.map(([key, label]) =>
          <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}</TabsList></div>
        <div className="report-total"><span>{totals.invoiceCount} invoices · {totals.customerCount} customers</span>
          <span>{amountLabels[amount]} amount <strong>{inr(totals[amount])}</strong></span></div>
        <TabsContent value="monthly">
          <DataTable caption="Monthly sales" data={monthRows} columns={monthlyColumns} pageSize={12}
            footer={<tr><th scope="row">Total</th><td>{inr(totals.gross)}</td><td>{inr(totals.gst)}</td><td>{inr(totals.net)}</td><td>{totals.invoiceCount}</td><td>{totals.customerCount}</td></tr>} />
        </TabsContent>
        <TabsContent value="customers">
          <DataTable caption="Customer-wise sales" data={accounts} columns={accountColumns}
            footer={<tr><th scope="row">Total</th><td>{inr(totals[amount])}</td><td>{totals.invoiceCount}</td><td>—</td>
              {months.map(month => <td key={month.key}>{inr(month[amount])}</td>)}</tr>} />
        </TabsContent>
        <TabsContent value="groups">
          <DataTable caption="Group-wise sales" data={groupRows} columns={groupColumns}
            footer={<tr><th scope="row">Total</th><td>{inr(totals[amount])}</td><td>{totals[amount] ? "100%" : "0%"}</td><td>{totals.invoiceCount}</td><td>{totals.customerCount}</td></tr>} />
        </TabsContent>
        <TabsContent value="invoices"><InvoiceTable invoices={invoices} amount={amount} /></TabsContent>
      </Tabs>
    </section>
  </>
}
