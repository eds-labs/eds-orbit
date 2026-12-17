# AP08-UX.07 · Sales cockpit worklist

| Local checkpoint | Value |
| --- | --- |
| Status | DONE · locally accepted |
| Branch | `codex/orbit-ap08-ux-07` |
| Start | `18fda6b1`, locally accepted AP08-UX.06 |
| Implementation | `722ce80a625c732a84254bd7abfdd4e33f68cac5` |
| Environment | Isolated local PostgreSQL and Redis with synthetic Sales records |
| Requirements | UX-011 and ARC-005 for the AP08 Sales cockpit |

The branch continues from the accepted UX sequence. Its common ancestor with
the checked `origin/main` is the package's AP08 baseline `b1bf1fe2`. Remote
main was `4039c517` during preflight.

## Worklist

The Sales landing page opens the existing cockpit. Its native count strip
filters the worklist directly. The scoped reader counts tasks after authorized
search and team filtering. The active task type and page select which of
those tasks appear in the table. The status shows the total for the current
selection. Zero is shown for an authorized category without matching work.
When filters or refresh trigger a request, the old numbers are masked and the
activated filter remains focused.

The priority-ordered standard table keeps its next action in view at the
1440 px desktop width. The native row shows the record, current reason,
relevant customer, team or assignee and due date when the source provides one.
Stock rows retain the article and exact unit. The reference column uses the
frozen customer from the scoped order or offer projection. The stock
shortage opens its order and position in the existing procurement view.
The same route from the backlog retains the previous search and row
selection when returning. The order and Purchasing modules apply the
current permission and activation rules.

The tested task sources include released offers, order release and discount
approvals, stock shortages, available stock, unbilled deliveries and open
Finance balances. The actual Sales or Finance workflow determines when the
task leaves the queue.

## Studio

The existing Sales cockpit target and Studio table own this view. The
registry keeps its table and view IDs, protected columns, filters and sort
contract. The standard gives the record and cause more room. The task type remains
available through the column settings, and the type and team filters
are under More filters. Published layouts retain their own visible
controls, and the same
configurable table remains available through the existing profile resolver.
The standard works regardless of Designer access.

[Studio coverage](../studio-ap08-ux.07-coverage.json) describes the
native counts, scoped sources and protected actions. The project keeps the
dashboard and widget registries and their existing contracts.

## Original visual references

The tracked images match the downloaded AP08 v2 originals byte for byte.

- [Cockpit and backlog board](../../orbit-erp-ap08/references/supplementary/08-cockpit-backlog-board.png)
- [Backlog and assistant board](../../orbit-erp-ap08/references/supplementary/09-backlog-assistant-board.png)

## Visual review

The local comparison is at `.runtime/ux07/abnahme.html`. The two builds
load the same authenticated fixture. The order and offer record hashes
match, and the authorized worklist contains the same task identities.
Samples use a mix of stock, order, offer and reconciliation work.

| View | Widths in pixels |
| --- | --- |
| Cockpit, all tasks | 320, 390, 760, 761, 1440, 2560 |
| Cockpit, stock-available filter applied | 390, 1440 |
| Backlog, shortage and next action | 390, 1440 |

The ten pairs share a 900 px height. The 390 and 2560 px captures use dark
appearance. The desktop cockpit exposes the next action without scrolling
the table horizontally at 1440 px. The mobile view displays the first task
on the initial screen and retains a visible focus outline on the activated
count. The wide backlog table scrolls within its own region. An additional capture
shows the exact shortage position selected in the owning order.

## Local verification

The workspace passed `pnpm lint`, `pnpm typecheck`, the optimized
`pnpm build`, the final web build, `pnpm framework:check`, the requirements
catalogue and the AP08 package validator. `pnpm api:generate` refreshed the
OpenAPI document and typed client. The old AP08-UX.06 layouts for both affected
tables validated against the current registry with their original protected
columns, pagination, filters and sorts.

The affected regression run passed 321 tests across 40 files, including the
access matrix, row-level tenant isolation, Sales records and Studio.
The focused cockpit, backlog and Studio integration run passed 28 tests
across six files. Five additional API tests verified discount approvals.
The optional repository-wide run was stopped after selecting these affected
suites as the local test scope. The previous AP08-UX.06 runs are documented separately.

| Browser coverage on the local optimized build | Passed |
| --- | ---: |
| Chromium, cockpit actions, Finance, project and organization isolation, Studio layout | 6 |
| Chromium, backlog with Purchasing off and purchasing paths with the module on | 4 |
| Chromium, Sales navigation and discount approvals | 6 |
| Chromium, native Sales and no Designer licence | 6 |
| WebKit, stock, offer and project worklists | 3 |
| **Total** | **25** |

The initial project-switch check expected a reference on the draft create
response. It passed after reading the canonical Sales record reference.
The acceptance uses persisted results after stock receipt, actual allocation
and Finance payment. The table and count agree after filtering. A booked
allocation disappears from the relevant view while a different order
position remains. Organization and project changes show the correct
worklist. A Sales-only project and an actor without Finance access omit
the applicable source counts. The backlog and cockpit links open the
exact order and line with Purchasing available and show the scoped
unavailable state when it is off. Browser logs and the runner are in
`.runtime/ux07/`. The paired views use the baseline and final optimized
web builds with the same fixture from `scripts/ap08-order-list-fixture.ts`.


## Review and rollback

Risk is high in the local environment because the cockpit reads
permission-dependent customer, Inventory and Finance data and leads into
existing booking and procurement workflows. The primary profile is
web frontend with backend API and tenant-isolation rules for the query.
The Next.js and Fastify stack is the existing web-next-custom-postgres
preset. The scoped API adds optional customer and position context.
The schema and generated OpenAPI and client output describe the same
additive response. The backend applies source and target authorization,
while the native owning actions retain their existing write checks.
Rollback is a local revert of the implementation commit.

The next task in the package is AP08-UX.08.
