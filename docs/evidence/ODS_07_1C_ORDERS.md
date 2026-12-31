# ODS 07.1c Orders and operational processing

Local branch `codex/ods-07-1c-orders` builds on ODS 07.1b (`a4368c53`) and integrates `origin/main` at `07f8dfe4`. The comparison base is `3bbc2f1f`. The worklist and document slice is `8283142f`. The operational slice is `a9c09610`, with exact decimal price formatting completed in `bafca5f3`. Browser acceptance updates are in `f3339aef` and `80fb2606`.

## Order workspace

- The list uses the shared toolbar, compact filter controls and configurable table. Clearing search, status and work group returns focus to the search or the table when a Studio layout hides the search. Sorting and Studio table actions use the existing record transition guard. The list retains the server query, selected batch, saved layout and return context.
- The full and Quick editors use the same domain draft with compact registered selects, responsive action areas and ODS roles for spacing, controls and surfaces. The order read view uses exact, localized unit prices and the recorded quantities, units and tax rates.
- The backlog and order review use the shared toolbar and native compact selects. The release and order confirmation modal uses the shared action group. Reservation, shipping readiness, procurement, revisions, pick lists, service proof, recurring orders, discounts and process settings adopt ODS roles in their existing layouts.
- API contracts, authorization, project scope, booking identities and Studio publication formats are covered at their existing boundaries. The order table retains its viewport budget and resizable pane geometry. Studio layouts continue to use the registered field, column and view keys.

## Design measurements

The same checker measured the integrated base and candidate. It found 387 resolved occurrence keys, zero added or increased keys, and zero exception changes. The seven additions against the older ODS calibration baseline already exist at the integrated base.

| Scope | Before | After |
| --- | ---: | ---: |
| Sales | 1,304 | 917 |
| Repository | 5,468 | 5,081 |

Resolved rules cover spacing (159), typography (106), size (70), breakpoints (29), appearance fallbacks (8), radii (7), legacy tokens (7), and color (1). The largest reductions were in `order-draft.module.css` (82), `order-workspace.module.css` (78), `order-document-flow.tsx` (35), and `followup-review.module.css` (27).

## Local verification

The local runs use synthetic projects and accounts, worktree-isolated PostgreSQL and Redis state, and a production Next.js build. Browser and design evidence is under `.runtime/ods07c/`.

| Check | Result |
| --- | --- |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | Passed with a 6 GiB Node heap for TypeScript |
| `pnpm design:check`, `pnpm design:delivery` | Passed in report mode against the integrated Main |
| `pnpm test:design:release` | 65 passed in the pinned runner, 62 with Studio on and three with Studio off |
| Full `pnpm test`, three isolated shards | 10,509 passed, four failed and 55 skipped across 1,063 files. The workflow runtime also reported a cleanup deadlock after a shipment test timed out |
| Full-run failure comparison | The isolated ERP workflow suite and the AP03 price-book case passed on both revisions. The two inventory assertions failed identically on the integrated base and 07.1c |
| Targeted order, operating and component Vitest checks | 96 passed across 13 files |
| Chromium with Studio | The 47 applicable cases passed across the main run and focused repeats. One Studio-disabled case ran in the native configurations |
| Chromium backlog and procurement | Four passed with the procurement module enabled |
| Chromium commercial flows | Eight passed across the initial and focused runs. The approval flow checks the current save-and-release request. The service-only case checks the protected new-order controls and release of a saved manual-tax service without Inventory |
| Chromium order review | One passed with the isolated workflow worker running. It checked the configured rule, review state and release |
| Chromium native and without a Studio license | 13 native cases and one unlicensed case passed |
| WebKit | Five passed covering search, return context, mobile draft controls, reservation replay and immutable order confirmation |
| Chromium order invoicing | One passed through invoice sources, a saved draft and the archived invoice |
| Smoke after local database recovery | Three passed covering the list, Quick and full record, and reservation replay |
| Responsive, keyboard and accessibility | 26 combinations at 13 widths from 320 to 2,560 CSS px, including 1,020 and 1,021 px. English light and German dark stayed within the page. Mobile primary and search actions measured 44 px. Measured primary-action contrast met the WCAG threshold. Scoped axe checks returned zero violations. Keyboard focus returned to search after clearing filters with forced colors and reduced motion |


Five original order component browser checks failed identically on the integrated base and the candidate. Updated checks use automatic VAT and an approved-issuer catalogue fixture, verify denied writes with the revoked editor's session, and use the document client width for overflow. All five updated cases passed. A sixth focused case verifies that cancelling a sort with an unsaved Quick draft preserves the selection and input. The older `sales-operations.spec.ts` pilot still stops at the `Sales` heading on both builds because `/sales` now renders `Sales cockpit`. The targeted Sales Operations integration suite passed.

The repository-wide comparison used freshly provisioned local databases and the original timeout settings. The workflow runtime passed all 11 cases with successful cleanup, and the AP03 bounded price-book resume case passed. The two reproducible base failures are `module-contributions.test.ts`, where the expected queue inventory lacks `erp-workflow-step`, and `rls-matrix.integration.test.ts`, where the expected table inventory lacks seven ERP workflow tables.

An additional Studio rerun was interrupted after Docker ran out of space and its shared local PostgreSQL container exited. The already completed ODS release, AP08 runs and focused repeats provide the browser results above. Deleting the unused pinned Playwright image from the local cache freed space. After restarting PostgreSQL, a read confirmed recovery had completed, Docker reported healthy and the three browser recovery checks passed. The full Vitest run uses a separate PostgreSQL container with host-mounted storage.

Visual review includes the desktop Quick order, the 390 px German dark list, the backlog allocation preview, and the 20- and 50-position editor captures. Native Safari and VoiceOver were not sampled.


## Release and rollback

The scope is local verification. Delivery is held until ODS 06.G is active in blocking mode. Main at `07f8dfe4` uses report mode. Local rollback reverts the 07.1c commits. A later production correction must satisfy the active ODS baseline or use the approved image rollback procedure.
