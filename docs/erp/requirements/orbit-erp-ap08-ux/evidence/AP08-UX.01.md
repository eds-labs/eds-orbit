# AP08-UX.01 · Sales navigation

| Local checkpoint | Value |
| --- | --- |
| Date | 2026-12-16 |
| Status | DONE, locally accepted |
| Start HEAD | `b1bf1fe28a84e0dad4959a1dbc17744670ea2475` |
| Implementation | `f459ae116615c9af0a30514e7e7d970423df8a1d` |
| Requirements | SAL-001, UX-006 and UX-015, Sales navigation only |
| Delivery | Isolated local branch `codex/orbit-ap08-ux-01`, no merge, push or deployment |

## Scope and preflight

The clean worktree started from the checked remote main at the brief's baseline.
The primary Orbit checkout had unrelated edits. Its files and the EDS Labs
website are untouched. [AP08 v2](../../orbit-erp-ap08/STATUS.json) retains
45 completed tasks and the two AP06 dependencies AP08.38 and AP08.39.

Reviewed the root and web instructions, Orbit UI and ERP skills, design system,
ERP navigation, Studio integration guide, AP08 UI, module and Studio contracts,
and the existing list, record and cockpit evidence. The plan was to extend the
shared target registry, place native filters in the existing ERP rail, separate
the two Sales entry modes and exercise scope, persistence and responsive behavior.
The main risk was exposing links across project or module boundaries. No new
permission, database object, HTTP schema or external integration is required.

## Acceptance

- `packages/module-contracts/src/erp-navigation.ts` supplies cockpit, offers,
  orders, delivery notes, invoices, backlog and native Sales operations to the
  ERP dashboard, navigation and favorites. The server evaluates `sales.read`.
  The existing Logistics targets keep their own gates and data. A target must
  be both authorized by the project API and available to the route registry.
- `apps/web/src/platform/erp/` resolves URLs and the selected breadcrumb. The
  same ERP tree displays the current list, native filters, favorites and the
  permitted Logistics links. A full record retains its section navigation.
- `apps/web/src/modules/sales/sales.tsx` opens only the cockpit and work tabs on
  `/sales`. The previous `sales-operations` favorite and the explicit
  `/sales?erpView=sales-operations` entry retain issuer settings, offer editing,
  reservations, delivery, invoice and other native actions. The manifest still
  supports `/finance/sales`. Valid `customer`, `offerDraft` and `offerRevision`
  URLs select the native editor. Saving a draft returns to operations.
- The five list workspaces use the rail stars. There is no second document bar
  or reciprocal Orders/Backlog button. Finance's outgoing invoice views remain
  separate from the Sales invoice list.

Example from the synthetic project. Open the ERP cockpit, follow Offers →
Orders → Delivery notes → Invoices with Enter and go Back to Delivery notes.
Open Backlog, star Invoices, verify the stored target through the API, reload
and use the favorite to reopen the invoice list. Remove the star and verify the
original set. At 320 px open Sales operations, follow a customer link, edit the
recipient, select Orders and choose Keep editing. The draft retains the change.
The cockpit makes no legacy overview request. The editor makes its normal GET.

## Studio coverage

| Existing list | Existing table | Runtime coverage retained |
| --- | --- | --- |
| `sales.cockpit.list` | `sales.cockpit` | Native tasks and authorized actions, publication, profile and restore |
| `sales.offer.list` | `sales.offers` | List filters, offer record, shared editor, protected draft and revision |
| `sales.order.list` | `sales.orders` | Status and work groups, sort, paging, named views, personal settings, three profiles, quick and full record |
| `sales.delivery.list` | `sales.delivery-notes` | Existing list reader, table, filters and record destination |
| `sales.invoice.list` | `sales.invoices` | Existing list and table, persisted favorite and record destination |
| `sales.backlog.list` | `sales.backlog` | Existing work groups, table and authorized destinations |

The ERP tree, favorites, route selection and Logistics links are shell controls
outside the designer. Eligibility for new Studio fields, columns, components,
filters, sorts or profiles is N/A. No identifiers, published revisions, layout
versions, personal policies or defaults changed. The existing navigation slot
hosts the native filter controls. Domain validation and dirty transitions remain
in the native workspaces. The affected shared paths were exercised with custom
publication and restore on Orders, Cockpit and the offer editor. No per-list
migration or preference reset was performed.

## Visual review

The design inputs were [variant 1](../../orbit-erp-ap08/references/primary/01-order-workspace.png)
and the [cockpit and backlog sheet](../../orbit-erp-ap08/references/supplementary/08-cockpit-backlog-board.png).
All captures below are local Chromium screenshots of the built app, using the
same synthetic projects and data before and after the change. The local base
directory relative to this worktree is `.runtime/output/playwright/`.
Brace notation lists individual PNG files. All viewports are 900 px high.

