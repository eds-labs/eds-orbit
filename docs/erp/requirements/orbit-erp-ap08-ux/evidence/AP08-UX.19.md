# AP08-UX.19 Stable Sales order draft references

| Item | Value |
| --- | --- |
| Starting revision | `3ad3a1e9c3af4b8f019e771a4c65c67a0486b3eb`, locally accepted AP08-UX.18 based on `origin/main@699d98ba` |
| Implementation revision | `5a78f55a1399bef8feafdfe9dcf3233de53eec2d` |
| Status | DONE locally. |
| Branch and environment | `codex/orbit-ap08-ux19`, loopback Web and API, isolated PostgreSQL and Redis, synthetic accounts and documents |
| Workflow and risk | Feature and additive data migration, high risk because existing rows receive a reference. Web frontend is the primary profile, with backend API and scoped migration rules. Existing Next.js, Fastify and PostgreSQL stack. |
| Requirements | UX-003, UX-005, UX-006, SAL-001, SAL-002 and SAL-004. [Package supplement](../AP08-UX.17-19.md) and [Studio coverage](../studio-ap08-ux.19-coverage.json). |
| Next task | None. The approved continuation ends with AP08-UX.19. |

## Functional acceptance

- New native orders start with “New order draft” (“Neuer Auftragsentwurf”).
  The first committed save assigns `ENT-YYYY-000001` with a separate sequence
  per project and UTC year. Rolled-back writes leave the sequence position available. Successful
  idempotent retries reuse the existing number. The database preserves the reference on
  later updates and rejects replacement values.
- The Orders list, the Quick pane and its collapsed view, the full editor and
  review, work tabs and CRM sales history use the same presentation. Orders
  and CRM history continue to resolve the short reference and legacy
  `DRAFT-<UUID>`. The original UUID anchors record links and tabs. “Technical
  details” in the authorized native actions shows the selectable UUID and
  legacy key. The standard list exposes the full short reference alongside
  the Quick control on desktop and in the stacked mobile view.
- Release and direct sale booking use the existing official order numbering.
  The list, heading and work tab switch to the official reference after
  release or booking. Both draft aliases can still locate the released order.
  Orders preserve snapshots and links through that transition. Offer numbers
  retain the existing contract and UI.
- Studio reuses the established record field, list column, Quick field,
  server search and sort IDs, and route and permission bindings. New
  standard layouts use the wider reference column. Saved column widths and
  formats keep their persisted behavior. Published layouts, native fallback,
  and the single ERP sidebar use the same order identity.

## Migration, scope and rollback

- The migration is
  `202612180001_sales_order_draft_reference`. Its SHA-256 is
  `fb8d269e16cd5c4bea31aed91699bf07bc3c2a6442cfb62588c38481665d50e4`.
  The PVE schema input SHA-256 is
  `5d168932be976998295ad1d181689a12c8f232dbca1d8f5eae827af28fd7a8c0`.
- The allocator runs only after a row is inserted, in the same transaction
  and with the caller's RLS scope. The counter uses FORCE RLS, a scoped
  project foreign key and dedicated runtime grants. Backfill enumerates
  draft scopes under the migration lock and restores FORCE RLS before writing
  each scope. It numbers drafts deterministically by creation timestamp and
  UUID within the year. A unique project/reference index guards allocation.
- The upgraded database was first migrated and seeded with AP08-UX.18. An
  ordinary draft and a direct sale draft in separate projects acquired
  `ENT-2026-000001` independently. Across four projects, 36 SHA-256
  fingerprints over nine tables matched before and after the migration
  with the new reference field excluded. The 126 existing non-draft
  orders retained their original identity and a null draft reference. The
  underlying order fields, versions, snapshots, positions, offers, deliveries,
  issued invoices, accounting entries, payments and counters all matched.
