# AP08-UX.02 · Operational order list

| Local checkpoint | Value |
| --- | --- |
| Date | 2026-12-16 |
| Status | DONE, locally accepted |
| Start HEAD | `ceba5b78479e79e1268f9213c913f42497c23fc2` |
| Implementation | `a834b48b563705aa2dbebce6163c2308b6e129d3` |
| Requirement | SAL-001, existing order list and return from the record |
| Delivery | Local branch `codex/orbit-ap08-ux-02`, no merge, push or deployment |

## Preflight

The clean, isolated Orbit worktree included the locally accepted AP08-UX.01
on top of the brief's base. The checked remote main was still
`b1bf1fe28a84e0dad4959a1dbc17744670ea2475`. The primary checkout's unrelated
edits and the website workspace are untouched. The [AP08 v2 register](../../orbit-erp-ap08/STATUS.json)
retains 45 completed tasks and the two AP06 dependencies AP08.38 and AP08.39.

Reviewed the root and web instructions, Orbit UI and ERP skills, design system,
navigation, Studio integration and AP08 UI, module and Studio contracts.
The plan covered the authorized read model, the native worklist and its Studio
definition, real browser flows and a matched visual comparison. The main risks
were exposing optional module data, confusing stock coverage with permission to
ship, and losing a user's working context. No migration, additional permission,
external write or flag is needed. Roll back the local change by reverting its
commits together. Check any layouts saved with the added fields before reverting
a future installation to an older Studio registry.

## Acceptance

- The existing Sales orders GET scopes the search to the workspace, project
  and optional customer. The SQL statement calculates overlapping groups before
  paging. Status counts honor the selected group, group counts honor the
  selected status, and both honor search. The delivery date sort keeps missing
  dates last in both directions and uses ID to break ties. Page size stays
  bounded at 100. OpenAPI and the generated client include the new fields.
  The MCP and Assistant tool retains its existing filters, sorts and response
  allowlist.
- The value is **net in the order currency**. Drafts use the validated draft
  snapshot. Committed lines use effective unit prices after discounts and
  quantities less cancellations, including fulfilled quantities. Sales rounds
  at line level. No FX conversion, floating point sum or sorting across
  currencies. Invalid or absent values remain unavailable. A missing promise
  has no date. Origin comes from an offer, a direct sale, a replacement or an
  order draft when known. There is no inferred Commerce source.
- Fulfillment counts non-canceled lines, with partially fulfilled lines shown
  separately. A delivery reference and remaining warehouse work identify a
  partial delivery. The optional Recorded shipments column shows only linked
  outbound parcels for matching order lines, including parcels covering part
  of the order. Different states appear as mixed. Missing links, unsupported
  states or missing Logistics access give Unavailable. No tracking identifiers
  enter the list. Payment retains its separate Finance gate.
- Shortages compare outstanding physical demand after own reservations with
  free stock at each authorized position. Frozen unit ratios and set components
  are converted before grouping demand by order and stock position. Unresolved
  demand is unavailable. Services and direct fulfillment do not use warehouse
  stock. Without Inventory access both stock group counts are unavailable and
  the controls are disabled. The list still explains Sales-owned issues.
- Clarification covers drafts awaiting release and open orders with a missing
  release, shortage, review requirement or overdue promise in project time.
  The first applicable reason is shown. Deliverable means an open, released
  order has all remaining physical goods covered by reservations or free stock
  and no detected review hold. A late order can therefore belong to both
  groups. Advance controls and potentially applicable inventory restrictions
  trigger conservative review. Each order is assessed independently against
  the same stock. Only the native workflow can check actual eligibility and
  act. The list neither allocates stock nor asserts dispatch clearance.
- The native search, filter summary and reset share the existing Sales context
  tree. Selecting a record opens the resizable Quick pane. Checkboxes mark
  eligible orders independently. One visible marked order takes precedence for
  delivery preparation. Multiple marks lead to the existing batch or
  consolidated preview. Off-page selections are disclosed. Completed orders
  retain access to batch history. Booking, reconciliation and mutation guards
  remain with the native actions.

## Studio

[Coverage](../studio-ap08-ux.02-coverage.json) maps all 15 columns, three
filters, six work groups, five sorts, three starter profiles and the native
exceptions. The IDs `sales.order.list` and `sales.orders` and layout schema 1
remain stable. Standard visibility includes 12 columns before permission
checks. Source, recorded shipments and release source are optional. Older
publications and personal preferences retain their placements. Quick and full
record layouts keep their independent keys. Short toolbar labels are opt-in
and keep the existing accessible names.

## Visual review

