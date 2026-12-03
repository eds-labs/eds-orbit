# AP02 progress

- Branch: `codex/orbit-erp-ap02`.
- Baseline: `61a2e92982f4fe27347eab8d4c47479413c8332c`, fetched `origin/main`, including AP01.7b. The package's AP01.4d reference is an ancestor.
- Worktree: `~/.codex/worktrees/orbit-erp-ap02/EDS-Orbit`.
- Last update: 2026-12-03. See local Git history for durable checkpoints.
- Working authorization: local implementation, synthetic fixtures, local commits. Production, publication and live providers require a separate mandate.

| Task | Status | Evidence and next step |
|---|---|---|
| AP02.1 | partial | [CRM master](ap02-1-partnerstamm.md), commit `e29a850b`. CRM and Inventory audiences isolated. Authorized cross-module defaults and lifecycle open. |
| AP02.2 | partial | [Sales profiles](ap02-2-kundenverwaltung.md), commit `e29a850b`. Customer numbering, groups and common identity verified. Finance/Marketing fields and territorial assignment open. |
| AP02.3 | partial | [Purchasing suppliers](ap02-3-lieferantenverwaltung.md), commit `31bcc7a0`. Independent signed license, profiles and groups. Tax, banking and shared profiles remain open. |
| AP02.4 | partial | [Finance conditions](ap02-4-konditionen.md), commit `8a26c680`. Explicit Sales snapshots verified. Profile defaults, procurement and dispatch conditions remain open. |
| AP02.5 | partial | [Supplier sources](ap02-5-bezugsquellen.md), commit `31bcc7a0`. Scoped source identity, preference and exact revision history. Tiers, quantities and Inventory tab remain open. |
| AP02.6 | verified locally for stock-tracked goods | [Purchase order lifecycle and evidence](ap02-6-beschaffung.md). Approval and receipt `db522ebd`, cancellation `3fec859a`, returns and replacements `67086003`, order workspace `ab140501`. |
| AP02.7 | partial | [Supplier data and scheduling](ap02-7-lieferantendaten.md). Approved CSV/XML price application, external stock observation and freshness, and native scheduled API/SFTP/EDI fixture reads. Concrete provider specifications and live connectivity remain open. |
| AP02.8 | partial | [Sales history projection](ap02-8-partnerakte.md), commit `d5bcff85`. Other source projections remain open. |
| AP02.9 | partial | [Local acceptance report](ap02-final-review.md) and [157-ID matrix](ap02-status-matrix.md). The implemented slices have local evidence. Package-level gates for the remaining features are open. |

## Baseline verification

- `python3 docs/erp/requirements/orbit-erp-ap02/validate_plan.py .` passed. The manifest assigns 157 catalog IDs, once each, across nine tasks in dependency order. This measures plan coverage.
- `pnpm install --frozen-lockfile --offline` passed under Node 24.18.0.
- Fresh PostgreSQL 17/pgvector boot on the AP02-specific loopback database passed additive migrations and real-role grant checks.
- Synthetic AP01.7b upgrade kept CRM/company and manufacturer references, canonical partner and historical Sales offer. The recorded browser flows use the dedicated AP02 fixture.
- Current lint, type, build, isolation, migration and browser evidence is recorded in the [local acceptance report](ap02-final-review.md). AP00 evidence remains explicitly historical.
- Refresh of `origin/main` returned the same baseline. The worktree uses the repository Git history. All implementation and evidence commits stay local.

## Continuation

Read the [start task](orbit-erp-ap02/START-TASK.md), the [implementation plan](ap02-plan.md) and the [local acceptance report](ap02-final-review.md). The local AP02.7 CSV/XML price and stock workflows and simulated API/SFTP/EDI ingestion have reproducible evidence. Continue with partner-specific mappings and approved production transport contracts when the provider specifications and authorization are available. AP02.6 stock workflows can be exercised with the [synthetic browser fixture](ap02-browser-fixture.md). Keep non-stock acceptance, regulated transport extensions and financial posting with their respective owner contracts. Re-run the manifest validator and recheck Main before the next migration.

### AP02.6 continuation checkpoint — 2026-12-03

