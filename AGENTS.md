# OB Analytical Software project guidance

- Keep this a frontend demonstration. Miracle Accounting Software is the accounting system of record.
- Treat the parent project's synced sources as read-only. Use only fictional customer, invoice, tax and follow-up records in application code, tests and examples. Keep the Demo Mode label visible. Keep workbook bytes and selected filenames out of persistent storage.
- Keep TypeScript strict and prefer small, reusable components. Keep data access behind the asynchronous repository interface. Derive reports from source invoices. Put date, financial, activity and follow-up rules in the domain modules.
- Store every monetary value as an integer number of paise. Preserve Miracle's raw fields separately. Calculate GST from the sum of State/UT, central and integrated tax, treating blanks as zero. When GST is zero, gross is Bill Amount. Otherwise, gross is GST Assessable Amount. Net is always Bill Amount.
- Derive company sales only from invoices. Derive product value from verified item lines linked to an invoice and product. Preserve decimal quantities, category and purchasing nature independently, and both source bill references and R/I. Demo reconciliation is fixture construction only.
- Use April through March for financial years, Asia/Kolkata for the business day, and en-IN formatting for INR. Default date display is DD/MM/YYYY.
- Follow-up outcomes and purchase activity are independent. Preserve conversations when appending history or resolving a purchase alert.
- Measure inactivity against confirmed coverage for the relevant report. Consolidate customer follow-ups while tracking reason scope and purchase episode independently. Treat purchase windows, sales-decline signals and cross-selling as provisional.
- Keep provisional thresholds in domain logic, and document any changes. Credit notes, cancellations, cess and cash sales need confirmed requirements before adding accounting rules.
- Run `npm test`, `npm run typecheck`, `npm run build` and the browser tests for changes to the relevant workflows.