The approved [variant 1](../../orbit-erp-ap08/references/primary/01-order-workspace.png)
and the orders panel on the [concept board](../../orbit-erp-ap08/references/supplementary/04-all-concepts-board.png)
informed the tree, compact controls, contextual selection strip, progress
indicators and horizontal divider. Orbit keeps its native shell, permission
checks and controls. The list uses sales net amounts and per-line progress
because mixed units and missing tax details preclude a single quantity or
reliable gross total across all orders.

The local comparison index is `.runtime/ux02/abnahme.html`.
Local PNG pairs under `.runtime/ux02/` use the same synthetic projects, user,
server configuration and viewport on the baseline and final builds. Expand
each brace group to individual filenames. Heights are 900 CSS pixels. Widths
390 and 1536 use dark mode, the other widths use light mode.

- `{before,after}-orders-{320,390,760,761,1020,1021,1440,2560}.png`
  show 126 orders in German, including long company names and missing dates.
- `{before,after}-stock-{390,1440,1536,2560}.png` show the same ten released
  orders in English with three shortages, two partial deliveries, seven
  covered orders and four needing clarification. One overdue order has stock.
- `{before,after}-quick-{320,390,760,1440,1536,2560}.png` show the same
  keyboard-selected order. Additional scrolled views use
  `{before,after}-{orders,quick}-rows-{320,390}.png` and
  `{before,after}-stock-rows-390.png`.
- Additional German checks on the final build are
  `accepted-de-{quick,review,selection}-1536.png` and
  `accepted-de-quick-320.png`. Two selected records expose the batch and
  consolidation previews. The clarification group distinguishes an overdue
  promise from a goods shortage.

The first German table moved from y=399 to 248 at 1440. Its first row fell
from 67 to 33 px. On the ten-order project, Quick content moved from y=920 to
524. Four compact rows, the resize handle and the start of the line items
are visible together. At 2560 all standard columns fit. At narrower desktop
sizes the table retains horizontal scrolling for additional columns.
Long references and names use ellipses with full titles, a full accessible
order name and a Studio wrap option. Mobile rows wrap names and references
without horizontal table scrolling. At 320 and 390 the table starts at
y=608, down from 1005 and 901 respectively. Quick remains below the list
on phones. Native record tabs and detailed line tables retain their own
scrolling. Reviewed the focus outline, partial stripe, active selection,
counts, filters, empty and unavailable states in the real application.

The selected order contains 11 pieces at 141.50 EUR plus two service hours at
59 EUR, a net value of 1,674.50 EUR. Three pieces were delivered in Sales and
eight remain reserved. The list reports zero of two lines complete, one
partial. No parcel status is inferred from this delivery.

## Review and fixes

- Initial mobile cards inherited the fixed Studio cell widths. Reset those
  widths only inside the stacked order list, retain large checkbox targets
  and check scroll width at both phone sizes. Adjusted selection and progress
  widths after reviewing the German header and English partial label.
- Recognize no-charge replacements as a known origin before testing for a
  draft request. Include drafts needing release in clarification as in the
  cockpit. Keep unlinked outstanding demand out of the covered group. Name
  the shipment column for recorded parcels to avoid implying every unit on
  the order was dispatched.
- Keep the existing batch history reachable after completed deliveries.
  Earlier tests marked a closed order. They now assert it cannot be marked,
  select an open one, and still exercise opening the closed record.
- Navigation restores the focused order, working query, page, marked rows,
  vertical scroll and horizontal scroll. The browser check sets offsets to
  94 and 76 px and verifies both after return.

## Local verification

Used Node 24.18.0 and the existing worktree dependencies. The preceding
task had already initialized the isolated test database and queue scope.
The browser API used the AP08 fixture with synthetic users, the test
carrier and external writes disabled. Local runtime logs, paths and
screenshots are ignored by Git.

```sh
export NODE_OPTIONS=--max-old-space-size=12288
APP_ORIGIN=http://localhost:4310 ORBIT_CONFIG_FILE="$HOME/EDS-Labs/Development/EDS-Orbit/.runtime/local.env" pnpm api:generate
pnpm lint
pnpm typecheck
pnpm build
pnpm framework:check
PYTHONDONTWRITEBYTECODE=1 python3 scripts/erp-requirements/cli.py validate
PYTHONDONTWRITEBYTECODE=1 python3 docs/erp/requirements/orbit-erp-ap08/validate_package.py
git diff --cached --check
```

The client regenerated successfully. Lint and import boundaries, both
typechecks, production build and framework checks passed. Catalog validation
covered 621 requirements and statuses. The unchanged AP08 package passed
validation for 47 tasks, 13 images and eight fixture cases.

