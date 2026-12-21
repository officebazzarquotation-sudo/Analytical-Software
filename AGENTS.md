# OB Analytical Software project guidance

- Miracle Accounting Software is the accounting system of record. The application runs a local business workspace when configured, with separate fictional fixtures for demo and testing.
- Treat the parent project’s synced sources as read-only. Use fictional customer, invoice, tax and follow-up records in application code, tests and examples. Store business data outside the repository and serve it on loopback only. Label the active mode clearly. Never store workbook bytes or selected filenames in the workspace snapshot.
- Keep TypeScript strict and prefer small, reusable components. Keep data access behind the asynchronous repository interface. Derive reports from source invoices. Put date, financial, activity and follow-up rules in the domain modules.
- Store every monetary value as an integer number of paise. Preserve Miracle's raw fields separately. Calculate GST from the sum of State/UT, central and integrated tax, treating blanks as zero. When GST is zero, gross is Bill Amount. Otherwise, gross is GST Assessable Amount. Net is always Bill Amount.
- Derive company sales only from invoices. Derive product value from verified item lines linked to an invoice and product. Preserve decimal quantities, category and purchasing nature independently, and both source bill references and R/I. Demo reconciliation is fixture construction only.
- Use April through March for financial years, Asia/Kolkata for the business day, and en-IN formatting for INR. Default date display is DD/MM/YYYY.
- Follow-up outcomes and purchase activity are independent. Preserve conversations when appending history or resolving a purchase alert.
- Derive operational follow-up queues from current task evidence and the Kolkata business day. Keep saved response and callback history compatible with older snapshots.
- Require explicit person, communication method and response for each new interaction. Preserve attribution and missing legacy values. Derive stage and next action from the recorded response and selected action. The marketing workspace shows verified non-financial purchase information only. Enforce future Owner and Staff access at the backend.
- The future production stack is a private GitHub repository, NeonDB PostgreSQL, a secure backend API and Vercel. Development and verification use the local repository adapters and isolated fictional data.
- Measure inactivity against confirmed coverage for the relevant report. Consolidate customer follow-ups while tracking reason scope and purchase episode independently. Treat purchase windows, sales-decline signals and cross-selling as provisional.
- Keep provisional thresholds in domain logic, and document any changes. Credit notes, cancellations, cess and cash sales need confirmed requirements before adding accounting rules.
- Run `npm test`, `npm run typecheck`, `npm run build` and the browser tests for changes to the relevant workflows.
