import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts"
import { Link, useNavigate } from "react-router-dom"
import { chartInr, inr } from "@/domain/financial/invoices"
import { amountLabels } from "@/domain/financial/invoices"
import type { groupSales, monthlySales } from "@/domain/financial/reporting"
import type { AmountType } from "@/domain/types"
import { Empty } from "@/components/common"

type Months = ReturnType<typeof monthlySales>
const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"]
const axis = { fill: "var(--muted-foreground)", fontSize: 11 }
const tooltipStyle = {
  background: "var(--card)", color: "var(--foreground)", border: "1px solid var(--border)", borderRadius: 8,
  fontSize: 12, boxShadow: "0 6px 16px #0f172a12",
}

type SalesPoint = Omit<Months[number], AmountType> & Record<AmountType, number | null> & { coverageNote?: string }

export function SalesTrend({ months, amount, label = "Monthly sales trend", showCoverage = false }: {
  months: SalesPoint[]; amount: AmountType; label?: string; showCoverage?: boolean
}) {
  if (!showCoverage && !months.some(month => month.invoiceCount)) return <Empty title="No invoices in this period" detail="Choose a different reporting period to see a trend." />
  return <div className="chart-frame trend-chart" role="group" aria-label={label + ", " + amountLabels[amount] + " amounts in INR"}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 350, height: 240 }}>
      <AreaChart data={months} margin={{ left: 0, right: 12, top: 12, bottom: 0 }}>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="4 4" />
        <XAxis dataKey="short" tick={axis} tickLine={false} axisLine={false} tickMargin={11} minTickGap={14} />
        <YAxis tickFormatter={chartInr} tick={axis} tickLine={false} axisLine={false} width={58} />
        <Tooltip contentStyle={tooltipStyle} formatter={value => [inr(Number(value)), amountLabels[amount] + " sales"]}
          labelFormatter={(_, items) => {
            const point = items[0]?.payload as SalesPoint | undefined
            return point?.coverageNote ? point.label + " · " + point.coverageNote : point?.label ?? ""
          }} />
        <Area type="monotone" dataKey={amount} stroke={colors[0]} strokeWidth={2.5}
          dot={months.length === 1 || showCoverage ? { r: showCoverage ? 3 : 4, fill: colors[0] } : false}
          activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--card)", fill: colors[0] }}
          fill={colors[0]} fillOpacity={0.095} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  </div>
}

export function MonthComparison({ months }: { months: Months }) {
  if (!months.some(month => month.invoiceCount)) return <Empty title="No invoices to compare" detail="Choose a different reporting period." />
  return <div className="comparison-body">
    <div className="comparison-legend"><span><i />Gross sales</span><span><i />Net sales</span></div>
    <div className="chart-frame comparison-chart" role="group" aria-label="Gross and net sales compared month by month">
      <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 340, height: 225 }}>
        <BarChart data={months} barGap={3} margin={{ top: 12, right: 12 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="4 4" />
          <XAxis dataKey="short" tick={axis} tickLine={false} axisLine={false} tickMargin={10} minTickGap={12} />
          <YAxis width={58} tickFormatter={chartInr} tick={axis} tickLine={false} axisLine={false} />
          <Tooltip contentStyle={tooltipStyle} formatter={value => inr(Number(value))} cursor={{ fill: "var(--accent)" }}
            labelFormatter={(_, items) => items[0]?.payload?.label ?? ""} />
          <Bar name="Gross sales" dataKey="gross" fill={colors[2]} maxBarSize={24} radius={[3, 3, 0, 0]} isAnimationActive={false} />
          <Bar name="Net sales" dataKey="net" fill={colors[0]} maxBarSize={24} radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  </div>
}

export function GroupContribution({ groups, amount }: { groups: ReturnType<typeof groupSales>; amount: AmountType }) {
  return <ContributionChart entries={groups.map(group => ({ name: group.group, value: group[amount] }))}
    label="Share of sales by customer group" amountLabel={amountLabels[amount] + " sales"} />
}

export function ContributionChart({ entries, label, amountLabel }: {
  entries: { name: string; value: number; to?: string }[]; label: string; amountLabel: string
}) {
  const total = entries.reduce((sum, entry) => sum + entry.value, 0)
  if (!total) return <Empty title="No sales to display" detail="Group shares appear when the selected amount is greater than zero." />
  return <div className="group-body">
    <div className="donut-frame" role="group" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 180, height: 150 }}>
        <PieChart>
          <Pie data={entries} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="91%"
            startAngle={90} endAngle={-270} stroke="var(--card)" strokeWidth={2} isAnimationActive={false}>
            {entries.map((entry, index) => <Cell key={entry.name} fill={colors[index % colors.length]} />)}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} formatter={value => inr(Number(value))} />
        </PieChart>
      </ResponsiveContainer>
      <div className="donut-label"><strong title={inr(total)}>{chartInr(total)}</strong><span>{amountLabel}</span></div>
    </div>
    <ul className="group-legend">
      {entries.map((entry, index) => <li key={entry.name} title={inr(entry.value)}>
        <span className="legend-key"><i style={{ background: colors[index % colors.length] }} />{entry.to ?
          <Link className="table-link" to={entry.to}>{entry.name}</Link> : entry.name}</span>
        <span className="legend-amount">{inr(entry.value)}</span>
        <strong>{Math.round(entry.value / total * 100)}%</strong>
      </li>)}
    </ul>
  </div>
}