### Browser checks

The server and web commands below ran in separate local terminals. A new
fixture was seeded for each regression batch. For visual acceptance the
initial user was retained in `.runtime/ux02/visual.json`. The ten additional
orders were created once with real inventory, draft, release, reservation and
delivery requests before baseline capture. The two builds read that same
project. No business mutations took place between paired captures.

```sh
export APP_ORIGIN=http://localhost:4320 PLAYWRIGHT_BASE_URL=http://localhost:4320
export ORBIT_API_ORIGIN=http://127.0.0.1:4321 E2E_SEED=.runtime/ap08/browser-user.json
export E2E_AP08_MODE=studio E2E_AP08_RETURNS=1 E2E_AP08_INVOICE_ISSUANCE=1
node --import tsx scripts/ap08-order-list-fixture.ts seed
node --import tsx scripts/ap08-order-list-fixture.ts serve
(cd apps/web && node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 4320)
E2E_SEED=.runtime/ux02/visual.json node --import tsx .runtime/ux02/visual-data.ts
E2E_SEED=.runtime/ux02/visual.json node --import tsx .runtime/ux02/visual.ts before
E2E_SEED=.runtime/ux02/visual.json node --import tsx .runtime/ux02/visual.ts after
E2E_SEED=.runtime/ux02/visual.json node --import tsx .runtime/ux02/extra.ts
pnpm test:e2e ap08-{order-list,order-preferences,order-record,order-operations,sales-navigation}.spec.ts
pnpm test:e2e ap08-{order-draft,work-tabs}.spec.ts
pnpm test:e2e ap08-delivery-batch.spec.ts
pnpm test:e2e ap08-{consolidated-delivery,delivery-assistant}.spec.ts
PLAYWRIGHT_BROWSER=webkit pnpm test:e2e ap08-{order-list,order-preferences,order-record,order-operations}.spec.ts -g 'prioritizes mixed|keeps overlapping|shares persisted|pages real orders'
# Restart seed and serve in each of E2E_AP08_MODE=native and unlicensed.
pnpm test:e2e ap08-{order-list,order-operations,order-preferences,order-record}.spec.ts -g 'prioritizes mixed|keeps overlapping|shares persisted|keeps the native worklist|pages real orders'
```

Final browser coverage comprises 46 passing checks. Chromium Studio counts
17 + 8 + 4 + 3. The fallback-only check skips by design in Studio. WebKit
passed four cases. Chromium native and unlicensed each passed five. Coverage
includes server search through the last page, payment revocation, project
and user isolation, designer publication, profile selection, personal saves,
restore and fallback, missing records, keyboard navigation, unsaved work,
batch previews and real recovery after uncertain booking responses. A new
browser case checks the two 202.00 net orders in different currencies, one
with a partial goods delivery and separate service hours. It also checks
optional column persistence and real module disablement and restoration.

Three early combined-run writes returned HTTP 429. Separate fresh fixtures
and spacing the write-heavy suites cleared these cases with unchanged limits.
The first unlicensed fixture timed out while closing after all five checks.
Both fallback runs were repeated with a 12-second drain interval and exited
cleanly. No fixture server remains running.

### Repository tests

The local wrapper invokes the repository's Vitest runner via Node with the
primary checkout's local environment file. Test setup takes database and
queue settings from this worktree. No external operations were enabled.

```sh
bash .runtime/vitest.sh packages/studio/src/
bash .runtime/vitest.sh apps/api/tests/sales-{order-list,mcp,order-drafts}.integration.test.ts \
  apps/api/tests/customer-return-replacements.integration.test.ts \
  apps/api/tests/orbit-studio-{personal,profiles,tables}.integration.test.ts \
  packages/studio/src/sales-order-list.test.ts --reporter=verbose
bash .runtime/vitest.sh
```

Studio passed 185 tests across 25 files. The focused run on the final
implementation passed 48 tests in eight files. The first complete run
started before review changes and returned the earlier values for
replacement origin, draft clarification and unlinked demand. All three
cases passed in fresh processes. The final complete run used the same
source tree as the implementation commit. All 9,725 executed tests passed.
Vitest skipped 15 tests, reporting 938 passing files and one skipped file
in 3,452.83 seconds. The PostgreSQL driver emitted concurrent-query
deprecation warnings. The generated knowledge evaluation timing report was
excluded from the change. The local comparison index loaded all 50 PNGs
at the expected dimensions in Chromium.

## Boundaries

The original AP06 Commerce dependencies remain open. No carrier action,
fulfillment workflow change, migration or production acceptance is included.
The next planned task is AP08-UX.03. It has not been started.