| Files | Review |
| --- | --- |
| `{before,after}-cockpit-{1440,390}.png` | Removing the five shortcuts moves the desktop cockpit up by about 86 px. One cockpit and one navigation remain. |
| `{before,after}-orders-{320,390,760,761,1020,1021,1440,2560}.png` | The same first order remains visible on desktop. Above 1020 px the selected item hosts the filters. Compact selectors preserve list space at tablet widths. Narrow views scroll within the table without horizontal page overflow. |
| `after-{orders,cockpit}-open-390.png` | Dark mobile disclosure opens the links above the content. The selection is visible and the disclosure closes after navigation. |
| `after-{orders,offers,deliveries,invoices,backlog}-de-1440.png` | German labels, active list and filter groups remain legible alongside the global sidebar. |

The 390 px pairs use dark mode. Other pairs use light mode. Reviewed focus,
keyboard navigation, list return, table scrolling, group labels and breakpoints.
The underlying table widths and column defaults remain unchanged.

## Review and remaining limits

- Review caught two current-page markers for a selected favorite. Only the
  tree entry now exposes the current page in the Sales rail.
- A collapsed favorites group hid retry after a failed read. A failed request
  now exposes retry, keeps filters and withholds unauthorized links. A browser
  test aborts the first read, then retries against the real API.
- Visual review found that filter stacks displaced the table at 761–1020 px.
  Compact controls now extend to the rail breakpoint. The screenshots were
  repeated at those widths.
- Existing browser checks needed the new explicit operations entry. Older
  assertions now verify the unit-bearing line, the saved revision and status
  and the specific ERP supplier dispatch link.
- The scope ends with navigation. No new Logistics booking, AP06 handoff,
  order column redesign or production acceptance. The next task is AP08-UX.02
  and remains TODO. To roll back, revert the local evidence commit and then
  the implementation commit. No schema reversal is required.

## Checks

Node 24.18.0, pnpm 11.19.0, isolated PostgreSQL database
`orbit_test_eds_orbit_79149e` and worktree Redis namespace. All browser
fixtures used synthetic identities, local API port 4321, web port 4320 and
disabled external writes. Runtime files and screenshots are ignored by Git.
The first baseline build reached the default Node heap limit. The baseline
and implementation builds succeeded with the heap setting below.

```sh
export NODE_OPTIONS=--max-old-space-size=12288
pnpm install --frozen-lockfile
pnpm db:generate
node scripts/test-db-for-worktree.ts
pnpm lint
pnpm typecheck
pnpm build
pnpm framework:check
PYTHONDONTWRITEBYTECODE=1 python3 scripts/erp-requirements/cli.py validate
PYTHONDONTWRITEBYTECODE=1 python3 docs/erp/requirements/orbit-erp-ap08/validate_package.py
git diff --cached --check
```

All passed. Import boundaries and framework checks had zero violations.
Catalog validation covered 621 statuses. AP08 package validation covered
47 tasks, 13 images and eight fixture cases.

The test wrapper unsets the local browser overrides and runs the root
`vitest run` script via Node with the primary checkout's local environment
file. The repository setup selects the worktree test database and queue scope.

```sh
bash .runtime/vitest.sh apps/web/src/platform/erp/navigation.test.tsx \
  apps/api/tests/erp-favorites.integration.test.ts apps/api/tests/sales-{backlog-reader,cockpit,delivery-list,offer-workspace,order-list}.integration.test.ts \
  packages/studio/src/sales-{order-list,offer-list,deliveries,invoices,backlog,cockpit}.test.ts \
  apps/api/tests/orbit-studio-{personal,profiles,tables}.integration.test.ts --reporter=verbose
bash .runtime/vitest.sh packages/studio/src/sales-offer-workspace.test.ts apps/web/src/platform/erp/navigation.test.tsx --reporter=verbose
bash .runtime/vitest.sh
```

Focused checks passed 72 tests in 15 files plus 10 in two files, including
five repeated navigation tests. The offer table is covered by
`sales-offer-workspace.test.ts`. Total of 77 distinct tests across 16 files.
The full repository suite passed 9,722 tests with 15 skipped across 939
files (938 passed and one skipped). Duration was 3,503.57 seconds. The
PostgreSQL driver emitted concurrent-query deprecation warnings. The
generated knowledge evaluation timing report was excluded from the change.

### Browser runs

Across the final runs there were 52 passing browser checks. This counts 33
Chromium Studio cases, three WebKit navigation checks, six native and
unlicensed checks, eight legacy Sales cases, the product case and the
operations pilot. Earlier repeated runs and the extra alias probe are excluded.

The web process ran from `apps/web` with
`ORBIT_API_ORIGIN=http://127.0.0.1:4321 node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 4320`.
Commands below ran at the root. Serve calls ran in a separate terminal and
were stopped before switching modes. The matching visual pairs used the
initial Studio seed before the test mutations. The final Finance run used a
fresh isolated seed.

