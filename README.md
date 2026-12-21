# OB Analytical Software

An interactive frontend demo for reviewing sales, product performance, customer purchasing patterns and follow-ups. The sample uses 30 fictional customers, roughly 12 months of fictional invoices and 18 products across nine categories. The browser saves product master edits, follow-ups, simulated imports, read notifications and settings locally.

## Start the demo

Use Node.js 20.19+ on the 20.x line, or Node.js 22.12+.

```sh
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Vite prints the selected URL if that port is occupied.

1. Open **Dashboard** to review financial-year totals and the immediate calling list.
2. Open **Sales Analysis** for invoice-based reports and **Product Analysis** for item, category and customer purchasing views. Export all matching rows from Product-wise Analysis, Category-wise Analysis, Purchase Activity, and the customer and transaction tabs of product profiles.
3. In **Customer Analysis**, open **Asterfen Trading**. Compare its active account status with overdue stationery in **Purchase Activity**. Use **Edit Mobile Number** to update contact details without logging a conversation.
4. Open **Follow-up Management** to see daily work, search customers and open the customer workspace. The pencil opens **Record Follow-up**. The same drawer has verified non-financial **Purchase History**, **Conversation History**, and mobile editing. Use **More Filters** for attribution, response and callback dates.
5. In **Import Data**, simulate and confirm **Invoice Report** to add three fictional invoices. Then simulate and confirm **Partywise/Itemwise Detail Report** to link nine fictional item lines to those invoices. Use **Customer Mobile Numbers** for initial contact setup. Existing lists require individual replacement approval.
6. In **Settings**, change display preferences or use **Reset demo data** to restore the original records.

## Phase 01 progress

Phase 01.15 groups daily follow-up work into six shortcuts and six operational tabs. Record an explicit person, method and response, then review the recommended action and destination stage. A callback can be scheduled for today or a later date. See the [follow-up rules](docs/business-rules.md#follow-up-handling).

Phase 01.13 adds **Import New Report** to the live local workspace. Select the Miracle report type and an XLS or XLSX file, choose worksheets, and use **Validate & Preview** before **Confirm Import**. When importing new periods, import the invoices first so the item lines can match them. See the [Excel import rules and storage limits](docs/business-rules.md#local-excel-import).

Phase 01.11 adds To Contact, In Progress, Quotation & Order, Scheduled, Completed and All queues. The editor suggests a next action and status based on the response. The Dashboard and notifications use the same current task classification. Existing local workspace snapshots need no conversion.

Phase 01.02 refined the follow-up layout, contact editing and filters. Phase 01.03 adds six period KPIs, sales charts, customer activity, follow-up queues, and ranked product and category summaries to the Dashboard. Reporting dates are shared with Sales Analysis and Product Analysis. Clearing Dashboard filters restores the preferred financial year.

Phase 01.08 finalized the three simulated Import Data workflows with validation previews, explicit mobile replacement review and persistent import history. Phase 01.07 finalized the Follow-up Management calling workflow and verified callback, history, filter and Dashboard behavior. Phase 01.06 refined the Customer Analysis directory, period sales, profile contact editing, and separate account, category and product activity views. Phase 01.04 refined the four Sales Analysis tabs. Phase 01.05 refined Product Analysis across Overview, Product-wise Analysis, Category-wise Analysis, Purchase Activity, and Product Master. Product profiles cover Overview, Customer-wise Purchases, Monthly Performance, and Transaction History.

The financial rules are confirmed. The five customer display limit and coverage labels are prototype design choices. The demo uses fictional data and simulated imports.

Phase 01.04 refines Sales Analysis with monthly comparisons, sticky customer and total columns, group drill-downs, searchable invoices, verified item details, and period-labelled CSV exports. The fictional invoice history limits comparisons that need a complete prior year.

## Checks

```sh
npm test
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite starts a separate demo-only Vite server on port 5174. The Excel tests also start an isolated server on port 5175 with a temporary fictional workspace. To use installed Microsoft Edge in PowerShell, set `$env:PLAYWRIGHT_CHANNEL = 'msedge'` before `npm run test:e2e`. Run `npm run preview` to preview the production build.

## Project structure

```text
ob-analytical-software/
├── AGENTS.md
├── README.md
├── docs/
│   ├── architecture.md
│   ├── business-rules.md
│   └── database-design.md
├── public/
├── src/
│   ├── app/                 Routes and shared demo state
│   ├── components/          UI, layout, charts, tables and filters
│   ├── data/demo/           Fictional invoice and follow-up fixtures
│   ├── domain/              Dates, money, purchasing and follow-up rules
│   ├── pages/               Reports, product and customer profiles, import and settings
│   ├── repositories/        Repository interface and local adapter
│   ├── services/            Import validation and view selectors
│   └── utils/               CSV downloads
├── tests/                   Unit and browser tests
├── components.json
├── package.json
├── package-lock.json
└── Vite, TypeScript and test configuration
```

## Local business workspace

When configured, the application serves the workspace only on the local computer. The Windows default data file is `%LOCALAPPDATA%\OB Analytical Software\workspace.json`. Server writes replace that file atomically. The file is outside the source repository. The browser removes its obsolete demo snapshot after it successfully opens the local business workspace. Keep an appropriate backup of the workspace file for later use.

`prepare-workspace.py` prepares a new snapshot from customer and invoice workbooks, using a local Python environment with openpyxl. Use a new output path. The script validates unique bill identities and reconciles accepted invoice amounts with the export totals before writing. Only the contact workbook’s PARTY NAME and MOBILE fields are imported. As part of initial setup, invoice customers with no contact match get an account with a blank mobile list. The coverage window comes from the invoice export. Item details require a separate report. `prepare-workspace-items.py` stages a real item report and a local review CSV. It accepts only rows with the verified invoice flag and exact agreement on bill references, party and date. It checks worksheet totals, preserves source coordinates and leaves invoice totals alone. Partial matches remain separate from confirmed item coverage. New products start Unclassified because the source does not supply categories, purchasing nature or units.

Browser tests use their own demo-only server. For other isolated demo verification, use `OB_DEMO_ONLY=1` on a separate port. `OB_WORKSPACE_FILE` can point to a different local snapshot for verification. The local workspace uses no shared user accounts or remote hosting.

## Demo scope

File selection and drag-and-drop check the workbook extension. Each report previews a separate built-in sample. The selected filename and size stay on screen only, and history records the fictional sample filename. A repeated import skips recognized source rows, while legitimate repeated product lines retain their original quantities and amounts. Authentication, live accounting integration and cloud deployment belong to a future phase.

Records are shared by all pages within the same browser and origin. The repository upgrades version one data in place on the next save. The sample has confirmed coverage through 7 December 2026, and individual simulated imports add purchase evidence without extending complete coverage. A callback uses the current Kolkata day. Inactivity measures only the covered period.

- [Architecture](docs/architecture.md)
- [Business rules](docs/business-rules.md)
- [Development roadmap](docs/development-roadmap.md)