- The DDL and data backfill were rehearsed in a transaction and rolled back
  before the committed upgrade. The original fingerprints and order identities
  matched and the counter table disappeared. After the committed upgrade the
  previous API still read the old draft through its original UUID and saved a
  new draft. The new API then read the draft written by the previous API with
  both reference forms. The application rollback path is to return to the
  prior code with the additive schema still in place. Subsequent writes may
  already contain visible references, so preserve the committed column and
  counter when rolling back application code.
- Fresh isolated databases also passed the full migration and real-role
  grant probes. Migration and acceptance ran entirely on local test data.

## Browser and visual acceptance

Chromium ran against the optimized Web build and real Fastify endpoints
using synthetic local fixtures. There were 23 passing scenarios across the
tested configurations.

| Configuration | Passing scenarios | Coverage |
| --- | ---: | --- |
| Studio | 14 | Draft creation and reload, both reference searches, technical details, restricted access, Quick and work tab continuity, CRM history, explicit release, confirmation PDF, published layout and restore, native fallback and ERP sidebar. |
| Native | 5 | Draft and mobile controls, Orders and sidebar, release and reservation. |
| Licensed workspace without Designer | 2 | Native Orders and the complete draft save, search, reload and reopen flow. |
| Separate service sale fixture with Studio | 2 | Genuine one-time booking, lost response recovery, official reference and published/profiled/restore compatibility. |

The gallery in the acceptance worktree at `.runtime/ap08-ux19/index.html` contains
34 matched before-and-after pairs made from the same upgraded record and
UUID. The Orders list and full editor were captured at 1366 × 768,
1440 × 900, 1920 × 1080 and 390 × 844 in light and dark. Quick was captured
at 1440 × 900 in each mode. The draft reference fits its standard cell,
both reference searches resolve the same record, and the saved record
title, Quick title and work tab match. The browser test additionally
measures the visible reference at 320 and 760 px and activates the link
at 390 px. At compact desktop widths later list columns remain reachable
within the table's horizontal scrolling area.

The accepted capture manifests report zero page exceptions and zero
page-wide horizontal overflow. The desktop width change was verified
after restarting the API to load the updated Studio standard. The release
check compares the selected item's existing reservations immediately before
and after release, and then verifies explicit reservation. That lets the
same synthetic stock fixture be exercised in each mode.

## Automated verification

- 203 focused unit tests in 26 Vitest suites cover the Sales and shared Web
  components, Sales schemas and Studio registrations.
- 52 Sales API integration tests in seven suites verify first-save allocation,
  reload, edits, concurrent creation, workspace and project access, both
  searches, CRM, release, genuine Direct Sale booking and MCP compatibility.
- 35 database integration tests exercise the RLS matrix and allocator with
  real database roles, including two-project isolation, concurrent inserts,
  conflict and rollback, UTC rollover and reference immutability.
- Node 24 frozen install, Prisma generation, regenerated OpenAPI/client,
  lint, TypeScript, optimized Web build, framework and secret scans, Compose
  and PVE schema gates, the 47-task AP08 core validator, the ERP catalog and
  its 11 tests passed. The wider monorepo suite was outside this acceptance.

## Reproduction

Use the repository worktree database setup and the AP08 order fixture with
`E2E_AP08_ORDER_WORKSPACE=1` and `E2E_AP08_INVOICE_ISSUANCE=1`.
Set `E2E_AP08_MODE`, `E2E_SEED` and `PLAYWRIGHT_BASE_URL` to match
the active browser fixture. Run the Sales Playwright specs in the Studio
coverage record. Use `E2E_AP08_SETTLEMENT=1` for customer history and
`E2E_AP08_SERVICE_BILLING=1` for the separate direct sale fixture.
The local `.runtime/ap08-ux19/capture.cjs` uses the same legacy specimen
before and after the upgrade. `.runtime/ap08-ux19/upgrade-check.mjs`
compares the predecessor and candidate rows in explicit test scopes; its
logs and synthetic manifests are in the same directory.
