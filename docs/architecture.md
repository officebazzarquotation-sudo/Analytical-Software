# Frontend architecture

The application uses React, Vite and strict TypeScript. React Router provides the Dashboard, Sales Analysis, Product Analysis, Customer Analysis, Follow-up Report, Import Data and Settings. The existing sales and customer routes remain valid. Product profiles use the new product route and the same layout, filters, chart styles and paginated tables.

## Data flow

1. The app provider asks the repository for the shared demo snapshot.
2. The repository restores the versioned snapshot from browser LocalStorage, or creates the original fixture when the storage key is absent.
3. Report selectors filter raw invoices and invoke the same domain functions for financial values, date ranges, purchase activity and follow-up status.
4. An update, simulated import, preference change or notification read writes the next snapshot. The provider publishes it only after a successful write.
5. Dashboard, reports, customer profiles and notifications recalculate from the updated state. The provider also listens for storage updates from other tabs and refreshes the date when the window regains focus.

The `DemoRepository` interface exposes asynchronous load, follow-up, report import, product master, settings and notification methods. The mock repository appends conversations with their relevant purchase reason IDs. It revalidates report previews before committing a batch and checks for changes to a follow-up's purchase date and reasons before saving.

The app shares the reporting period across the dashboard, sales and product views. Company financial summaries read invoice headers. Product analytics join verified item lines with invoice, customer, product and category records. Customer, category and product activity are derived views of those records. Item line IDs retain source batch and row identity. A product master edit updates the connected reports and analytical recommendations.

The existing browser storage key reads version one snapshots and attaches fictional catalogue and baseline product records without replacing invoices, conversations, import history or settings. A normal save persists version two. Imported invoice headers from version one can gain their matching lines through the separate item report. Reset restores the expanded fixture after confirmation.

Coverage dates are recorded per report. Inactivity stops at the covered date. A verified purchase after coverage can clear its own alert. Only explicit evidence of complete report coverage should advance the inactivity clock. Callbacks continue to use the Kolkata calendar day.

## Production integration path

Implement an authenticated PocketBase adapter for the repository interface after the schema and accounting rules are confirmed. Move import validation, invoice idempotency and the follow-up write behind trusted server-side operations. Preserve the source fields and integer-paise values. Use server timestamps and enforce permissions by role. Keep the pure domain functions as the reference for rules and test fixtures.

The PocketBase adapter can start by returning the same view snapshot. That contract can evolve to query date windows and paginated endpoints as real data volume requires. Authentication, account-level permissions and production data retention belong to the production phase.
