# AP02.7 — Supplier data, stock and scheduled imports

AP02.7 is partial. Purchasing can preview a local supplier CSV or XML document, freeze and explicitly approve price changes, and apply the accepted package once. It can also record supplier stock independently of Inventory and schedule scoped, simulated reads of encrypted local supplier files. Live provider connectivity remains separate work. The native Purchasing price timeline and internal Inventory stock retain their own authorities.

## Local document contracts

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

## Local XML profile

The preview and preparation endpoints also accept `{ "xml": "<base64>", "columns": { ... } }`. Preparation uses the existing `requestId` and price-field mapping. XML element names are case-sensitive. The first imported row uses the same ordinal 2 as CSV, and subsequent errors identify the affected ordinal. The same matching, frozen diff, owner decision and atomic application apply to both formats. The digest includes the original XML fingerprint and the versioned XML mapping. Earlier CSV digests keep their original form.

The `supplierData` profile accepts ordered `row` elements with flat named fields. A file can use a UTF-8 BOM and an optional XML 1.0 UTF-8 declaration. The parser accepts plain text and the five predefined XML escapes. It rejects DTDs, custom entities, namespaces, attributes and nested field content without resolving any resource. Limits are 128 KiB, 250 rows, 50 distinct fields and 4096 characters of raw field text per row. Missing fields are empty. Duplicate fields in one row are rejected. Parsing, wrong mapping, identity and price errors contain codes and row ordinals where applicable.

~~~xml
<supplierData>
  <row>
    <sku>000-XML</sku>
    <gtin>0036000291452</gtin>
    <price>12,123456</price>
    <currency>EUR</currency>
    <unit>piece</unit>
    <date>2026-03-01</date>
  </row>
</supplierData>
~~~

## Approval and atomic application

[Preparation and owner decision](../../../apps/api/src/modules/purchasing/supplier-import-batches.ts) are separate operations and leave the price history untouched. The package digest binds the supplier, batch, original file fingerprint, mapping and ordered diff rows. Reads and mutations verify the stored digest. An owner action binds that exact digest to either approval or rejection. The project-scoped approval cannot be replaced by a later contradictory decision.

[Application](../../../apps/api/src/modules/purchasing/supplier-import-apply.ts) uses the same project transaction lock as a manual price change. It rechecks current Purchasing and Inventory authority, verifies the approval and digest, and compares each concrete source, article, version, previous effective price and exact current unit ratio with the prepared snapshot. It uses the existing [price writer](../../../apps/api/src/modules/purchasing/prices.ts) for price revisions, source version changes and audit. All rows and the application receipt commit together. A stale input or failed native write leaves the application unapplied. Restaging is required to approve a different diff after a permanent stale conflict.

A matching application request UUID replays the stored result. A reused key with another batch or digest is a conflict. A fresh key for a closed batch is rejected as already applied, with the original result available from the batch GET. Database uniqueness allows at most one application per batch, and a composite foreign key requires an actual approval for that supplier, project and digest. The price batch does not produce Inventory movement, supplier stock observations, financial posting or external calls.

## External stock and freshness

[Supplier stock](../../../apps/api/src/modules/purchasing/supplier-stock.ts) records the supplier's observed quantity against a scoped existing source. The observer supplies the original report time and authorized purchase unit. The system stores that time separately from the acceptance timestamp and preserves the exact non-negative decimal and unit ratio. A source with no report is missing. A confirmed zero quantity is a real observation. Freshness uses the supplier's time plus the owner-defined age limit, default 1,440 minutes, and is recomputed for the read. The browser refreshes when a displayed observation reaches its expiry.

`GET /stock-observations` returns the latest report or missing status per source, with the server clock, reported age and freshness limit. `PUT /stock-policy` changes the age limit within one minute to seven days. The two operations and scoped recovery routes use the supplier path listed above. External reports use `POST /stock-observations`; exact retries return the saved receipt. A row older than the latest report is identified as outdated and leaves that report intact. A different quantity or unit at the same timestamp rejects the whole batch. A future timestamp is rejected. Inventory quantity, reservations and movement history are unaffected by supplier observations.

## Scheduled local fixture reads

[Supplier feed profiles](../../../apps/api/src/modules/purchasing/supplier-feed-profiles.ts) are versioned owner settings per supplier and feed kind, with a CSV mapping, interval, enabled state and encrypted Purchasing file reference. A stock profile preserves the original observation timestamp from the local source configuration. Both stock and price read CSV through the existing bounded identity-matching rules. Price jobs prepare a proposal through the same staging service; the separate owner decision and native apply remain required. Re-reading unchanged fixture bytes with an identical price mapping does not create another pending proposal.

`GET /feed-profiles` shows scoped availability, versions, due time and the latest native job status. Owners use `PUT /feed-profiles/:kind` to configure the source and `POST /feed-profiles/:kind/run` for one run with a stable request UUID. The [scheduler and job](../../../apps/api/src/modules/purchasing/supplier-feed-job.ts) use the existing project sweep, transactional outbox and BullMQ worker. The scheduler uses one deduplication key per profile version and due slot. A stale profile, missing authority or paused project blocks work. The handler resolves the current actor, eligible modules, matching profile and scoped file before the read and before the write. A native job ID keys the durable ingestion result. The existing bounded retry policy retries transient failures without exposing file or storage details in logs.