The complete regression gate ran first on unchanged application source at `98e5e017` using Node 24.18.0, isolated PostgreSQL and Redis and all four standard Vitest shards. Across 781 files, 8,757 tests passed, nine were skipped and none failed. Each shard exited 0. Logs and revision are in `.runtime/ap02/ap026-baseline/`. The suite wrote a generated evaluation report, which was restored after the run. The previously recorded interrupted implementation-era regression is historical.

Implementation `db522ebd` completes the requested approval and normal receipt slice. The order number and destination are frozen. Purchasing checks exact remaining quantities in the project transaction and Inventory owns the corresponding physical movements. The receipt and movements commit together. The same request can be recovered after a lost response.

- Post-change checks passed with 127 Vitest tests across 11 files, including the access and RLS matrices, Purchasing, Inventory, Sales and Customer Shipping. The adjacent regulatory test run passed with 62 tests and one skipped, with overlap between runs. Two Chromium scenarios passed for the existing draft and the new approval and goods receipt flow.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, ERP plan and catalog validation, framework validation and `git diff --check` passed. The OpenAPI schema has six added paths and seven operations. Existing path contracts and the machine API document are unchanged.
- The dedicated local upgrade database applied its 97th migration. The old priced draft, line and revision kept their fingerprint, and the historical AP01/AP02 preservation probe passed. Main application-role regrants and real-role isolation checks passed. The build log and upgrade probe are in `.runtime/ap02/ap026-build.log` and `.runtime/ap02/ap026-upgrade/`. The repeatable API and browser tests and the synthetic screenshots are tracked in the repository.
- The full four-shard result is the pre-change baseline. The new implementation has the focused checks listed above. Remaining behavior and rollback steps are in the [AP02.6 package report](ap02-6-beschaffung.md).

### AP02.6 closure and returns continuation — 2026-12-03

High risk, local Fullstack SaaS with Backend API and Web Frontend checks. Continue in the current modular monolith and the dedicated AP02 PostgreSQL/Redis fixture. Upstream rechecked at `61a2e929`. First cancel open ordered balances using immutable, owner-authorized cancellation events under the project transaction lock. Then implement supplier returns through Inventory with original-receipt provenance and reserved-stock protection, followed by separately authorized and receipted replacement obligations. Finally expose the filtered order workspace and source links.

Test exact replay/conflict, competing requests, mixed orders, reserved stock, actor and project isolation, disabled modules, preservation of existing settlements and stock, and browser behavior. Migrations are additive with no backfill and retain committed events. A rollback must keep lifecycle writes disabled until versions that understand the new events are restored. An older writer would otherwise misread cancelled balances. There is no supplier transmission, finance write or production action in this continuation.

Cancellation implementation checkpoint: the owner can close every current balance on an issued order while retaining posted history. The same nonce and reason recover the original cancellation. Under a receipt/cancellation race only one operation consumes a given balance. Migration 110 and scoped app grants passed. The cancellation and receipt HTTP suite passed 6/6 in the dedicated PostgreSQL fixture. Follow with the return contract and combined browser acceptance.

Supplier return implementation checkpoint: migration 111 and real-role grants passed. The project-scoped Inventory writer posts withdrawals against the actual original receipt position and guards reserved stock. The extended PostgreSQL suite passed 7/7. In two Chromium cases, the existing receipt flow remained green and a 4-of-10 order retained its 6-unit cancellation when 2 received units were returned. A deliberately lost response recovered the same return, leaving one return and stock of 2. Next implement separately approved, bounded replacements and their inbound movements.

Replacement implementation checkpoint: migration 112 and real-role grants passed. Separate owner approval binds to a posted return line, and Inventory posts each replacement receipt once. The existing physical quantity and purchasing integration suites passed 16/16. Chromium passed both scenarios on migration 112, including the 4-of-10 order, cancellation of 6, return of 2 and two replacement receipts of 1 each. It confirmed the original order stays cancelled with zero normal outstanding, and physical stock returns to 4. The overview API filters and user preferences are implemented. The dedicated UI and final verification are in progress.


Overview acceptance and final continuation checks: `ab140501` adds the dedicated table, scoped history links, personal column and sort settings, quick pane and full order operations. The isolated browser exercised actual second-page results, supplier/article/date/status/outstanding filters, keyboard selection and restored focus, preferences after reload, both source links, and widths from 320 to 2560 px.

