# Business rules

## Confirmed invoice calculations

| Measure | Calculation |
| --- | --- |
| GST Amount | State/UT Tax Amount + Central Tax Amount + Integrated Tax Amount. Blank constituent taxes count as zero. |
| Gross Amount if GST is zero | Bill Amount. |
| Gross Amount if GST is nonzero | GST Assessable Amount. |
| Net Amount | Bill Amount. |

Source fields are preserved in each invoice. Domain calculations use integer paise. INR displays use en-IN digit grouping with two decimal places. The demo generates fictional source amounts for split state/central GST, integrated GST and zero GST. The reporting calculation reads those fields without deriving a tax rate.

Cess is retained as an input field and excluded from the confirmed GST sum. The eventual financial treatment of cess, credit notes, cancelled invoices and cash sales still needs confirmation.

## Reporting conventions

- The financial year runs from 1 April to 31 March. Date ranges include both endpoints, and the custom range stays within the selected financial year. Picking a month clears the custom range. Applying a custom range clears the month.
- The dashboard counts distinct customers with invoices in the reporting period. The current month's chart point shows month-to-date sales. The KPI deltas compare the last two complete months in a fiscal-year view with sales in both months. Purchase-activity and immediate-call counts are current operational views based on historical invoices.
- Customer lifetime sales and purchase trends show net amounts. Last purchase on the customer sales report shows the latest historical purchase. Sales amounts, monthly breakdown and invoice counts respect the selected sales filters.
- Alphabetical groups use the first trimmed character of the customer name. Names outside A through Z are grouped under Other. Dates default to DD/MM/YYYY and the business day follows Asia/Kolkata.

## Provisional purchase behaviour

- Count distinct purchase dates up to the business day. Measure days since purchase and overdue only through confirmed coverage for the relevant report. Require at least three dates before estimating a cycle.
- Use the median of consecutive purchase intervals. Round a half day to the next whole day. Expected purchase equals the last purchase plus that interval. Exact-day expectations are still active.
- **Active** means today is on or before the expected date. **Inactive** means at least one day overdue. **Lapsed** means the customer is overdue by more than one full estimated cycle. **Insufficient data** means there is no prediction.
- An active customer is approaching the expected purchase date within the smaller of seven days or one quarter of the cycle rounded up. The independent inactivity filter compares the last purchase date to the same Kolkata calendar day one to six months earlier, clamped to the end of that month.

## Product and category analysis

- Product Sales Value sums matched item amounts. Overall sales and GST use invoice headers only. Categories sum values and distinct customers or customer purchase dates. Quantities stay within one product and its own unit. The fixture rounds the separate rate to paise and uses the stored line amount as the source of value.
- For the demo, seeded and fully linked invoices reconcile to invoice gross by construction. A simulated Invoice Report batch can be temporarily awaiting its details. The accounting relationship between actual Miracle gross and Product Amount awaits confirmation.
- The repeat product count includes distinct sold products with at least one customer buying on two or more dates within the selected period. Purchase occasions are distinct customer and bill-date pairs. Multiple lines, invoices on the same day and unconfirmed PO fields do not create extra cycle intervals.
- The purchase activity view shows flexible timing at customer, category and product levels. The existing account status retains its overall invoice-cycle thresholds. For a recurring scope, use up to the latest eight intervals and retain older dates for the purchase history. Use the median as the cycle. Grace days are the larger of 25% of the median or the gap between the 75th percentile and median, rounded up. The window starts at the rounded median minus grace, at least one day after the last purchase, and ends at the median plus grace. Suppress a window if the grace reaches the median and the interval interquartile range exceeds it. A category can use only its recurring basket when it has enough recurring evidence.
- Requirement, durable and replacement items have no predicted replenishment date. Suggest a relationship review after three dates when inactivity exceeds both 120 days and twice the median. Purchases with compatible printers may suggest asking about cartridges or refills when neither has been bought. Categories with no history show possible opportunities on the customer profile.
- A sales decline of at least 25% qualifies in the product overview. Fiscal-year growth compares the last two complete covered months inside the year. Explicit date views compare equal numbers of days inside verified history. A category follow-up decline compares two 90-day periods and requires at least two purchase occasions in the earlier period.
- Both sample reports have confirmed coverage through 7 December 2026. Partial imports do not advance complete coverage. A warning appears after 30 uncovered days. Recent verified transactions can resolve their own reasons. Quantities remain available for future analysis without implying stock, consumption or a quantity-adjusted cycle.

## Follow-up handling

- A customer who exceeds the estimated cycle receives an automatic purchase alert. Staff can also manually log a follow-up from a customer profile.
- Each save appends a conversation with the recorded contact date, response, remarks, status and optional next callback. The current entry is the latest saved event for the current purchase date. The last contact shown is the latest recorded contact date.
- Completed conversations and future callbacks leave the immediate queue. A due or overdue callback returns to Pending. The Scheduled tab shows upcoming callbacks. A completed conversation leaves the customer's calculated purchase status intact.
- One customer follow-up groups the account, product, category, decline and opportunity reasons. Completing the conversation closes the current reason episodes while leaving purchase activity independent. Later unrelated purchases leave open scoped reasons in place. An upcoming callback stays scheduled while any of its captured reasons remains active. A qualifying purchase can resolve the related episode and preserves conversation history.
- The in-app panel derives purchase alerts and callback notices from current records. Confirmed simulated imports add a success notice. Read state persists in the browser.

## Simulated import

The Invoice Report sample contains three new fictional invoices, a duplicate and a row with a missing bill number. The item detail sample contains nine lines linked to those three invoices, one recorded source row and one unverified reference. Confirm the Invoice Report before importing its detail lines. Item deduplication uses the synthetic source row identity and retains distinct repeated product lines. Both import paths revalidate on confirmation and keep separate history.

Future parsing needs customer heading detection, customer association for following item rows, and exclusion of report headings and subtotals. Retain original row position, file/run identity, raw Bill No A, raw Bill No C and R/I, plus raw quantity, rate and amount. Product codes, categories and units are not visibly supplied by the report. The meaning of R/I and the relationship between Bill No A and Bill No C require confirmation. Hold unmatched and ambiguous references for review and only publish verified lines. Confirm source matching keys, duplicate rules and reconciliation policy with Miracle users before production.
