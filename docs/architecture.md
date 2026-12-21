# Frontend architecture

The application uses React, Vite and strict TypeScript. React Router provides the Dashboard, Sales Analysis, Product Analysis, Customer Analysis, Follow-up Management, Import Data and Settings. The existing sales and customer routes remain valid. Product profiles use the new product route and the same layout, filters, chart styles and paginated tables.

## Data flow

1. The app provider asks the repository for the shared demo snapshot.
2. The repository restores the versioned snapshot from browser LocalStorage, or creates the original fixture when the storage key is absent.
3. Report selectors filter raw invoices and invoke the same domain functions for financial values, date ranges, purchase activity and follow-up status.
4. An update, simulated import, preference change or notification read writes the next snapshot. The provider publishes it only after a successful write.
5. Dashboard, reports, customer profiles and notifications recalculate from the updated state. The provider also listens for storage updates from other tabs and refreshes the date when the window regains focus.

The `DemoRepository` interface exposes asynchronous load, follow-up, report import, product master, settings and notification methods. The mock repository appends conversations with their relevant purchase reason IDs and uses the editor submission ID to avoid appending a retry twice. Both the Dashboard and Follow-up Management use the same coordinated queue selector. It revalidates report previews before committing a batch and checks for changes to a follow-up’s purchase date and reasons before saving. Invoice, item and contact simulations share one preview and confirmation interface. Each writes accepted changes and an audit summary in one LocalStorage snapshot. Contacts use separate history and cannot change transaction coverage. New optional history fields coexist with older snapshots.

The app shares the reporting period across the dashboard, sales and product views. Company financial summaries read invoice headers. Product analytics join verified item lines with invoice, customer, product and category records. Customer, category and product activity are derived views of those records. Item line IDs retain source batch and row identity. A product master edit updates the connected reports and analytical recommendations. Product profiles reuse the invoice register dialog for verified item transactions. Product reporting combines the separate report cutoffs with a check for invoices without linked items. Product Master supports an Unclassified category fallback through the existing repository and keeps the same storage schema.

The existing browser storage key reads version one snapshots and attaches fictional catalogue and baseline product records without replacing invoices, conversations, import history or settings. A normal save persists version two. Imported invoice headers from version one can gain their matching lines through the separate item report. Reset restores the expanded fixture after confirmation.

Coverage dates are recorded per report. Inactivity stops at the covered date. A verified purchase after coverage can clear its own alert. Only explicit evidence of complete report coverage should advance the inactivity clock. Customer Analysis reuses the Sales Analysis invoice aggregation and narrows the profile by stable customer ID. A dedicated repository method updates the shared mobile numbers without appending a follow-up event or changing the storage schema. Callbacks continue to use the Kolkata calendar day.

## Follow-up Management

The existing /follow-ups route and shared customer overview provide the operational queues, dashboard totals and notifications. The daily shortcuts use task keys and Kolkata dates. Filters run before pagination. The drawer keeps the interaction draft while switching among Record Follow-up, Purchase History and Conversation History. It derives the next action centrally and appends an interaction through the same repository and submission ID. Mobile numbers can be saved separately or with the interaction. The product view projects product, category, dates, quantity and supported cycle estimates from verified item lines. The shared local snapshot remains version-compatible. Future Staff endpoints must apply authorization before selecting and returning data.

## Local workbook import

The live repository sends the workbook to a loopback-only Vite endpoint. A worker reads XLS and XLSX files, and the import planner validates the selected worksheets against a version of the current workspace. The repository checks the same workspace revision on confirmation and atomically replaces the JSON snapshot with the accepted records and history entry. It publishes that committed snapshot through the existing app provider. The reader, planner and file storage remain separate.

## Production integration path

The planned production stack is a private GitHub repository, NeonDB PostgreSQL, a secure authenticated backend API and Vercel hosting. Run import validation, invoice idempotency and follow-up writes on the authenticated backend with transactional persistence. Preserve the source fields and integer-paise values. Use server timestamps and enforce permissions by role. Keep the pure domain functions as the reference for rules and test fixtures.

Phase 01.11 derives operational queues from the latest applicable conversation, open reason IDs and callback date. The report, Dashboard and notifications consume this classification. Existing event records are read as stored, and the repository appends each new attempt without a snapshot or database migration.
