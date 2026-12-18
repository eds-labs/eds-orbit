# AP08-UX.17 Orders filters and workspace context

| Item | Value |
| --- | --- |
| Starting revision | `699d98bac4268510332d270cea42b14162073fdd`, the current upstream main at intake. It includes accepted AP08-UX.16 and the single ERP sidebar from `549bca0b`. |
| Implementation revision | `ba97f5431b4403e40d4b88b77555dc79073ef646` |
| Status | DONE locally. |
| Branch and environment | `codex/orbit-ap08-ux17`, isolated worktree, loopback Web and API with worktree-scoped PostgreSQL and synthetic fixtures. |
| Workflow and risk | Feature workflow, medium risk, web frontend profile. Existing Next.js, Fastify and PostgreSQL stack. The shared workspace context is opt-in for integrated full editors. |
| Requirements | UX-003, UX-005 and UX-006. [Package supplement](../AP08-UX.17-19.md) and [Studio coverage](../studio-ap08-ux.17-coverage.json). |
| Next task | AP08-UX.18 remains TODO pending Mario's authorization. AP08-UX.19 remains TODO. |

## Functional acceptance

| Case | Result |
| --- | --- |
| Server-backed filter combinations | Chromium loaded 126 authorized synthetic orders and verified 84 open and 42 closed. Ordered, paginated results were checked past entry 100. Open status, partially delivered work group and a search for AP08-ORDER-125 combined in the actual API request. One matching row returned. Clear filters restored 126 results and retained the selected sort. |
| Rights and incomplete counts | Removing Inventory access made stock-dependent work groups unavailable. Controls displayed N/A and disabled selection. The restricted view omitted protected payment data when Finance access was removed. During a reader failure, rows and stale counts cleared and a retry restored the authorized view. |
| Sidebar and phone | The same named filter region sat above the table with and without a favorite. The ERP tree contained no Orders filters. Both selectors were usable at 390 px with the ERP drawer closed. The 900/901 px boundary, area switcher, authorized ERP entries, favorites recovery and dirty-draft handling also passed. |
| Quick and return | The existing position-first Quick pane, full record navigation and return restored selection, order sort, filter context, focus and table scroll. Draft creation, version conflicts, simultaneous work tabs and native save actions passed. |
| Studio and editor context | The same registered search, status and work-group controls resolved default placement, a personal saved view, profile switching, a project publication and the fallback. A published hidden work group remained reachable in More filters. Standard full Order and Offer editors opened collapsed and their section links worked by keyboard. Compatible published Order and Offer trees each exposed one operative Studio rail. An incompatible Order publication fell back to the integrated standard. |

The browser tests used the owning Sales API and persisted Studio preferences.
The work-group count semantics remain those of the native API. Counts apply to
the search and the other facet dimension. The practical ordering of controls uses
the existing registered filter IDs. There are no new preference keys, business
field IDs, lifecycle operations, migrations or entitlements.

## Visual acceptance

Repository Playwright ran Chromium against Orbit Web at
`http://localhost:4320` and the loopback API at `127.0.0.1:4321`.
The Browser skill was unavailable in the session. The matching synthetic visual
fixtures were shared by the baseline and candidate. The original screenshots,
capture manifests, contact sheets and gallery are retained locally under
`.runtime/ap08-ux17/`. Open `.runtime/ap08-ux17/index.html` for the gallery and
`.runtime/ap08-ux17/orders-comparison.png` for the compact desktop and phone
comparison.

- Reviewed 50 before-and-after pairs for the Orders list, the full Order
  editor and the full Offer editor. The matrix covers 1366 × 768,
  1440 × 900, 1920 × 1080 and 390 × 844 in light and dark across Studio and
  native modes, plus the non-favorite comparison in each mode.
- At 1440 × 900 in the native fixture, the status controls moved from
  approximately y=1104 in the sidebar to y=174 above the table. The Studio
  fixture showed the status controls around y=190. The ERP tree and table
  share their original horizontal placement with the matching favorite open.
- No page-level horizontal overflow was observed in the matrix or at the
  additional checked widths 320, 760, 761 and 2560. The narrow table already
  had excess space in the first stacked row on the baseline. The filter
  controls remain visible and operable above it.
- Both browser builds displayed the expected Orbit page and meaningful
  rendered content, without a framework overlay or JavaScript exceptions.
  The capture recorded the expected unauthenticated identity response and
  unavailable optional-module responses. The initial scripted Studio visual
  run hit the local rate limit after the screenshots during cleanup. The
  temporary favorite was restored after the rate window reset. Offer
  screenshots were recaptured after the line editor finished loading.

## Verification

- Node 24.18.0, frozen dependency installation, `pnpm lint`, `pnpm typecheck`
  and optimized `pnpm build` passed. The source guard reported zero known
  import-boundary violations.
- Targeted Vitest ran 293 tests in 44 suites covering Sales data and draft
  contracts, offer workspaces, Studio tables and profiles, native Sales UI,
  ERP navigation and shared workspace components. The remainder of the
  monorepo suite is outside this focused acceptance.
- The Studio Chromium run contributed 25 passes. A locator for the visible
  sorted reference links and the matching search-response wait corrected
  the failed assertion that had been reading the text of icon-only Quick
  buttons. Those order checks and the separate published Offer tree test
  passed on rerun. This gives 27 distinct Studio passes. Four mode-specific
  or screenshot-only cases skipped in the Studio test run.
- Native mode passed eight Chromium scenarios with Studio disabled. Licensed
  runtime without the Designer entitlement passed four scenarios. Both used
  the same authorized Sales readers, and the full standard Order workspace
  opened with the context collapsed. Native mode also covered full Offer
  sections and mobile intake. Total functional browser checks passed across
  the three modes: 39.
- Framework validation, repository secret scan, Coolify and PVE Compose
  checks, catalog validation, 11 ERP catalog tests and the 47-task AP08 core
  package validator passed.

## Reproduction and rollback

Prepare the worktree database using `node scripts/test-db-for-worktree.ts`.
Run `scripts/ap08-order-list-fixture.ts` with `seed` and then `serve` under
`E2E_AP08_MODE=studio`, `E2E_AP08_ORDER_WORKSPACE=1`,
`E2E_AP08_RETURNS=1`, `E2E_AP08_PROCUREMENT=1` and
`E2E_AP08_INVOICE_ISSUANCE=1`. Serve the web app with the loopback API origin.
Set `E2E_SEED=.runtime/ap08/browser-user.json`,
`PLAYWRIGHT_BASE_URL=http://localhost:4320` and `E2E_AP08_OFFER_PARITY=1`.
Run the Playwright specs for AP08 order list, operations, preferences, draft,
Sales navigation, UX.12 order workspace and UX.15 offer parity. Restart the
fixture with `native` or `unlicensed` to verify the alternate modes.

The review covered accessibility, scoped navigation, layout compatibility,
data minimization, native draft protection and filter behavior. Both commits
can be reverted locally. There are no schema or live data changes to unwind.
Delivery and acceptance are local.
