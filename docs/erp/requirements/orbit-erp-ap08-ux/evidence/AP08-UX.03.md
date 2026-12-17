# AP08-UX.03 · Shared Sales document header

| Local checkpoint | Value |
| --- | --- |
| Date | 2026-12-16 |
| Status | DONE · locally accepted |
| Start HEAD | `eb4cffaf419ac082e03afecc60bbee137e62cab6` |
| Implementation | `7e2a94187cdb7fe6966aca2634d03cd1fedb613b` |
| Requirement | SAL-001, native Sales records and follow-up navigation |
| Delivery | Local branch `codex/orbit-ap08-ux-03`, no merge, push or deployment |

## Preflight

The clean, isolated Orbit worktree included the two accepted local UX tasks.
The remote main checked at intake was still the brief's baseline
`b1bf1fe28a84e0dad4959a1dbc17744670ea2475`. The website checkout and the
unrelated local changes in the primary Orbit checkout are outside this task.
The [AP08 v2 register](../../orbit-erp-ap08/STATUS.json) retains 45 completed
tasks and the two AP06 dependencies AP08.38 and AP08.39.

Reviewed the root and web instructions, Orbit UI and ERP skills, design
system, navigation, Studio runtime, Sales module contracts, acceptance
evidence and original images. The main risks were suggesting a blocked write,
losing native confirmation or retry state and exposing another module's
data. The implementation uses additive read fields and existing protected
commands. No new dependencies, permissions, flags or migrations. A rollback
would revert the local commits together. Before reverting any later
installation, check published layouts for the five optional fields.

## Acceptance

- `apps/web/src/modules/sales/document-header.tsx` and its CSS module render
  the document identity, customer, dates, currency basis, independent states,
  next action and any blocker. Quick and full records share the same logic.
  Secondary actions use a disclosure with four named groups. Empty groups
  disappear. Studio tools and return links remain directly accessible.
  Native controls stay mounted while collapsed. Escape closes the disclosure
  and restores focus. Open dialogs handle Escape themselves.
- `offer-record.tsx` and `offer-header.ts` use the current revision, validity,
  release, acceptance, linked order and write access. A superseded revision
  leads to the current offer. Rejected and expired offers retain the revision
  path. Acceptance and order creation keep their native confirmation and
  approval previews.
- `order-record.tsx` and `order-header.ts` distinguish unsaved changes,
  release, discount approval, prepayment, stock shortages, delivery, service,
  direct sale and free replacements. A hold points to the relevant request
  or Finance receipt check. A stock shortage prioritizes reservations.
  Purchasing and direct supplier dispatch keep their own authorization
  and dialogs. One completed delivery can lead to invoice creation only
  after the native context confirms remaining billable quantities. Multiple
  deliveries lead to the registered related documents section when available.
  The user chooses the source. Unavailable or uncertain context never
  initiates billing.
- `delivery-record.tsx`, `invoice-record.tsx`, `invoice-draft.tsx` and
  `billing-header.ts` use posted delivery quantities, native invoice drafts,
  verified invoice origins, PDF availability and the authorized accounting
  and settlement projections. Historical invoices retain their read path.
  An ambiguous historic allocation cannot initiate handoff or payment.
  The issue action requires the current source balance unless the user
  retries the original uncertain request. No operation runs on opening a
  record.
- `apps/api/src/modules/sales/record.ts` reuses the order list's effective
  net calculation, after discounts and cancellations. Delivery net uses
  booked quantities and their own sold prices, matching the invoice draft
  source. Missing, duplicate, inconsistent or mixed-currency associations
  yield no total. The delivery projection does not add unit prices.
  Offers and invoices label gross totals. The paid or open amount is a
  separate Finance value. The schema, OpenAPI and client are updated.
- `order-list-operations.ts` shares frozen-unit, component, reservation and
  shipment logic with the worklist. Inventory and Logistics checks stay in
  the owning modules. Reads use the current tenant, project and order. The
  shipment summary also requires a matching delivery and order line.
  Delivery is not evidence of transport. No carrier handoff was added.
  The extra reads are bounded per record, with no request loop per line.

### Example

The same local order had ten cases at EUR 126.50 and two hours of instruction
at EUR 59.00. The net value was EUR 1,383.00. Six delivered cases produced
a delivery net of EUR 759.00. The remaining four cases were reserved.
The header showed 6/10, never 6/12. The next step was preparing the
remaining delivery, with service recording and reservation management
still available. Separate persisted tests cover a shortage before receipt,
a fully delivered single source and distinct deliveries of six and four.

