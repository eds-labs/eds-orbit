# AP02.7 — Supplier CSV price preparation, approval and application

AP02.7 is partial. Purchasing can preview a local supplier CSV, freeze the exact price changes, require explicit owner approval, and apply the accepted package once. Reusable mapping profiles, supplier-stock freshness, scheduled ingestion, XML and external transports remain separate work. The native Purchasing source price timeline remains authoritative.

## Local CSV contracts

All routes start at `/api/projects/:projectId/purchasing/suppliers/:id`.

| Operation | Contract |
| --- | --- |
| `POST /import-preview` | Read-only identity preview. It accepts explicit supplier SKU and/or GTIN header mapping and uses the existing Purchasing source links and authorized Inventory article matching. Ambiguous, conflicting and duplicate identities have row-specific diagnostics. |
| `POST /import-batches` | A Purchasing price writer prepares the selected file. In addition to identity columns, map net price, currency, purchase unit and ISO effective date. The result is a frozen before/after diff, exact unit ratio, expected source version and opaque package digest. |
| `GET /import-batches` and `GET /import-batches/:batchId` | Price readers can browse supplier-scoped batches and the preserved package, owner decision and application receipt. `GET /import-batches/by-request/:requestId` recovers the first result after an interrupted preparation response. |
| `POST /import-batches/:batchId/decision` | Purchasing owners explicitly approve or reject the supplied package digest. Exactly one terminal decision can be recorded. Its scoped request UUID and payload identity support exact replay. |
| `POST /import-batches/:batchId/apply` | A Purchasing price writer with current Inventory read authority submits the approved package digest and application request UUID. The server returns the immutable receipt with the native price revision IDs. |

The parser uses strict UTF-8 with optional BOM and a comma, semicolon or tab separator. It limits uploads to 128 KiB, 250 data rows, 50 columns and 4096 characters per record. Prices use an exact decimal string with up to six decimal places and either decimal dot or comma. Thousands separators are unsupported. SKU and GTIN cells remain text, including leading zeroes. The server verifies the purchase unit and supported currency and keeps invalid-row responses to row numbers and symbolic issue codes. A bad row prevents the entire package from being prepared. A price with the same effective date, unit ratio, currency and exact value as the current effective revision is unchanged. Unchanged rows are skipped and an all-unchanged file creates no batch.

The native [supplier import view](../../../apps/web/src/modules/purchasing/supplier-import-preview.tsx) keeps identity preview separate from preparation. Its [batch review](../../../apps/web/src/modules/purchasing/supplier-import-batches.tsx) shows saved status, old and new exact prices, and the decision and application history. It recovers a known result from the scoped API after an ambiguous response. Only opaque request IDs are kept in browser session storage. The database keeps the file's fingerprint and mapping provenance plus the commercial diff. Raw CSV bytes and unrelated cells stay out of storage, audit and logs.

## Approval and atomic application

[Preparation and owner decision](../../../apps/api/src/modules/purchasing/supplier-import-batches.ts) are separate operations and leave the price history untouched. The package digest binds the supplier, batch, original file fingerprint, mapping and ordered diff rows. Reads and mutations verify the stored digest. An owner action binds that exact digest to either approval or rejection. The project-scoped approval cannot be replaced by a later contradictory decision.

[Application](../../../apps/api/src/modules/purchasing/supplier-import-apply.ts) uses the same project transaction lock as a manual price change. It rechecks current Purchasing and Inventory authority, verifies the approval and digest, and compares each concrete source, article, version, previous effective price and exact current unit ratio with the prepared snapshot. It uses the existing [price writer](../../../apps/api/src/modules/purchasing/prices.ts) for price revisions, source version changes and audit. All rows and the application receipt commit together. A stale input or failed native write leaves the application unapplied. Restaging is required to approve a different diff after a permanent stale conflict.

A matching application request UUID replays the stored result. A reused key with another batch or digest is a conflict. A fresh key for a closed batch is rejected as already applied, with the original result available from the batch GET. Database uniqueness allows at most one application per batch, and a composite foreign key requires an actual approval for that supplier, project and digest. The batch does not produce Inventory movement, supplier stock observations, financial posting or external calls.

## Data, migration and rollback

[Migration 113](../../../packages/db/prisma/migrations/202612030113_purchasing_import_approval/migration.sql) adds batch, scoped rows and owner decisions. [Migration 114](../../../packages/db/prisma/migrations/202612030114_purchasing_import_application/migration.sql) adds the application receipt. All new tables are append-only for the application role, enforce FORCE RLS, and have supplier/project-scoped references. No backfill is required. Apply schema and grants before application code. A code rollback can hide the new endpoints while retaining import records and native price revisions. When rolling forward, the existing receipts continue to block repeat writes. Keep the approved schema and separate release gates for any production rollout.

The isolated older database was upgraded from 100 to 102 migrations in two steps. Existing price history, drafts, orders, receipt movements and stock kept their fingerprints. Between migrations an approved synthetic batch was recorded, and its original values survived the application migration. The upgrade created neither an application receipt nor a price revision. The older partner, CRM, manufacturer and Sales snapshot probe also passed.

## Requirements

| ID | Current local scope |
| --- | --- |
| LIE-034 | Provider API contract and concrete approved partner integration remain open. |
| LIE-035 | Bounded local CSV preview, audited preparation, approval and native application. |
| LIE-036 | Supplier XML mapping and hardened parser remain open. |
| LIE-037 | Approved SFTP/FTP transport and connection contract remain open. |
| LIE-038 | EDI message profile, mapping and transport remain open. |
| LIE-039 | Manual CSV application works through approval. A scoped scheduler, source feed versioning and provider fetch remain open. |
| LIE-040 | Authoritative supplier stock observations and freshness remain pending. Internal Inventory stock is independent. |
| LIE-041 | Explicit per-file mapping and exact SKU/GTIN match to persisted sources, with validated price fields. Reusable versioned mapping profiles remain open. |
| LIE-042 | Exact price package, owner approval/rejection and transactional, idempotent application. |

## Validation

- [Purchasing HTTP integration](../../../apps/api/tests/purchasing.integration.test.ts) exercises the actual source-price path, scope and roles, input validation, rejected approval, stale inputs, concurrent replay and rollback under a failed native price update.
- [Supplier import Chromium spec](../../../apps/web/tests/supplier-import-preview.spec.ts) runs against the [isolated browser fixture](ap02-browser-fixture.md). It exercises read-only preview, row errors, approval and rejection, history after reopening, and a lost application response. Exact replay returns the original receipt and native price ID, and the price timeline gains one revision. Six combined Purchasing scenarios passed. [Approval at 1440 px](../../evidence/ap02/supplier-price-approval-1440.png), [approval at 390 px](../../evidence/ap02/supplier-price-approval-390.png), [application at 1440 px](../../evidence/ap02/supplier-price-application-1440.png), [application at 390 px](../../evidence/ap02/supplier-price-application-390.png).
- The [progress log](ap02-progress.md) preserves local test commands, outcomes, commits and the follow-up scope.
