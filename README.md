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
2. Open **Sales Analysis** for invoice-based reports and **Product Analysis** for item, category and customer purchasing views. Export filtered product sales from **Product-wise Analysis**.
3. In **Customer Analysis**, open **Asterfen Trading**. Its overall account is active, and its purchase activity identifies overdue stationery separately.
4. Open **Follow-up Report** to see the reasons together. Use **Update Follow-up** to record a response or schedule a callback.
5. In **Import Data**, simulate and confirm **Invoice Report** to add three fictional invoices. Then simulate and confirm **Partywise/Itemwise Detail Report** to link nine fictional item lines to those invoices.
6. In **Settings**, change display preferences or use **Reset demo data** to restore the original records.

## Checks

```sh
npm test
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite starts Vite on port 5173 or uses the server already running there. To use installed Microsoft Edge in PowerShell, set `$env:PLAYWRIGHT_CHANNEL = 'msedge'` before `npm run test:e2e`. Run `npm run preview` to preview the production build.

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

## Demo scope

File selection and drag-and-drop check the workbook extension. Each report previews a separate built-in sample. A repeated confirmation skips recognized source rows, while legitimate repeated product lines retain their original quantities and amounts. Authentication, live accounting integration and PocketBase deployment are outside this demo.

Records are shared by all pages within the same browser and origin. The repository upgrades version one data in place on the next save. The sample has confirmed coverage through 7 December 2026, and individual simulated imports add purchase evidence without extending complete coverage. A callback uses the current Kolkata day. Inactivity measures only the covered period.

- [Architecture](docs/architecture.md)
- [Business rules](docs/business-rules.md)
- [Proposed PocketBase collections](docs/database-design.md)
