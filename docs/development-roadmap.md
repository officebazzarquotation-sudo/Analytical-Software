# Development roadmap

## Phase 01.15

Follow-up Management combines the daily shortcuts, compact coverage indicator, operational tabs and unified customer drawer. Local data and saved callback history are compatible. The next phases are NeonDB setup, backend integration, account sign-in, enforceable Owner and Staff permissions, migration and testing, then the repository push and Vercel deployment.

## Phase 01.14

The live local workspace supports previewing and reversing attributable imports, protecting overlapping and dependent records, and retaining a deletion audit and recovery backup. Future authenticated APIs must enforce Owner-only import and deletion permissions on the server. Staff permissions remain limited to approved follow-up work.

## Phase 01.13

The live local workspace accepts Miracle XLS and XLSX reports with worksheet selection, validation, explicit confirmation and import history. Validation leaves the workspace untouched. Confirmation checks that the workspace still matches the preview and saves the accepted batch atomically. Confirmed coverage remains independently managed. The [local Excel import rules](business-rules.md#local-excel-import) record the supported formats and review limits.

## Phase 01.12

The local workflow records the employee and communication method on every new interaction. It supports preset staff names, custom names, report filters and Awaiting response. Legacy history remains readable with missing attribution. Communication happens manually in the existing phone, WhatsApp and email applications. Authentication and verified user attribution belong to the future production phase.

## Phase 01.11

The local workflow derives five operational queues and their All view. It adds Quotation sent and Wrong number, keeps conversation history in the existing repository and validates future callback dates. The [business rules](business-rules.md#follow-up-handling) describe the classification and provisional status recommendations.

Earlier imported invoice data has unconfirmed completeness. Confirmed invoice coverage is April–November 2026. Imported April–November item detail remains partial. Resolve source exceptions before treating these periods as complete.

## Future production integration

Keep the code in a private GitHub repository. Store business records in NeonDB PostgreSQL and use a secure backend API for authorization, imports and repository writes. Use Vercel for hosting and deployment. Define access, migration, rollback and retention requirements before connecting production infrastructure. The prior PocketBase collections document is historical.

Enforce Owner import permission and Staff follow-up permissions at the server. Replace file revision checks with database transactions and concurrency controls, and define invoice identity across years and series before changing the local match key. Record committed batches and authorized review outcomes in a durable audit trail. Verify worksheet periods and source reconciliation before adding any automatic coverage advancement.
