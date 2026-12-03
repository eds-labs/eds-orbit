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
| AP02.6 | partial | [Purchase drafts and receipt boundary](ap02-6-beschaffung.md), commit `31bcc7a0`. Real priced draft API and UI. Binding approval, receipt, return and replacement remain open. |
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

Read the [start task](orbit-erp-ap02/START-TASK.md), the [implementation plan](ap02-plan.md), and the [local acceptance report](ap02-final-review.md). The next dependency is AP02.6 binding purchase-order issuance. Hold physical posting until the Inventory-owned receipt/return port, project position eligibility, exact quantity policy and recovery/replay behavior are implemented and tested. Available slices can be exercised using the [synthetic browser fixture](ap02-browser-fixture.md). Re-run the manifest validator and recheck Main before the next migration.

### AP02.6 continuation checkpoint — 2026-12-03

The complete regression gate ran first on unchanged application source at `98e5e017` using Node 24.18.0, isolated PostgreSQL and Redis and all four standard Vitest shards. Across 781 files, 8,757 tests passed, nine were skipped and none failed. Each shard exited 0. Logs and revision are in `.runtime/ap02/ap026-baseline/`. The suite wrote a generated evaluation report, which was restored after the run. The previously recorded interrupted implementation-era regression is historical.

Implementation is in progress. This local high-risk slice uses the existing fullstack SaaS stack, project transaction lock, FORCE RLS, and separate Purchasing and Inventory authority. Approve an immutable draft into a numbered order with a frozen destination. Persist physical receipt lines and Inventory movements atomically. Derive remaining quantity from durable events in the pinned purchase unit and validate the integral physical conversion. Persist a scoped request UUID and payload hash so retries cannot book twice. Cover archival, permission and scope changes, concurrency, over-receipt, rollback, conversion and browser behavior. Use an additive migration and retain posted records and their Inventory movements on application rollback.