export function MetricTrend({ data, series, label, money = false, className }: {
  data: { short: string; label: string; coverageNote?: string; [key: string]: string | number | null | undefined }[]
  series: { key: string; name: string; color?: string }[]; label: string; money?: boolean; className?: string
}) {
  if (!data.some(point => series.some(item => typeof point[item.key] === "number" && point[item.key] !== 0))) {
    return <Empty title={data.some(point => point.coverageNote) ? "No recorded sales to display" : "No purchases in this period"} />
  }
  return <div className={["chart-frame trend-chart", className].filter(Boolean).join(" ")} role="group" aria-label={label}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 350, height: 240 }}>
      <LineChart data={data} margin={{ left: 0, right: 20, top: 12, bottom: 8 }}>
        <CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="4 4" />
        <XAxis dataKey="short" tick={axis} tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis tick={axis} tickFormatter={money ? chartInr : undefined} tickLine={false} axisLine={false} width={58} />
        <Tooltip contentStyle={tooltipStyle} formatter={value => money ? inr(Number(value)) : Number(value).toLocaleString("en-IN")}
          labelFormatter={(_, items) => {
            const point = items[0]?.payload
            return point?.coverageNote ? point.label + " · " + point.coverageNote : point?.label ?? ""
          }} />
        {series.length > 1 && <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />}
        {series.map((item, index) => {
          const stroke = item.color ?? colors[index % colors.length]
          return <Line key={item.key} type="monotone" dataKey={item.key} name={item.name} stroke={stroke}
            strokeDasharray={!item.color && index >= colors.length ? "5 4" : undefined} strokeWidth={2}
            dot={data.length === 1 ? { r: 3, fill: stroke } : false}
            activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)", fill: stroke }}
            isAnimationActive={false} />
        })}
      </LineChart>
    </ResponsiveContainer>
  </div>
}

export interface ProductConcentrationPoint {
  id: string
  name: string
  category: string
  value: number
  customers: number
  occasions: number
  to: string
}

function concentrationColor(customers: number) {
  if (customers <= 2) return "#fb7185" // High concentration risk
  if (customers <= 5) return "#fbbf24" // Moderate concentration
  return "#34d399" // Broad repeat demand
}

export function ProductConcentrationChart({ entries, label = "Top products revenue versus customer count" }: {
  entries: ProductConcentrationPoint[]
  label?: string
}) {
  const navigate = useNavigate()
  if (!entries.length) {
    return <Empty title="No product sales to display" detail="Choose a different reporting period or clear filters." />
  }
  return <div className="concentration-body">
    <div className="chart-frame concentration-chart" role="group" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 350, height: 250 }}>
        <ScatterChart margin={{ left: 4, right: 18, top: 14, bottom: 12 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="4 4" />
          <XAxis
            type="number"
            dataKey="customers"
            name="Customers"
            allowDecimals={false}
            tick={axis}
            tickLine={false}
            axisLine={false}
            domain={[0, (max: number) => Math.max(4, Math.ceil(max * 1.12))]}
            label={{ value: "Unique customers", position: "insideBottom", offset: -6, fill: "var(--muted-foreground)", fontSize: 11 }}
          />
          <YAxis
            type="number"
            dataKey="value"
            name="Sales value"
            tickFormatter={chartInr}
            tick={axis}
            tickLine={false}
            axisLine={false}
            width={62}
          />
          <ZAxis type="number" dataKey="occasions" range={[70, 260]} name="Purchase occasions" />
          <Tooltip
            cursor={{ strokeDasharray: "3 3", stroke: "var(--border)" }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null
              const point = payload[0].payload as ProductConcentrationPoint
              const avgPerCustomer = point.customers > 0 ? Math.round(point.value / point.customers) : point.value
              const riskLabel = point.customers <= 2 ? "High concentration (1–2 buyers)" : point.customers <= 5 ? "Moderate (3–5 buyers)" : "Broad demand (6+ buyers)"
              return (
                <div className="concentration-tooltip">
                  <strong>{point.name}</strong>
                  <small>{point.category}</small>
                  <div><span>Sales value</span><b>{inr(point.value)}</b></div>
                  <div><span>Customers</span><b>{point.customers}</b></div>
                  <div><span>Occasions</span><b>{point.occasions}</b></div>
                  <div><span>Avg / customer</span><b>{inr(avgPerCustomer)}</b></div>
                  <div className="risk-tag" style={{ color: concentrationColor(point.customers) }}>{riskLabel}</div>
                </div>
              )
            }}
          />
          <Scatter
            data={entries}
            isAnimationActive={false}
            onClick={node => {
              const point = node as unknown as ProductConcentrationPoint | undefined
              if (point?.to) navigate(point.to)
            }}
            style={{ cursor: "pointer" }}
          >
            {entries.map(entry => (
              <Cell
                key={entry.id}
                fill={concentrationColor(entry.customers)}
                fillOpacity={0.86}
                stroke="var(--card)"
                strokeWidth={1.5}
              />
            ))}
          </Scatter>
        </ScatterChart>
      </ResponsiveContainer>
    </div>
    <div className="concentration-legend">
      <span><i style={{ background: "#fb7185" }} />1–2 buyers (risky)</span>
      <span><i style={{ background: "#fbbf24" }} />3–5 buyers</span>
      <span><i style={{ background: "#34d399" }} />6+ buyers (broad demand)</span>
    </div>
  </div>
}