- The focused backend/Inventory/worker regression passed 145 checks with one skip across 14 files. The shell regression passed 70 checks across three files. The full four-shard regression remains the previous frozen-baseline result. Four combined Chromium scenarios passed for draft, order overview, normal receipt and the full cancellation/return/replacement sequence.
- Migrations 110–112 applied in order. The repository's least-privilege app grants, RLS and access matrix passed. The dedicated synthetic old-order upgrade reached 100 migrations and retained draft, source price, issued order, receipt, movement, stock and pre-existing partner and Sales snapshots.
- Lint, TypeScript, the production build, ERP plan and catalog validation, framework validation and the Git whitespace check passed. The ten-case lifecycle HTTP suite also passed its final rerun.
- The API document and client contain eleven new Purchasing paths. Three existing order path contracts now include cancellation or overview fields. The versioned machine API and other existing paths were preserved. Local quality and browser logs are under `.runtime/ap02/ap026-continuation/`. Reproducible tests, the [catalog matrix](ap02-status-matrix.md) and the synthetic screenshot evidence are tracked. Delivery is local.

### AP02.7 staged-import continuation — 2026-12-03

High risk, local Fullstack SaaS with Backend API, Web Frontend and database migration gates. Current upstream is `61a2e929`, with AP02.6 accepted locally at `a6a52da9`. Extend the existing scoped Purchasing CSV parser and source pricing contract. First capture a durable, immutable, bounded price package and its exact digest. Purchasing owners approve or reject that package with an explicit recorded decision. Then add transactional application through the authoritative source-price writer. Preserve the existing read-only identity preview.

Exercise no price changes during preparation and decision, rejected and stale inputs, cross-project and role denial, parallel exact replay, request conflicts, unchanged repeated files and atomic rollback. Keep supplier CSV bytes out of storage and logs. These are additive append-only tables and grants; roll back the application while retaining decisions, applied receipts and price history. Supplier stock feeds and external transports have separate contracts outside this local price-import slice.

Approval checkpoint: migration 113, real-role isolation and the seven-case Purchasing HTTP suite passed. It accepts a staged diff from an editor, rejects a viewer and wrong supplier/project, verifies the exact digest, records one owner decision on concurrent replay and leaves the source price history unchanged on approval or rejection. The synthetic 100-to-101 upgrade also preserved priced drafts, source records, orders, receipts, stock and older CRM/Sales relationships. The prepared package stays immutable for the application tranche.

Application checkpoint: migration 114 and the combined Purchasing HTTP suite passed 10/10. The approved price change uses the native price writer under the project transaction lock. Concurrent retries read one receipt. A native failure on the second row rolls back the first price revision, both source versions and the application event. Scope and roles, rejection, stale price and unit conversion, identical-file no-op, and unchanged stock were exercised. The isolated 101-to-102 upgrade retained the pre-existing approval and created no application or price revision.

Final staged price-import verification: 219 tests passed with one skip across 17 targeted backend, Inventory, worker and shell files. All six combined Purchasing Chromium scenarios passed, including identity preview, exact approval, rejection, response-loss recovery and native price-history reconciliation. In the new browser scenario an owner decision left prices untouched, and one applied batch produced one new native revision despite replay. Browser widths from 320 to 1440 px, including both sides of the layout breakpoint, were checked.

The five new scoped paths are reflected in OpenAPI and the generated client. Existing path contracts and the versioned machine API are unchanged. Migration, real-role and access/RLS checks passed. The two upgrade phases retained historical data and approval without applying anything during migration. The exact logs are under `.runtime/ap02/ap027/` and the [AP02.7 package record](ap02-7-lieferantendaten.md) links the tracked tests and screenshots. This is a local implementation checkpoint.

Lint, TypeScript, the optimized application build, plan/catalog checks, framework validation and the Git whitespace check passed. The full four-shard regression remains the earlier frozen AP02 baseline. The staged-import acceptance above is specific to this continuation.

### AP02.7 supplier-stock and scheduled-fetch continuation — 2026-12-03

High risk, local Fullstack SaaS with Backend API, Web Frontend, data-pipeline and schema checks. Start from `a2cf43df` with upstream `61a2e929`. First capture supplier reports against scoped existing sources using exact non-negative decimal quantities, the supplier's observation time, a separate recording timestamp, per-supplier freshness, and an append-only request receipt. Keep external quantities separate from Inventory. Preserve newer reports when feeds arrive out of order. Then connect a versioned test-only source to the existing scoped scheduler, queue, retry and job status contracts.

