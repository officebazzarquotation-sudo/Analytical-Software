import { useState } from "react"
import { CalendarDays, ChevronDown, RotateCcw } from "lucide-react"
import { useDemo } from "@/app/demo-provider"
import { defaultPeriod, fyLabel, monthInfo, monthKeys, periodBounds } from "@/domain/dates"
import { availableYears } from "@/domain/financial/reporting"
import { Field, Select } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export function PeriodFilter({ compact = false, resetLabel = "Clear dates", hideReset = false }: { compact?: boolean; resetLabel?: string; hideReset?: boolean }) {
  const { state, date, period, setPeriod } = useDemo()
  const [rangeOpen, setRangeOpen] = useState(false)
  const [range, setRange] = useState({ from: "", to: "" })
  const [error, setError] = useState("")
  const fiscal = periodBounds(defaultPeriod(period.year))
  const months = monthKeys(fiscal.from, fiscal.to).map(monthInfo)
  const years = availableYears(state.invoices, state.settings.financialYear)

  return <div className={"period-filter" + (compact ? " compact" : "")}>
    <Field label="Financial year">
      <Select value={period.year} onChange={e => setPeriod(defaultPeriod(Number(e.target.value)))}>
        {years.map(year => <option key={year} value={year}>{fyLabel(year)}</option>)}
      </Select>
    </Field>
    <Field label="Month">
      <Select value={period.month} onChange={e => setPeriod({ ...period, month: e.target.value, from: "", to: "" })}>
        <option value="">All months</option>
        {months.map(month => <option key={month.key} value={month.key}>{month.label}</option>)}
      </Select>
    </Field>
    <div className="field range-field">
      <span>Custom date range</span>
      <Popover open={rangeOpen} onOpenChange={open => {
        setRangeOpen(open)
        if (open) {
          setRange({ from: period.from, to: period.to })
          setError("")
        }
      }}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="range-trigger" aria-label="Custom date range">
            <CalendarDays />{period.from || period.to ? date(period.from || fiscal.from) + " – " + date(period.to || fiscal.to) : "Select dates"}<ChevronDown className="ml-auto" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="range-popover">
          <form className="form-grid" onSubmit={e => {
            e.preventDefault()
            if (range.from && range.to && range.from > range.to) {
              setError("Start date must be on or before the end date.")
              return
            }
            setPeriod({ ...period, ...range, month: range.from || range.to ? "" : period.month })
            setRangeOpen(false)
          }}>
            <Field label="Start date"><input className="control" type="date" min={fiscal.from} max={fiscal.to} value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /></Field>
            <Field label="End date"><input className="control" type="date" min={fiscal.from} max={fiscal.to} value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></Field>
            {error && <p className="field-error" role="alert">{error}</p>}
            <Button type="submit">Apply date range</Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
    {!hideReset && (period.month || period.from || period.to || period.year !== state.settings.financialYear) &&
      <Button variant="ghost" className="filter-reset" onClick={() => setPeriod(defaultPeriod(state.settings.financialYear))}><RotateCcw /> {resetLabel}</Button>}
  </div>
}
