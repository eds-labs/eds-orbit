# AP08-UX.16 Sales workflow acceptance

| Item | Value |
| --- | --- |
| Starting revision | `76c757a88c90f35868e9ee071e1624c36e46bad1`, locally accepted AP08-UX.15 |
| Acceptance revision | `5bcab0e703f9aa98b2f479c74c27eaec3ee01422` |
| Status | DONE locally on `codex/orbit-ap08-ux16`. |
| Environment | Isolated loopback Orbit web, API, PostgreSQL and Redis. All business records and credentials are synthetic fixtures. |
| Risk and workflow | High, local acceptance. Web frontend primary, with native Sales, Inventory and Finance API and tenant-isolation checks. Existing Next.js/Fastify/PostgreSQL stack. |
| Studio | [Coverage](../studio-ap08-ux.16-coverage.json) |
| Accountable scope | [AP08-UX.16](../AP08-UX.11-16.md#ap08-ux16--praxisnahe-gesamtabnahme), [AP08 acceptance catalog](../../orbit-erp-ap08/ABNAHME.md), [prior integrated UX evidence](AP08-UX.09.md) and [article reference evidence](AP08-UX.10.md). |

## Order entry and editor workload

Chromium compared the local pre-AP08-UX.11 build at
`f15bce27b93f661aa364f8b04a616cedca58d89b` with the final optimized build.
Both used the same customer, billing address, two article masters and persisted
20- and 50-position visual fixtures. Each timing uses three separate drafts
at 1440 × 900. For entry, the measured interval starts with **New order** and
ends with the successful save response. For edits, it starts with the matching
result already visible and ends when the orders list is visible again. Clicks
count activated targets. Native selections and text entry are recorded as
separate actions. Timings are local automation wall time with immediate text
entry and no operator reading or typing time.

| Case | Browser and API result |
| --- | --- |
| A · Two catalogue articles | Search and select the scoped customer, then the exact stocked and zero-stock article IDs. The saved draft retains its two persisted line IDs, quantities of two each and prices of EUR 25.00 and EUR 10.00. The saved gross total is EUR 70.00 with zero tax. Stock and reservations remain 12/0 and 0/0. |
| B · 20 and 50 positions | The same long draft IDs and persisted fixture amounts were used in both visual builds. The 20-line draft totals EUR 1,200.00 net, EUR 228.00 tax and EUR 1,428.00 gross. The 50-line draft totals EUR 3,000.00 net, EUR 570.00 tax and EUR 3,570.00 gross. A real pointer click on quantity at 320 × 740 and on the additional 350 × 740, 361 × 740 and 391 × 740 checks allowed position 50 to be changed from 2 to 3. The PATCH preserved all 50 line IDs and recalculated the totals to EUR 3,030.00 net, EUR 575.70 tax and EUR 3,605.70 gross. |
| C · Open and return | The current Orders list opens the exact draft directly into its editor. Updating position 20 from quantity 2 to 3 persists a draft with EUR 1,230.00 net, EUR 233.70 tax and EUR 1,463.70 gross. Save & close restores the list search for that draft. |

### Interaction comparison

| Workflow and build | Pointer clicks | Native selections | Text fills | Required section changes | Extra Edit action | Required dialogs | Median duration |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A · Before | 6 | 3 | 11 | 1 | 0 | 0 | 932 ms |
| A · After | 5 | 0 | 7 | 0 | 0 | 0 | 1,608 ms |
| C · Before | 7 | 0 | 1 | 1 | 1 | 0 | 1,281 ms |
| C · After | 2 | 0 | 1 | 0 | 0 | 0 | 688 ms |

Every completed candidate run met the three zero-action targets. The
current UI reduced the entered and selected controls for a new order. The
instantaneous Playwright timing of that path rose with network-backed
customer and article suggestions. Opening, editing and returning was
faster in the measured runs. The historical Quick link was unstable on
some repeated pointer runs. The table uses three completed pointer trials
for each workflow and build. The gallery links to the individual results.

## Visual acceptance

The 42 matched pairs cover initial opening and the final row of the 20- and
50-position drafts in the light and dark themes. Chromium used 320 × 740,
390 × 844, 760 × 900, 1366 × 768, 1440 × 900, 1920 × 1080 and 2560 × 1440.
All reference viewports kept scrolling local to the expected region without
page-level horizontal overflow. At 1440 × 900, opening the current editor
shows three editable quantity fields immediately. At the end of the draft,
seven quantities fit in the pinned workspace, compared with eleven in the
historical view. Save, intake and totals stay available while scrolling.

At 320 × 740, the sticky intake initially covered the quantity in the final
line. The fix pairs the short inputs on narrow screens and reserves more
vertical room for the line below the intake in the smallest viewport. The
visual check verifies the actual pointer target and its label as well as
pinned Save and search. A distinct persistence check clicks the quantity,
changes the last line and verifies the API response and a fresh read.

The local gallery `.runtime/ap08-ux16/abnahme.html` links to the paired
screenshots, build and capture manifest, raw workflow samples and the
business and Studio screenshots. The optimized build IDs are
`QOWvtsdtjshtrL7JDAkdM` (before) and `LRoZ4cCmyPMoY97mhoP-D` (after).

## Lifecycle and failure recovery

| Case | Browser and API result |
| --- | --- |
| D · Goods | Release and acceptance persisted offer revision 1. Acceptance left conversion as an explicit action. Conversion persisted one linked released order for 10 pieces. Partial and final delivery posted 6 and 4 pieces, respectively. Replaying each posting returned the original record. Open delivery quantity, on-hand inventory and reservation were zero after both deliveries. Without a linked shipment, the delivery workspace reported the missing link and kept the transport status unset. The archived Sales invoice allocated both deliveries and retained EUR 1,000.00 net, EUR 190.00 tax and EUR 1,190.00 gross. Explicit Finance handoff and payment produced one linked payment for EUR 1,190.00 and a zero outstanding amount. The document flow linked the exact offer revision, order and line IDs, both delivery and allocation IDs, invoice and payment. |
| D · Direct order release | The independent F01 catalog run exercised the native approval and explicit release step on a direct draft, delivered 6 then 4 pieces and checked the invoice allocations of 4, 2 and 4 pieces. |
| E · Service | The Inventory API returned 404 in the dedicated service project. Posting 1.5 hours produced one service proof, with a 409 for excessive quantity. A test transport replayed the same request after a simulated lost response from an already successful commit. The replay preserved the proof ID. The issued invoice allocated exactly 1.5 hours from that proof at EUR 90.00 net, EUR 17.10 tax and EUR 107.10 gross and exposed its archived PDF. The workflow used the native service action and kept delivery, reservation and shipment out of the service chain. |
| F · Parallel drafts and conflict | Separate draft tabs kept their own state. The unsaved draft guard retained local edits. Another authorized editor advanced the same draft to version 2. A stale PATCH returned 409 and preserved the local values. After explicit discard and reload, a new PATCH persisted version 3 with both original line IDs, exact quantities, prices and tax, EUR 100.00 net, EUR 19.00 tax and EUR 119.00 gross, and the other editor's promised delivery date. |
| F · Studio and access | Chromium exercised three starter profiles, switching and restoring the workspace, a scoped valid publication, an incompatible publication with fallback to the native editor, sparse save of a profile-hidden field, stale Offer recovery, Viewer access and Sales-only access without CRM or Inventory. The separate Studio-disabled and unlicensed modes retained the standard guarded workflows. |

One local goods specimen used offer `105a4e37-bf43-4cb8-b112-846c09fa405b`,
order `f19d96af-2344-46bc-be63-b8a177f50cf3`, deliveries
`004f7190-06a5-4884-af73-7ff43df7f7f3` and
`1958a074-5a9c-40a1-a8a4-17db7a491a6f`, Sales invoice
`32548026-6781-45fd-bbb5-fc6aea8ea5e8`, Finance invoice
`30f1737f-510c-49fc-9b9c-181aa1f59c8a` and payment
`1aac457b-7597-43e6-99e4-7f97bbba09c0`. The browser test attaches those IDs,
all position and allocation IDs, invoice totals and the settlement result to
`offer-to-payment-evidence.json`. The service specimen used order
`2cd3f453-b183-485d-b234-b70aba09badf`, service proof
`93155f5f-e7bb-4df9-9d52-d64f5aa319e4` and Sales invoice
`cc41fe8a-2654-4d59-b35c-80850815efa6`.

## Native business boundaries

All commercial amounts above are fixture amounts verified through the
owning API. Browser actions are scoped to the isolated local database.
A successful draft save is a separate operation from fulfilment and
Finance posting. The native offer conversion creates its linked released
order from the accepted offer snapshot. Direct orders use the separate
native release action.

Physical dispatch, warehouse pick/pack and live carrier tracking belong to
AP04 verification.
The Sales delivery flow records quantities through the native posting action. A
transport status requires the Logistics shipment contract and its stored
state. AP06 Commerce import and external reservation authority remain
outside the verified scope. The original AP08.38 and AP08.39 statuses
record their blocked account/identity and reservation-budget/reconciliation
contracts. A payment here is a recorded Finance payment in a synthetic
ledger. Production verification belongs to a separately authorized rollout.

## Verification

| Gate | Result |
| --- | --- |
| Lint, TypeScript and optimized build | `pnpm lint`, `pnpm typecheck` and `pnpm build` passed on Node 24. |
| Affected Vitest selection | 684 passed across 102 files, with two XRechnung tests skipped because the optional external validator was absent. The initial selection passed 683 tests. It flagged an older Studio test fixture that still expected a tabbed full draft. Updating that fixture to the registered section and totals component made the separate rerun of all ten Studio API tests pass. |
| Studio browser runtime | 17 distinct Chromium checks passed. Eleven used Studio, three used the native path with Studio disabled and three ran without Designer entitlement. The older Quick profile test now opens the optional address field through the current Overview and Billing controls. |
| Goods, direct release and service | Three Chromium journey tests passed. WebKit also passed the service proof and invoice journey and the 50th-position edit at 350 × 740. |
| Shared editor protection | Four Chromium regressions passed for batch selection, edit focus, Shell navigation, 20/50 positions, Quick and mobile. The offer keyboard check passed three consecutive runs after it waited for the visible customer-address loading state to finish. |
| Requirements and package | Catalog validation, the 47-task AP08 package validator, 11 requirements tests, the diff check and the repository secret-pattern scan passed. |
| Framework diagnostics | The two existing references to the missing Analytics pilot document and the existing Analytics Compose YAML-list diagnostic on line 55 recur from the prior local acceptance. They are outside AP08-UX.16. |

The Vitest selection covers the Sales API and module components, Studio API
and registry, tenant and access checks, Finance booking and document flow,
customer shipping, Logistics, worker dispatch and the shared workspace. The
unrelated monorepo suites are outside this acceptance run.

## Reproducing the local browser checks

Use `scripts/ap08-order-list-fixture.ts` and `scripts/ap08-ux14-fixture.ts`
with the repository's isolated local test database to prepare the browser
accounts and the shared customer master. Preserve the same customer master
and the generated `workflows.json` across optimized frontend variants.
The workflow spec uses the same local API-backed fixture in both phases.
Set `PLAYWRIGHT_BASE_URL`, `E2E_SEED` and `E2E_AP08_UX16_PHASE=before` or
`after`, then run `pnpm exec playwright test ap08-ux16-workflow.spec.ts`.
The Studio conflict spec uses `E2E_AP08_UX16=1`, and the Studio fixture
server can be started in `studio`, `native` and `unlicensed` modes.
Use dedicated synthetic fixtures with invoice issuance and settlement for
`ap08-ux-09-case-a.spec.ts` and with service billing enabled for
`ap08-service-billing.spec.ts`.

## Review and rollback

Use the repository's existing Sales workflow, permission and Studio profile
contracts. The review covers scope, exact record identity, replay, decimal
quantities and money, accessibility, responsive layouts and visible error
recovery. Revert the local acceptance commits to recover the previous source
and evidence state. Synthetic fixtures remain isolated from live business data.