The simulated adapter runs with test execution and the native encrypted database file backend. It accepts a project-scoped Purchasing CSV file ID. URLs, remote hosts and provider credentials have no contract in this adapter. A deleted file becomes unavailable without dangling external I/O. The fixture read and job execution are exercised locally; live network integrations are pending provider specification and authorization.

## Data, migration and rollback

[Migration 113](../../../packages/db/prisma/migrations/202612030113_purchasing_import_approval/migration.sql) adds batch, scoped rows and owner decisions. [Migration 114](../../../packages/db/prisma/migrations/202612030114_purchasing_import_application/migration.sql) adds the application receipt. [Migration 115](../../../packages/db/prisma/migrations/202612030115_purchasing_supplier_stock/migration.sql) adds supplier stock policy, receipts and observations. [Migration 116](../../../packages/db/prisma/migrations/202612030116_purchasing_supplier_feed_profiles/migration.sql) adds scoped feed schedules. Imported records and stock observations are append-only for the application role. The stock age and schedule tables permit only targeted updates. The tables enforce FORCE RLS and have supplier/project-scoped references. No backfill is required. Apply schema and grants before application code. A code rollback can hide the new endpoints while retaining import records and native price revisions. When rolling forward, the existing receipts continue to block repeat writes. Keep the approved schema and separate release gates for any production rollout.

The isolated older database was upgraded from 100 to 102 migrations in two steps. Existing price history, drafts, orders, receipt movements and stock kept their fingerprints. Between migrations an approved synthetic batch was recorded, and its original values survived the application migration. The upgrade created neither an application receipt nor a price revision. The second isolated rehearsal upgraded 102 to 104 migrations. It preserved the same previous data and an external zero report saved between the two migrations. The older partner, CRM, manufacturer and Sales snapshot probe also passed.

## Requirements

| ID | Current local scope |
| --- | --- |
| LIE-034 | Provider API contract and concrete approved partner integration remain open. |
| LIE-035 | Bounded local CSV preview, audited preparation, approval and native application. |
| LIE-036 | Bounded local XML v1, mapped preview and price preparation, owner decision and idempotent application. Partner-specific document layouts remain open. |
| LIE-037 | Approved SFTP/FTP transport and connection contract remain open. |
| LIE-038 | EDI message profile, mapping and transport remain open. |
| LIE-039 | The native scheduler and worker prepare price batches from a versioned local encrypted fixture and keep owner approval and apply separate. External transport remains open. |
| LIE-040 | Separate exact supplier observations, owner age limit, explicit missing/stale/fresh status and the scoped local scheduled worker. Live feeds remain open. |
| LIE-041 | Explicit manual and versioned local profile mappings use exact SKU/GTIN matches to persisted sources and validate price fields. Reusable provider mapping contracts remain open. |
| LIE-042 | Exact price package, owner approval/rejection and transactional, idempotent application. |

## Validation

- [XML parser tests](../../../apps/api/tests/supplier-import-xml.test.ts) exercise UTF-8/BOM, leading zeroes, entity and declaration boundaries, and document, row and value limits. The Purchasing HTTP suite verifies exact XML replay, row diagnostics, scope and one native price revision.
- [Purchasing HTTP integration](../../../apps/api/tests/purchasing.integration.test.ts) exercises the actual source-price path, scope and roles, input validation, rejected approval, stale inputs, concurrent replay and rollback under a failed native price update.
- [Supplier import Chromium spec](../../../apps/web/tests/supplier-import-preview.spec.ts) runs against the [isolated browser fixture](ap02-browser-fixture.md). It exercises read-only preview, row errors, approval and rejection, history after reopening, and a lost application response. Exact replay returns the original receipt and native price ID, and the price timeline gains one revision. Six combined Purchasing scenarios passed. [Approval at 1440 px](../../evidence/ap02/supplier-price-approval-1440.png), [approval at 390 px](../../evidence/ap02/supplier-price-approval-390.png), [application at 1440 px](../../evidence/ap02/supplier-price-application-1440.png), [application at 390 px](../../evidence/ap02/supplier-price-application-390.png).
- The [XML import Chromium spec](../../../apps/web/tests/supplier-xml-import.spec.ts) rejects a malformed document, previews a leading-zero GTIN without writing, applies one approved price revision after replay, and checks German mobile and English desktop. [Desktop at 1440 px](../../evidence/ap02/supplier-xml-preview-1440.png), [German at 390 px](../../evidence/ap02/supplier-xml-preview-de-390.png).
- [Supplier stock Chromium spec](../../../apps/web/tests/supplier-stock.spec.ts) covers missing, stale, fresh and zero observations, freshness settings and recovery after a lost response. [Fresh at 1440 px](../../evidence/ap02/supplier-stock-fresh-1440.png), [fresh at 390 px](../../evidence/ap02/supplier-stock-fresh-390.png), [stale at 1440 px](../../evidence/ap02/supplier-stock-stale-1440.png).
- The [supplier feed Chromium spec](../../../apps/web/tests/supplier-feeds.spec.ts) verifies profile setup, scheduling controls and recovery of a single queued retrieval. The [native worker test](../../../apps/worker/tests/purchasing-supplier-feed.integration.test.ts) executes the queued stock and price jobs in BullMQ with Redis. It covers temporary read failure and retry, revoked authority, a replaced version and one prepared price proposal for repeated input. [Queued job at 1440 px](../../evidence/ap02/supplier-feed-queued-1440.png), [queued job at 390 px](../../evidence/ap02/supplier-feed-queued-390.png).
- The [progress log](ap02-progress.md) preserves local test outcomes, commits and the follow-up scope.
