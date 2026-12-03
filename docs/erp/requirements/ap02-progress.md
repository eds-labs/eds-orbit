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
| AP02.6 | partial | [Order approval and goods receipts](ap02-6-beschaffung.md), commit `db522ebd`. Numbered approvals, physical partial receipts, exact remaining quantities and retry recovery verified locally. Cancellation, supplier returns, replacements and the dedicated order workspace remain open. |
| AP02.7 | partial | [CSV preview](ap02-7-lieferantendaten.md), commit `31bcc7a0`. Scoped SKU/GTIN match. Profiles, staging, approval, apply and provider adapters remain open. |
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

Read the [start task](orbit-erp-ap02/START-TASK.md), the [implementation plan](ap02-plan.md), and the [local acceptance report](ap02-final-review.md). Resume AP02.6 with cancellation of open quantities, then the Inventory-owned supplier return and linked replacement contracts. Define the allowed correction and Finance boundaries before adding writes. The next UI slice is the dedicated order list and article/partner history links. Available slices can be exercised using the [synthetic browser fixture](ap02-browser-fixture.md). Re-run the manifest validator and recheck Main before the next migration.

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