```sh
export PLAYWRIGHT_BASE_URL=http://localhost:4320
export E2E_AP08_MODE=studio E2E_AP08_RETURNS=1 E2E_SEED=.runtime/ap08/browser-user.json
node --import tsx scripts/ap08-order-list-fixture.ts seed
node --import tsx scripts/ap08-order-list-fixture.ts serve
node --import tsx .runtime/screens.ts before
node --import tsx .runtime/screens.ts after
node --import tsx .runtime/extra.ts
pnpm test:e2e ap08-{order-list,order-preferences,order-record,offer-work-tabs,position-editor,work-tabs,sales-quantities,cockpit}.spec.ts
pnpm test:e2e ap08-sales-navigation.spec.ts
PLAYWRIGHT_BROWSER=webkit pnpm test:e2e ap08-sales-navigation.spec.ts
bash .runtime/fallback.sh

node --import ./.runtime/ap02-init.mjs --import tsx scripts/ap02-browser-fixture.ts seed
node --import ./.runtime/ap02-init.mjs --import tsx scripts/ap02-browser-fixture.ts serve
E2E_AP02=1 E2E_INVENTORY=1 E2E_AP02_DIRECT=1 E2E_SEED=.runtime/ap02/browser-user.json \
  pnpm test:e2e ap02-{direct-fulfillment,partner-commitment-block,sales-customer-conditions,sales-delivery-details,sales-document-addresses,native-customer-offer}.spec.ts sales-{trade-sets,article-relations}.spec.ts
E2E_AP02=1 E2E_INVENTORY=1 E2E_AP02_DIRECT=1 E2E_SEED=.runtime/ap02/browser-user.json pnpm test:e2e sales-trade-sets.spec.ts

export E2E_AP08_INVOICE_ISSUANCE=1
node --import tsx scripts/ap08-order-list-fixture.ts seed
node --import tsx scripts/ap08-order-list-fixture.ts serve
E2E_AP08_INVOICE_ISSUANCE=1 E2E_INVENTORY=1 pnpm test:e2e \
  ap08-{order-list,order-preferences,order-record,offer-work-tabs,position-editor,work-tabs,sales-quantities,cockpit,sales-navigation,order-revision}.spec.ts product-operations.spec.ts
```

- Initial Chromium Studio regression passed 27 tests. Finance issuance and
  the disabled-designer variant were conditionally skipped in that mode.
- All three new navigation scenarios passed independently in Chromium and
  WebKit. The disabled Studio and unlicensed modes each passed three checks.
  The local fallback script started each mode and ran
  `pnpm test:e2e ap08-sales-navigation.spec.ts ap08-order-list.spec.ts -g 'opens only|keeps the native worklist|pages real orders'`.
- All eight older Sales and customer scenarios passed across the corrected
  run and the trade-set rerun. Partial cancellation now goes through the
  existing order record and revision preview. Back in the original operations
  view, three ordered sets show one delivered, one outstanding, one reserved
  and one canceled. The reserved set is part of the outstanding quantity.
- The global alias check passed after allowing the normal local sign-in
  throttle to expire. `/finance/sales?offerDraft=…` preserved the project,
  draft query, form and selected native entry.
- One combined run exposed a timing-sensitive keyboard test and a mismatch
  between the product scenario and the high-volume project. The keyboard
  case now types the identifying customer prefix and verifies the F2 search
  before pressing Enter. The product test uses the same AP08 fixture's
  smaller Inventory and Logistics project (`positionProjectId`), as the
  legacy `salesOverview` reader still takes at most 100 orders and 100 offers.
  This existing limit is unchanged. The paginated Orders test independently
  verifies lookup beyond the first 100 rows.
- The final clean-seed Chromium regression passed 33 Studio cases with
  one off-mode skip covered separately. The product rule and recall case
  passed and all eight AP02 and Sales scenarios passed together.
- The older operations pilot also passed. Its isolated local seed is a copy
  of `scripts/seed-sales-operations.ts` with the current project and organization
  modules enabled for the synthetic workspace and a separate output file.
  It uses test mode and the database file backend with an ephemeral local key.
  The test verifies a French revision and archived PDF, five ordered, three
  delivered, two reserved, a separate invoice handoff, EUR 357.00 and the
  same receivable on replay. The remaining pilot checks passed at five widths.

Final commands, with the same browser origin and separate serve terminals,
were run as follows. The local wrapper rebuilds the isolated seed, selects
the product project and switches API fixtures between suites.

```sh
bash .runtime/final-browser.sh
# AP08 and product invocations inside the wrapper
E2E_AP08_INVOICE_ISSUANCE=1 pnpm test:e2e \
  ap08-{order-list,order-preferences,order-record,offer-work-tabs,position-editor,work-tabs,sales-quantities,cockpit,sales-navigation,order-revision}.spec.ts
E2E_SEED=.runtime/ap08/product-browser-user.json E2E_INVENTORY=1 pnpm test:e2e product-operations.spec.ts
# Same eight AP02 and Sales specs as above
node --import tsx .runtime/check-alias.ts
node --import ./.runtime/eop-init.mjs --import tsx .runtime/eop-seed.ts
node --import ./.runtime/eop-init.mjs --import tsx .runtime/eop-serve.ts
E2E_SEED=.runtime/eop-user.json E2E_OPERATIONS=1 pnpm test:e2e sales-operations.spec.ts
```

Local logs under `.runtime/` include `accept-studio.log`, `accept-product.log`,
`accept-ap02.log`, `eop3.log`, `alias2.log`, `webkit.log`, `native.log` and
`unlicensed.log`. Local helpers and temporary credentials are excluded from
the commits.
