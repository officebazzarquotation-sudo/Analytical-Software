# Development roadmap

## Phase 01.12

The local workflow records the employee and communication method on every new interaction. It supports preset staff names, custom names, report filters and Awaiting response. Legacy history remains readable with missing attribution. Communication happens manually in the existing phone, WhatsApp and email applications. Authentication and verified user attribution belong to the future production phase.

## Phase 01.11

The local workflow derives five operational queues and their All view. It adds Quotation sent and Wrong number, keeps conversation history in the existing repository and validates future callback dates. The [business rules](business-rules.md#follow-up-handling) describe the classification and provisional status recommendations.

Earlier imported invoice data has unconfirmed completeness. Confirmed invoice coverage is April–November 2026. Imported April–November item detail remains partial. Resolve source exceptions before treating these periods as complete.

## Future production integration

Keep the code in a private GitHub repository. Store business records in NeonDB PostgreSQL and use a secure backend API for authorization, imports and repository writes. Use Vercel for hosting and deployment. Define access, migration, rollback and retention requirements before connecting production infrastructure. The prior PocketBase collections document is historical.
