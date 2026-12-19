import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { Download, RotateCcw } from "lucide-react"
import { useSearchParams } from "react-router-dom"
import { useDemo } from "@/app/demo-provider"
import { Field, PageHeader, SearchField, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { DataFreshness } from "@/components/data-freshness"
import { GroupContribution, SalesTrend } from "@/components/charts/sales-charts"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PeriodFilter } from "@/components/filters/period-filter"
import { InvoiceTable } from "@/components/tables/invoice-table"
import { defaultPeriod, kolkataDate } from "@/domain/dates"
import { amountLabels, inr } from "@/domain/financial/invoices"
import { GROUPS, type AmountType } from "@/domain/types"
import { recordedAmount, salesAnalysis, type ComparisonMode, type SalesAnalysis } from "@/services/sales-analysis"
import { amountKeys, CustomerSalesTable, GroupSalesTables, MonthlySalesTable } from "./sales-tables"
import { exportSales } from "./sales-export"

const views = [
  ["monthly", "Monthly Sales"], ["customers", "Customer-wise Sales"], ["groups", "Group-wise Sales"], ["invoices", "Invoice Register"],
] as const

export function SalesReport() {
  const { state, period, setPeriod, date, today } = useDemo()
  const [params, setParams] = useSearchParams()
  const latestParams = useRef(params)
  useLayoutEffect(() => { latestParams.current = params }, [params])
  const tab = views.find(([key]) => key === params.get("tab"))?.[0] ?? "monthly"
  const group = GROUPS.find(key => key === params.get("group")) ?? ""
  const [customer, setCustomer] = useState("")
  const [reference, setReference] = useState("")
  const [amountOverride, setAmountOverride] = useState<AmountType>()
  const amount = amountOverride ?? state.settings.amountType ?? "gross"
  const [monthlyComparison, setMonthlyComparison] = useState<ComparisonMode>("none")
  const [compareCustomers, setCompareCustomers] = useState(false)
  const report = useMemo(() => salesAnalysis(state, period, today, {
    customer, group, amount, reference: tab === "invoices" ? reference : "",
    monthlyComparison: tab === "monthly" ? monthlyComparison : "none",
    compareCustomers: tab === "customers" && compareCustomers,
  }), [state, period, today, customer, group, amount, reference, tab, monthlyComparison, compareCustomers])
  const { totals, range, coverage } = report
  const exportComparison = tab === "monthly" ? monthlyComparison !== "none" : tab === "customers" && compareCustomers
  const latestInvoiceImport = state.imports.find(entry => entry.reportType === "invoice")

  function updateReport(changes: { tab?: string; group?: string }) {
    const next = new URLSearchParams(latestParams.current)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    latestParams.current = next
    setParams(next, { replace: true })
  }

  function clearFilters() {
    setPeriod(defaultPeriod(state.settings.financialYear))
    setCustomer("")
    setReference("")
    setAmountOverride(undefined)
    setMonthlyComparison("none")
    setCompareCustomers(false)
    updateReport({ group: "" })
  }

  function openMonth(month: SalesAnalysis["months"][number]) {
    const fullMonth = month.slice.from === month.calendar.from && month.slice.to === month.calendar.to
    setPeriod({ ...period, month: fullMonth ? month.key : "", from: fullMonth ? "" : month.slice.from, to: fullMonth ? "" : month.slice.to })
    setReference("")
    updateReport({ tab: "invoices" })
  }

  const chart = report.months.map(month => ({
    ...month, coverageNote: month.coverage === "Complete" ? undefined : month.coverage + " coverage",
    gross: recordedAmount(month.gross, month.coverage, month.invoiceCount),
    gst: recordedAmount(month.gst, month.coverage, month.invoiceCount),
    net: recordedAmount(month.net, month.coverage, month.invoiceCount),
  }))
  const hasTotals = coverage === "Complete" || totals.invoiceCount > 0
  const metrics = [
    ...amountKeys.map((key, i) => ({ label: ["Gross Sales", "GST Amount", "Net Sales"][i], value: hasTotals ? inr(totals[key]) : "—", key })),
    { label: "Total Invoices", value: hasTotals ? totals.invoiceCount.toLocaleString("en-IN") : "—", key: "invoiceCount" },
    { label: "Unique Customers", value: hasTotals ? totals.customerCount.toLocaleString("en-IN") : "—", key: "customerCount" },
  ]

  return <div className="sales-analysis">
    <PageHeader title="Sales Analysis" description="Analyse sales performance by month, customer, customer group and invoice."
      actions={<Button onClick={() => exportSales(report, tab, amount, date, exportComparison)}
        disabled={tab === "invoices" && !totals.invoiceCount}><Download /> Export CSV</Button>} />
    <DataFreshness scope="invoice" />
    <section className="filter-panel report-filters" aria-label="Sales report filters">
      <div className="sales-period">
        <PeriodFilter hideReset />
        <p className="sales-note">Reporting period <strong>{date(range.from)} – {date(range.to)}</strong></p>
      </div>
      <div className="secondary-filters">
        <Field label="Customer"><SearchField value={customer} onChange={setCustomer} /></Field>
        <Field label="Customer group"><Select value={group} onChange={e => updateReport({ group: e.target.value })}>
          <option value="">All groups</option>{GROUPS.map(item => <option key={item}>{item}</option>)}
        </Select></Field>
        <Field label="Amount type"><Select value={amount} onChange={e => setAmountOverride(e.target.value as AmountType)}>
          <option value="gross">Gross Amount</option><option value="gst">GST Amount</option><option value="net">Net Amount</option>
        </Select></Field>
        {tab === "monthly" && <Field label="Monthly comparison"><Select value={monthlyComparison} onChange={e => setMonthlyComparison(e.target.value as ComparisonMode)}>
          <option value="none">No Comparison</option><option value="month">Previous Month</option>
          <option value="year">Previous Financial Year</option>
        </Select></Field>}
        {tab === "customers" && <Field label="Customer comparison"><Select value={compareCustomers ? "year" : "none"} onChange={e => setCompareCustomers(e.target.value === "year")}>
          <option value="none">No Comparison</option><option value="year">Previous Financial Year</option>
        </Select></Field>}
        {tab === "invoices" && <Field label="Bill or PO number"><SearchField label="Search bill or PO number" value={reference} onChange={setReference} /></Field>}
        <Button type="button" variant="ghost" onClick={clearFilters}><RotateCcw /> Clear Filters</Button>
      </div>
      <div className="sales-coverage-note sales-note">
        <span>{coverage === "Complete" ? "Complete coverage for selected dates." : coverage === "Partial"
          ? "Partial coverage. Amounts show recorded invoices only." : coverage === "Future"
            ? "Future period. No confirmed figures are available." : "Coverage is unavailable for selected dates."}</span>
        <span>Latest successful invoice import: {latestInvoiceImport ? date(kolkataDate(new Date(latestInvoiceImport.importedAt))) : "None recorded"}</span>
      </div>
    </section>

    <dl className="sales-summary" aria-label="Filtered sales summary">{metrics.map(metric => <div key={metric.key} className="metric">
      <dt>{metric.label}</dt><dd className="metric-number" data-sales-metric={metric.key}>{metric.value}</dd>
    </div>)}</dl>

    <section className="panel report-panel">
      <Tabs value={tab} onValueChange={value => updateReport({ tab: value })}>
        <div className="tabs-heading"><TabsList variant="line" aria-label="Sales views">{views.map(([key, label]) =>
          <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}</TabsList></div>
        <div className="report-total"><span>{totals.invoiceCount} invoices · {totals.customerCount} customers</span>
          <span>{amountLabels[amount]} amount <strong>{hasTotals ? inr(totals[amount]) : "—"}</strong></span></div>
        <TabsContent value="monthly">
          <MonthlySalesTable report={report} amount={amount} compare={monthlyComparison !== "none"} onMonth={openMonth} />
          <div className="sales-subheading"><h2>Monthly Sales Trend</h2></div>
          {chart.some(month => month[amount] !== null)
            ? <SalesTrend months={chart} amount={amount} showCoverage />
            : <p className="sales-note sales-chart-note">No confirmed or recorded figures to plot for the selected dates.</p>}
        </TabsContent>
        <TabsContent value="customers">
          <p className="sales-note sales-chart-note">A dash indicates unavailable data. Last purchase uses all invoice history through the business day.</p>
          <CustomerSalesTable report={report} amount={amount} compare={compareCustomers} />
        </TabsContent>
        <TabsContent value="groups">
          <GroupSalesTables report={report} amount={amount} onGroup={nextGroup => updateReport({ tab: "customers", group: nextGroup })}
            exportMatrix={() => exportSales(report, "groups", amount, date, false, true)} />
          {totals[amount] > 0 && report.groups.every(row => row[amount] >= 0) && <div className="sales-group-chart">
            <div className="sales-subheading"><h2>{amountLabels[amount]} Sales Contribution</h2></div>
            <GroupContribution groups={report.groups} amount={amount} />
          </div>}
        </TabsContent>
        <TabsContent value="invoices"><InvoiceTable invoices={report.invoices} amount={amount} register /></TabsContent>
      </Tabs>
    </section>
  </div>
}