Test zero, missing, fresh and stale independently, date normalization, future rejection, competing and replayed reports, changed nonces/payloads, foreign/inactive dependencies, no internal stock effect and the real browser view. The scheduled phase must test live actor, project/module and source-version checks, slot deduplication and guarded retry. Keep network credentials and unapproved transports out of the workflow. Apply additions schema-first. When rolling code back, disable schedules and leave observations, file provenance and native job history intact.

External-stock checkpoint: migration 115, Prisma and scoped real-role grants passed. The Purchasing HTTP suite passed 11/11. Tests distinguish zero from missing, apply the supplier freshness window to the original observation time, recover the same receipt, reject conflicting and future reports, show an older row as out of order, and check wrong-role, supplier and project boundaries. Inventory positions and movement counts are unchanged. Proceed with the native scheduled fetch after this stock contract.

The stock browser scenario passed at 320, 390, 760, 761 and 1440 px. It verified owner freshness settings, missing versus zero, stale and fresh reports, an outdated repeat preserving the latest observation, recovery by request ID after a dropped response, and unchanged Inventory positions. Migrations 115 and 116 also preserved the historical priced draft, order, stock and price approval on the isolated 102-to-104 upgrade. Between migrations an external zero report was saved and survived the scheduler migration.

Scheduled fixture checkpoint: the native Redis/BullMQ worker integration passed for both encrypted local CSV feed types. It recovered a temporarily missing encrypted blob on a native retry, preserved the original supplier timestamp, and left the seeded internal quantity 7, reservation 2 and movement count unchanged. A repeated price fixture left one prepared price package and no approval or effective price. The test separately fenced a stale profile version and an original actor whose access was revoked. The HTTP profile test also verified owner controls, file scope, optimistic version conflict, live-mode unavailability and one job/outbox entry for competing identical requests.

Browser verification covered four Chromium cases in one run. The two existing price-import cases passed alongside supplier stock and scheduled feed management. The feed UI saved the local file configuration and read back the same queued job after a lost response. The separate native worker test verified the terminal run and its effects. Tracked screenshots and reproducible specs are linked from the [AP02.7 package record](ap02-7-lieferantendaten.md).

OpenAPI and the generated client add seven Purchasing operations across six paths for observations, recovery, policy and feed profiles. Existing path contracts and the versioned v1 API remain unchanged. Lint, TypeScript, the optimized build, the plan and catalog validators, full framework validation and the Git whitespace check passed. The local logs for the current gate and migration sequence are in `.runtime/ap02/ap027-stock/`.

The final focused gate exited 0 with 160 passing tests and one skipped Inventory case across 17 files. It includes the full Purchasing HTTP and order suites, the native supplier worker, access and RLS matrices, Inventory, adjacent ERP modules, the database guard and web shell. An earlier targeted run had a single RLS assertion failure because its expected column names were unsorted. The isolated 26-case RLS rerun and the 17-file final gate both passed with the corrected expectation. The full four-shard result remains the earlier frozen AP02 baseline.

### AP02.7 XML and simulated transport continuation — 2026-12-03

High risk, isolated local Fullstack SaaS with Backend API, Web Frontend and data-pipeline checks. Starting branch checkpoint `56f13d1b` and upstream `61a2e929`. First accept a bounded local XML table document through the current scoped Purchasing preview and approval pipeline. Preserve existing CSV requests and frozen batch digests. Then use the native scheduler, outbox, BullMQ worker and encrypted Files for versioned API/SFTP/EDI fixture adapters.

Treat file bytes as untrusted. Reject unsupported XML declarations, external resolution, unexpected structure and over-limit input before matching. Verify SKU/GTIN fidelity, role and project isolation, no writes on preview and no effective price before approval/application. Exercise format-specific validation, transport timeout and failure classes, retry/deduplication and unchanged internal stock. No database migration or new production dependency is planned. For rollback, pause the local schedules and convert affected profiles to the legacy direct CSV contract before withdrawing support for the new stored options. Existing history and receipts remain authoritative.