## Studio

[Coverage](../studio-ap08-ux.03-coverage.json) maps all eight quick/detail
views, dependencies, native actions and the editor exceptions. The new
optional read fields are `sales.offer.createdAt`, `sales.order.netValue`,
`sales.order.availability`, `sales.order.shippingStatus` and
`sales.delivery.netValue`. Registered placement is independent of mandatory
identity and protected actions. Private revisions, personal preferences,
process profiles, table IDs and saved configurations are unchanged.

`packages/studio/src/sales-document-header.test.ts` checks registry coverage,
the three order starters, draft contracts and localized standard layouts.
An additional comparison loaded the original layout factories from
`git show eb4cffaf:packages/studio/src/<file>.ts` and called
`validateStudioLayout(view, original, "publish")` against the new registry.
All 28 DE/EN layouts remain publishable. Removing only the optional additions
from the new read layouts reproduces the previous standards. Draft layouts
are identical.

## Visual review

The approved [order reference](../../orbit-erp-ap08/references/primary/02-order-record.png)
and supplementary boards 04 and 06 informed the hierarchy, one blue next
step, compact metadata and separate operational states. The Orbit shell,
record rail, native controls, tab order and responsive tables remain in
place. The comparison uses local application screenshots only.

Local files under `.runtime/ux03/` are ignored by Git. `abnahme.html` opens
the paired images at original size. The synthetic user and document IDs are
the same in both runs. Before uses the AP08-UX.02 build. After uses this
task's optimized build. Each image is 900 pixels high.

| Pattern after the prefix `before-` or `after-` | Widths in pixels |
| --- | --- |
| `order-{detail,quick}-WIDTH.png` | 320, 390, 760, 761, 1440, 1536, 2560 |
| `{offer,delivery,invoice}-{detail,quick}-WIDTH.png` | 320, 390, 760, 761, 1440, 2560 |
| `{draft,legacy}-detail-WIDTH.png` | 320, 390, 760, 761, 1440, 2560 |

Dark mode uses 390 and 1536 pixels. Additional open-group images use
`group-{order,offer,delivery,invoice,draft,legacy}-{1440,390,320}.png`.

## Review and fixes

- On the first build the unresolved reservation message was hidden on return
  from Quick to detail after a lost response. Unfinished native attempts now
  open the secondary controls on return. The original recovery assertion
  stays in place. The same request can be checked without a duplicate write.
- Service resource refresh could move an active control between parents.
  The record keeps its recording dialog mounted across a quantity rejection.
  Procurement stays in its group so refreshing the purchasing view preserves
  the receipt. No new mutation or retry behavior was introduced.
- A saved, single-source invoice draft originally offered issuance before
  rechecking the remaining quantity. A delayed real GET now tests that the
  button stays disabled until the checked context returns. Existing retry
  tests simulate losing the response after a real local write.
- The initial 320 px layout wrapped both action buttons. The compact trigger
  keeps its accessible name and keyboard behavior. Native modal focus and
  dialog Escape handling are excluded from the disclosure's keyboard logic.
- The position and offer browser runs exposed timing races in the original
  tests. Wait for the real catalog option before Enter and for address loading
  and recalculated totals before saving the revision. No production editor
  shortcut or fixed sleep was added.

### Visual findings

At 1440 × 900 the partial order used to offer six actions side by side,
with confirmation highlighted. The new first row prioritizes the remaining
delivery. The amount, date, progress, reservation and invoice state are
visible above both positions. The additional facts move the table down
roughly one text row. At 320 px a long order number wraps, the second
trigger contracts to an ellipsis and the facts wrap into fewer columns.
In the 390 px dark Quick pane the action and all order facts fit above the
Studio controls. The original positions table still scrolls in its own
container and long descriptions wrap. On compact screens the user scrolls
within the pane to reach lower groups and positions.

All 62 final captures had a page width equal to the viewport. The 36
measurements with action groups expanded (six document states at 320,
390, 760, 761, 1440 and 2560 px) found no lateral page or header overflow
and no clipped controls. The comparison index decoded all 124 PNGs at the
expected dimensions in Chromium. The expanded groups show keyboard focus
in both themes. The historical invoice shows its unavailable total separately
from its known open balance and explains the ambiguous source.

## Local verification

