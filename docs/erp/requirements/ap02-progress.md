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
| AP02.3 | in_progress | [ADR 0031](../../adr/0031-optional-purchasing.md) and independent supplier module in local acceptance. |
| AP02.4 | partial | [Finance conditions](ap02-4-konditionen.md), commit `8a26c680`. Explicit Sales snapshots verified. Profile defaults, procurement and dispatch conditions remain open. |
| AP02.5 | in_progress | Source profiles and exact price revisions in local verification. |
| AP02.6 | in_progress | Sourced draft in implementation. Inventory receipt and return ownership remain open. |
| AP02.7 | in_progress | Read-only CSV matching preview in local verification. |
| AP02.8 | partial | [Sales history projection](ap02-8-partnerakte.md), commit `d5bcff85`. Other source projections remain open. |
| AP02.9 | in_progress | Current catalog agrees with package. Local upgrade passed first preservation scenario. Full quality gates and per-ID matrix in progress. |

## Baseline verification

- `python3 docs/erp/requirements/orbit-erp-ap02/validate_plan.py .` passed. The manifest assigns 157 catalog IDs, once each, across nine tasks in dependency order. This measures plan coverage.
- `pnpm install --frozen-lockfile --offline` passed under Node 24.18.0.
- Fresh PostgreSQL 17/pgvector boot on the AP02-specific loopback database passed additive migrations and real-role grant checks.
- Synthetic AP01.7b upgrade kept CRM/company and manufacturer references, canonical partner and historical Sales offer. The recorded browser flows use the dedicated AP02 fixture.
- Full application gates are in progress. No earlier production reports are used as local evidence.

## Continuation

Read the [start task](orbit-erp-ap02/START-TASK.md) and [implementation plan](ap02-plan.md), inspect Git HEAD and the worktree diff, then resume the earliest open dependency. Package-specific evidence will be linked in the table after verification.