XML backend checkpoint: 24 parser tests and 13 Purchasing HTTP cases passed together. The HTTP run covers leading-zero GTIN, read-only preview, duplicate rows, invalid XML and mapping, role and project denial, invalid price rows, unchanged CSV history, exact approval and parallel replay returning one native price revision. XML uses the same two routes with an additive XML request body variant. No schema migration was needed.

XML browser checkpoint: all three Chromium scenarios passed in one run, including the two existing CSV regressions and the new XML preview, approval and duplicate-application flow. The XML scenario also checked German mobile, malformed-file feedback and the responsive widths 320, 390, 760, 761 and 1440 px. Evidence is tracked in the package record. The XML backend checkpoint is `a6f72b3a`. Continue with the simulated transport adapters.

Transport checkpoint: the 30 fixture cases and 24 XML parser cases passed. The two native Redis/BullMQ tests passed. A scheduled API XML fixture recorded exact external quantity and the original source timestamp. SFTP and EDI delivered the same price file through distinct encrypted fixture envelopes, leaving one unapproved proposal bound to the decoded document fingerprint. Terminal SFTP refusal stopped at one attempt. The API timeout entered native retry and stopped after three attempts. Internal quantity, reservation, version and movement counts matched the seeded baseline.

The OpenAPI and client changes cover preview and price preparation with XML and feed profile read/write with optional versioned fixture transport. The existing paths, route authorities and v1 contract are preserved. No new migration, dependency or live provider action is part of this checkpoint.

The final focused Vitest run passed 215 tests across 18 files, with one pre-existing skip in Inventory. This includes the 14 Purchasing HTTP cases, parser and adapter unit tests, purchasing order, access and RLS matrices, Inventory, adjacent ERP modules, database guards and web navigation. The separate two-case native worker run also passed. Run these on the isolated AP02 database with `node --env-file=.runtime/ap02/local.env node_modules/vitest/vitest.mjs run --no-file-parallelism` and the tracked specs linked in the package record. Logs for this continuation are in `.runtime/ap02/ap027-transports/`. The full four-shard result remains the earlier frozen AP02 baseline.

All six Chromium cases passed in one run against the isolated AP02 API and encrypted Files. In the new transport scenario, direct XML and simulated SFTP profiles saved and reopened with their file references. Switching transport required a matching file and an explicit manual request produced a queued run. Existing XML, CSV, supplier stock and lost-response recovery scenarios passed. The transport spec checked 320, 390, 760, 761 and 1440 px, and the 390 px screenshot is tracked.

Final lint, TypeScript, Prettier, optimized application build, plan and ERP catalog validation, framework validation and Git whitespace checks passed. The dedicated parser rerun passed all 54 parser/adapter cases. Changes are local commits on `codex/orbit-erp-ap02`. Concrete partner XML layouts, EDI message profiles, live transport/authentication and production acceptance require provider specifications and separate authorization.

### AP02.8 finance and logistics partner-history continuation — 2026-12-03

High risk, isolated local Fullstack SaaS with Backend API and Web Frontend checks. Continue at `94f5f4e2` with upstream `61a2e929`. First expose scoped Finance documents, open amounts and payment allocations in the common CRM partner record. Keep settlement and correction semantics with Finance, keep each amount in its native currency, and link to protected native detail. Then add Logistics-owned shipments and returns with a separate guard and stable paging.

Read projections must filter by both project and owning partner before paging. Test same-date cursors, same-project and foreign isolation, disabled modules, revocation, partner archival, Finance credits/voids, and shipment/return origin. Keep broad document snapshots, file IDs, bank metadata, partner contacts and unrelated aggregates out of the new payloads. Validate native record links and unavailable states in the browser. The rollback is a code revert of read-only routes and views. No schema migration, data backfill or production action is planned.

Finance source checkpoint: the Finance-owned route projects current per-document balances, native credits and exact payment allocations. Three dedicated PostgreSQL cases passed, as did 41 Finance/Sales regressions and seven access-matrix cases. Verified stable equal-date paging, finance-only access, same-project and tenant fences, viewer denial, same-session revocation, project deactivation, archived partner history, voids and values in EUR, USD and USDC. The existing Finance path is the detail target. The generated scoped API and client add one path. No migration or new data authority was introduced.