Used Node 24.18.0, the existing worktree, its isolated PostgreSQL test
database and Redis namespace. The primary checkout's local environment
was loaded for the repository runner. No credentials enter the evidence.
The API client was regenerated against local configuration. The generated
diff is limited to Sales record fields.

```sh
node scripts/test-db-for-worktree.ts
APP_ORIGIN=http://localhost:4310 ORBIT_CONFIG_FILE="$HOME/EDS-Labs/Development/EDS-Orbit/.runtime/local.env" pnpm api:generate
pnpm typecheck
pnpm lint
pnpm build
node --import tsx .runtime/ux03/header-compatibility.mjs
bash .runtime/vitest.sh apps/api/tests/sales-{order-list,delivery-list,consolidated-delivery}.integration.test.ts \
  apps/api/tests/orbit-studio.integration.test.ts apps/web/src/modules/sales/{offer,order,billing}-header.test.tsx packages/studio/src/
source .runtime/ux03/validator.sh
bash .runtime/vitest.sh apps/api/src/modules/sales/xrechnung-xml.test.ts apps/api/tests/sales-xrechnung.integration.test.ts \
  packages/studio/src/sales-xrechnung.test.ts apps/web/src/modules/sales/invoice-xrechnung.test.tsx
bash .runtime/vitest.sh --reporter=verbose
```

Type checks, lint, import boundaries and the optimized build passed. The
focused final run passed 267 tests in 33 files. The XML run passed 15 tests
in four files. The first local XML attempt lacked a validator and correctly
returned HTTP 503. The local validator setup uses OpenJDK 21, KoSIT 1.6.3
and XRechnung 3.0.2 rules dated 2026-08-31. Both downloads matched the
SHA-256 values in [AP08.37](../../orbit-erp-ap08/evidence/AP08.37.md).

The wrapper calls the same Vitest runner as `pnpm test`. An early run
started during development reported a mismatch in order projection.
The full order integration file passed in the fresh focused process.
The earlier process was stopped and the entire suite restarted on the final
application code, with XML validation configured. Later changes added
Playwright assertions only. Those ran separately in the browser.

The complete run finished in 3,801.35 seconds. All 9,787 executed tests
passed across 942 files. Nine tests skipped by configuration. Two are
opt-in Inventory benchmarks and seven require the separate n8n customer
context environment. No Sales test skipped. The PostgreSQL driver reported
concurrent-query deprecation warnings. The generated knowledge evaluation
timing report was excluded from this task.

### Browser verification

Playwright used the optimized app at `http://localhost:4320` and the real
local API on port 4321. The fixture restricts the database to this worktree
and disables external writes. Use the same environment for seed, serve
and the tests. Start a fresh fixture for each special configuration.

```sh
export E2E_AP08_MODE=studio E2E_AP08_INVOICE_ISSUANCE=1 E2E_AP08_RETURNS=1
export E2E_SEED=.runtime/ap08/browser-user.json PLAYWRIGHT_BASE_URL=http://localhost:4320
export APP_ORIGIN=http://localhost:4320 ORBIT_API_ORIGIN=http://127.0.0.1:4321
node --import tsx scripts/ap08-order-list-fixture.ts seed
node --import tsx scripts/ap08-order-list-fixture.ts serve
# In another terminal with the same variables
pnpm test:e2e ap08-document-header.spec.ts
# Reseed between runs
PLAYWRIGHT_BROWSER=webkit pnpm test:e2e ap08-document-header.spec.ts
```

The following rows list the executed spec suffixes for
`pnpm test:e2e ap08-<suffix>.spec.ts`. Commas group files run together.
Counts cover the final optimized application only. Local logs and fixture
commands are in `.runtime/ux03/` under the row names and in `runner.sh`,
`accept3.sh`, `extra.sh`, `repair.sh`, `xml.sh` and `remaining.sh`.

| Run | Spec suffixes | Passed |
| --- | --- | ---: |
| `header3` | document-header | 3 |
| `offers3` | offer-lifecycle | 2 |
| `orders3` | order-record, order-operations, order-reservation, order-revision, order-confirmation | 12 |
| `bills3` | invoice-draft, invoice-issue | 4 |
| `returns3` | partial-returns, replacements | 5 |
| `core3` | core-acceptance, delivery-assistant, consolidated-delivery | 5 |
| `advance2` | advances, discount-approval, process-profiles, final-invoice | 11 |
| `service3` | service-billing, immediate-sale | 5 |
| `output2` | document-output | 2 |
| `purchase2` | procurement | 2 |
| `milestone2` | milestone-billing | 2 |
| `followup2` | delivery-followup | 3 |
| `customer-sales3` | customer-sales | 3 |
| `refunds3` | refunds | 2 |
| `settlement3` | settlement | 2 |
| `xrechnung3` | xrechnung | 2 |
| `correction3` | correction | 2 |
| `viewer4` | order-draft, work-tabs, offer-work-tabs | 10 |
| `positions3` | position-editor | 3 |
| `flow3` | document-flow | 4 |
| `grouped3` | consolidated-invoice | 2 |
| `sources3` | invoice-allocations | 2 |
| `cartons3` | sales-quantities | 2 |
| `representatives3` | representatives | 3 |
| `recurring3` | recurring-orders | 2 |
| `batches3` | delivery-batch | 4 |
| `backlog3` | backlog | 2 |
| `cockpit3` | cockpit | 4 |
| `lists3` | order-list, order-preferences, sales-navigation | 11 |
| `listfallback3` | order-list | 1 |
| `safari3` | document-header | 3 |
| `native2` | document-header, order-record, offer-lifecycle, invoice-draft, delivery-assistant | 6 |
| `unlicensed2` | document-header, order-record, offer-lifecycle, invoice-draft, delivery-assistant | 6 |

All 45 AP08 spec files contributed 117 distinct passing scenarios, with
132 successful executions across modes and browsers. The list fallback
case skipped in Studio ran in native mode. WebKit ran the three new header
cases. Chromium repeated six cases in both native and unlicensed modes
with `-g 'next step|verified billing|shares persisted|revises an offer|edits a six-unit|previews, books and replays'`.
These include a stock shortage, partial delivery, full delivery, verified
billing, historical data, offer conversion and invoice editing. The Studio
runs additionally covered access denial, role revocation, project changes,
dirty tabs, design publication, profiles, restore and separate delivery
sources. The discount, F06, service and direct-sale cases retained the real
previews and persisted results.

Special configurations set the corresponding `E2E_AP08_` variables to 1.
Advances used ADVANCES. Output used OUTPUT, purchasing used PROCUREMENT and
delivery follow-up used DELIVERY_FOLLOWUP with a separate fixture `worker`.
Financial checks used SETTLEMENT and CORRECTION. Service and immediate sale
used SERVICE_BILLING with RETURNS and INVOICE_ISSUANCE unset to verify the
project without Inventory. ADVANCES, MILESTONE, REPRESENTATIVES, RECURRING
and XRECHNUNG used their respective `browser-<name>-user.json` files, with
the name in lowercase. XRECHNUNG used the same local validator as Vitest.

An initial mixed project had Inventory enabled for the service-only case.
Shared Finance fixtures produced multiple matching balances and HTTP 429.
Fresh synthetic projects with the intended modules resolved both issues
without changing rate limits or relaxing assertions. An older API process
also lacked the new Studio transport field. Restarting it against the same
source as the web build resolved the publication mismatch. The API, worker
and web fixture processes have been stopped.

The revoked-editor check changes the Sales role to viewer during editing.
The API returns 403, the local draft retains the typed description and the
stored draft is unchanged. With fresh permissions the existing Sales route
guard denies both the worklist and the direct record URL. Neither exposes
the header or reference. A first test assumed the viewer could still enter
the list. The final assertion checks the actual restriction. The headless
plan tests separately verify the absence of a write action without write
access. The contextual item test now waits for the new row to receive
focus before filling its quantity, then checks the value before and after
the item dialog. The production editor remains unchanged.

Both scenarios also passed twice more using
`pnpm test:e2e ap08-{order-draft,work-tabs}.spec.ts -g 'rejects a revoked editor|adopts the returned customer' --repeat-each=2`.
These repeats are excluded from the count above.

### Documentation checks

```sh
pnpm framework:check
PYTHONDONTWRITEBYTECODE=1 python3 scripts/erp-requirements/cli.py validate
PYTHONDONTWRITEBYTECODE=1 python3 docs/erp/requirements/orbit-erp-ap08/validate_package.py
git diff --cached --check
```

All checks passed. The UX status register is separate from AP08 v2.

## Boundaries

The next planned task is AP08-UX.04. It remains unstarted. There is no
new shipment handoff, production release, external dispatch or live
acceptance. The original AP06 dependencies remain open.
