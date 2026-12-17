# AP08-UX.09 · Integrated local Sales UX acceptance

| Checkpoint     | Value                                                              |
| -------------- | ------------------------------------------------------------------ |
| Status         | DONE · locally accepted                                            |
| Branch         | `codex/orbit-ap08-ux-09`                                           |
| Start          | `2e453527`, locally accepted AP08-UX.08                            |
| Implementation | `658377c9efbb78acc0fa62bbe770ee9cf963fa02`                         |
| Comparison     | Original AP08 `b1bf1fe2` and final local AP08-UX branch            |
| Environment    | Isolated worktree PostgreSQL, Redis and an optimized Next.js build |

The checked `origin/main` was `4039c517`. The branch continues the accepted
UX sequence from the common AP08 ancestor `b1bf1fe2`. Each scenario uses
synthetic records and authenticated, scoped test users. The browser uses
native workflows and the checks read persisted API projections. Local setup
uses explicit synthetic issuer, stock and payment inputs. The Finance tests
post within the test database.

## Integrated scenarios

| Case                                  | Persisted result                                                                                                                                                                                                                                                                                                                                              | Navigation and recovery                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A · Offer to payment                  | The accepted offer created the linked open order for 10 units. Two posted deliveries consumed 6 and 4. One invoice used both deliveries for EUR 1,000.00 net, EUR 190.00 tax and EUR 1,190.00 gross. Finance posted one EUR 1,190.00 payment, leaving EUR 0.00 open. The graph contained the corresponding offer, order, delivery, invoice and payment edges. | The offer approval and conversion opened the matching order. The current offer-backed route releases the order when conversion succeeds. The native F01 companion additionally exercised explicit release of a direct order and a 4 + 2 + 4 invoice split against the same 6 + 4 delivery split. In A, the delivery review kept the entered quantity when another quantity needed correction.                                                                                                     |
| B · Large direct order                | All 50 positions persisted with the same IDs. The last line changed from 1.5 h to 2.5 h. The second version stored EUR 1,368.00 net, EUR 259.92 tax and EUR 1,627.92 gross.                                                                                                                                                                                   | An invalid 101% tax reopened and focused the hidden field. The store kept version 1 until the corrected save at 19%. The list, Quick and full editor reopened the same order. Return restored the search, row and focus. Desktop grid scrolling retained totals and editing controls. The 320, 390, 760 and 2560 px checks kept the last-line control reachable.                                                                                                                                  |
| C · Stock shortage and allocation     | Two orders each needed 4. A receipt added 5, and a competing reservation consumed 1. The stale allocation returned 409 and left reservations at 1 and 0. A new review booked 3 and 1, reaching reservations of 4 and 1 with 3 outstanding. The other project returned no matching rows.                                                                       | The backlog retained the search and opened the exact authorized purchasing line. One allocation dialog served preview, stale-result recovery and explicit booking. The direct action is visible in the standard desktop table. The same action is also available in the selected position's Quick view.                                                                                                                                                                                           |
| D · Service invoice without Inventory | The Inventory API returned 404 for the service project. The stored service proof covered 1.5 h. One issued invoice recorded EUR 90.00 net, EUR 17.10 tax and EUR 107.10 gross, with a matching allocation, archived PDF and no delivery. Remaining service quantity was zero.                                                                                 | The existing order, invoice draft, issued invoice and source links remained in the Sales workspace. A real 409 on excess hours retained the 1.5 h input. A simulated lost response after a committed proof retried the same operation and kept a single proof.                                                                                                                                                                                                                                    |
| E · Return and correction             | Logistics received 1 of 5 shipped units against the delivery used by the invoice. The separately booked correction was EUR 238.00 after EUR 1,000.00 had been paid against EUR 1,190.00. It applied EUR 190.00, left EUR 48.00 customer credit and EUR 0.00 open, and preserved the original payment and archived PDF hash.                                   | The original order documents linked to the exact return, and the graph linked the delivery, invoice, Finance payment and correction. Opening the exact correction from the graph focused its heading. A simulated lost reply after commit replayed the same correction. A Sales user without Finance rights received 404 for the restricted record and the restricted edges disappeared under their scope. Physical disposition and financial correction used their existing independent actions. |
| F · Studio and standard fallback      | Three starters resolved with their permitted supporting views. Published layout restore, scoped personal preferences and the standard fallback retained the authoritative Sales record. An optional promised date survived a sparse update while hidden by a published layout.                                                                                | The Quick editor used one picker. Keeping a dirty draft wrote neither a profile choice nor a draft. Explicit discard wrote one profile choice and preserved the stored draft. Chromium and WebKit exercised this path. Flag-off and unlicensed cases kept the native editor and the record openers usable.                                                                                                                                                                                        |

Case A uses the AP08 F01 quantity and monetary basis, with a consolidated
invoice in the offer-backed case and the original partial invoice sequence
in its direct-order companion. Case C uses the concurrency constraint of F08.
Case E uses the F04 balance arithmetic and the owning Logistics disposition.
The fixtures are described in [AP08 reference cases](../../orbit-erp-ap08/fixtures/reference-cases.json)
and the previous core baseline in [AP08.45](../../orbit-erp-ap08/evidence/AP08.45.md).

## Interaction review

The JSON logs named `ap08-ux-audit.json` record trusted control clicks,
navigation keys, project view entries, visible modal openings and observed
scroll movement during each specimen. View entries include test opens and
reloads. Scroll measurements include browser focus and responsive evidence
captures. Input text, API payloads and private credentials are excluded.
The counts describe the exercised workflows and setup checks inside each
specimen.

| Case                               | Clicks / navigation keys | View entries | Modal openings | Scroll observation                                                                                                                                                           |
| ---------------------------------- | -----------------------: | -----------: | -------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A · linked offer specimen          |                   36 / 0 |            8 |              8 | 10 scroll events, including 83 px in the quantity grid and 370 px in the graph to select the payment.                                                                        |
| B · 50-position specimen           |                   25 / 6 |            6 |              0 | Desktop grid moved 1,745 px to the final row. Narrow viewport probes make additional jumps through the long grid.                                                            |
| C · stock allocation specimen      |                   14 / 2 |            5 |              1 | The 814 px table viewport contains the 802 px occupied by selection, reference, item, demand, available stock and action. The secondary Quick check used vertical scrolling. |
| D · service invoice specimen       |                   12 / 0 |            1 |              2 | 68 px inside the source table and 874 px page movement, including the 390 px evidence capture.                                                                               |
| E · return and correction specimen |                   14 / 0 |            5 |              3 | 66 px inside the graph and 1,832 px of page movement, including context changes and resize checks.                                                                           |
| F · dirty draft specimen           |                    8 / 1 |            2 |              3 | One picker and two guard openings exercise cancel and explicit discard. The profile setup and the flag/licence variants run separately.                                      |

The dialogs in the transaction specimens correspond to offer approval,
delivery or invoice review, allocation, receipt or correction. The stale
stock and service cases recover inside the existing dialog. The profile
guard opens only for a dirty draft in the exercised path.

### Findings addressed

- The standard backlog placed Next action outside the initial desktop
  table. It now follows the demand and available quantity, beside the row's
  order and position context. An existing saved order still validates and
  resolves with its stored column sequence.
- A Finance handoff containing two identical product descriptions now
  distinguishes category controls by their actual invoice line positions
  in English and German. Individual position amounts, category values and
  the native Finance handoff contract are preserved.
- The customer document table forced the original invoice amounts into a narrow payment column and clipped the invoice link at 1440 px. The desktop columns now give payments and actions enough space. The authorized invoice amounts each fit on one line and the opener is visible. The responsive customer rows and Finance gating were verified in Chromium and WebKit.
- The AP08.41 clarification tool's strict existing output schema was
  rejecting the web cockpit's additional customer and position context.
  The MCP and Assistant read now explicitly project their established
  fields. The MCP and cockpit regression tests verify the authorized web
  projection and the narrower tool result, including module and role loss.

The [Studio coverage](../studio-ap08-ux.09-coverage.json) records the affected
view and permissions. Existing published layouts, native guard behavior
and legacy versions were exercised for the affected surfaces. Updated
Studio defaults apply to the existing backlog registry entry.

## Original design and browser comparisons

The local gallery `.runtime/ux09/abnahme.html` contains 42 browser pairs
and selected scenario screenshots. The original four primary and seven
supplementary images used by the package matched the downloaded AP08 v2
archive byte for byte. The two archived alternatives were outside the
visual review. The [reference map](../../orbit-erp-ap08/REFERENZEN.md)
links each approved image to the intended workflow.

Both optimized web builds used the same local API and synthetic
authentication fixture for each pair. The record snapshots and the task
identity set used by the gallery matched across captures. The design
comparison uses the original concept for hierarchy and state visibility,
and the actual application supplies its shown amounts and quantities.

| Screen                                                               | Widths in pixels               |
| -------------------------------------------------------------------- | ------------------------------ |
| Orders list and Sales cockpit entry                                  | 320, 390, 760, 761, 1440, 2560 |
| Orders, offers, delivery notes and invoices in Quick and full detail | 390, 1440                      |
| Offer, delivery and invoice lists                                    | 390, 1440                      |
| Order document flow, customer history, cockpit tasks and backlog     | 390, 1440                      |

The views use a 900 px height. The 390 and 2560 px captures use dark
appearance. The desktop implementation brings the Sales context closer to
the worklist, keeps the tabbed/resizable Quick below the table and places
record sections at the same left inset. The graph provides exact links and
a source list. Scrolling stays within the business table or graph in the
exercised narrow layouts. The browser screenshots show stored partial and
settled quantities from the approved synthetic cases.

## Verification and delivery

- `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm framework:check`,
  the ERP requirements catalogue validator, the AP08 package validator and
  `git diff --check` passed.
- The scoped cross-layer run covered the `sales-` and `orbit-studio` API
  suites, Finance booking, customer shipping, module enforcement, access
  and RLS matrices, worker queue boundaries, Sales and Logistics UI,
  Studio and master-detail. It passed 646 tests across 97 files. Two
  XRechnung archive checks skipped because the main run did not load the
  official CLI configuration. Both passed in the separate local validator
  run. That run passed all three XRechnung tests, including one overlapping
  test, for 648 distinct verified checks across both runs.
- The browser matrix passed 55 checks, 45 in Chromium and 10 in
  WebKit. It includes the six specimens, the native F01 companion, the
  Sales navigation, Quick, delivery, invoice and settlement regressions,
  the customer workspace and the separate mode checks for Studio.
  Repeat attempts and the pre-fix reproductions are excluded from the count.
- The isolated database was prepared with
  `node scripts/test-db-for-worktree.ts`. Browser reproduction uses
  `scripts/ap08-order-list-fixture.ts` with `seed` and `serve`, the
  optimized Next server on the same local origin, and
  `pnpm test:e2e <spec> --grep '<case>'`. The main pilot uses
  `E2E_AP08_MODE=studio`, `E2E_AP08_INVOICE_ISSUANCE=1`,
  `E2E_AP08_RETURNS=1`, `E2E_AP08_CORRECTION=1`,
  `E2E_AP08_SETTLEMENT=1` and `E2E_AP08_UX_AUDIT=1`.
  Case C additionally enables `E2E_AP08_PROCUREMENT=1`. D explicitly
  disables Inventory in its synthetic project. Use `native` or
  `unlicensed` for fallback, and `PLAYWRIGHT_BROWSER=webkit` for the
  Safari-engine checks. The matching authenticated fixture is always
  supplied through `E2E_SEED`. Local logs and comparison scripts are
  retained under `.runtime/ux09/`.

| Scenario | Verified Playwright spec                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| A        | `ap08-ux-09-case-a.spec.ts`, together with the F01 case in `ap08-core-acceptance.spec.ts`                              |
| B        | `ap08-position-editor.spec.ts`, the 50-position and keyboard creation cases                                            |
| C        | `ap08-backlog.spec.ts`, the grouped allocation and published table cases                                               |
| D        | `ap08-service-billing.spec.ts`                                                                                         |
| E        | `ap08-correction.spec.ts`, `ap08-partial-returns.spec.ts` and the Finance-denial case in `ap08-document-flow.spec.ts`  |
| F        | `ap08-order-preferences.spec.ts`, `ap08-studio-layout-guard.spec.ts` and the S3 case in `ap08-core-acceptance.spec.ts` |

Risk is high because the acceptance exercises Inventory bookings, Finance
settlement, protected roles and tenant boundaries. The primary profile is
web frontend, with the backend API and tenant-isolation rules applied to
the MCP projection and authoritative readbacks. The existing
`web-next-custom-postgres` preset and feature workflow apply. Review
covered the definition of done, code review, accessibility and security
gates. The scope covers the exercised slices of UX-001, UX-002, UX-003,
UX-006, UX-014, UX-015, UX-022, ARC-001 and ARC-011. The local
implementation and evidence can be reverted as separate Git commits.

## Open UX observations and dependencies

The 50-position editor uses individually labelled stacked controls at
390 px. Moving between its first and last positions still involves a long
vertical distance. The complete grid and monetary summary stay usable on
desktop, and narrow views retain error focus and the saved values. Wide
document graphs can still need internal horizontal scrolling to inspect
the final branch. The keyboard-accessible source list provides a second
path to the same records.

Logistics acceptance covers posting Sales delivery and return data,
including a synthetic shipment relation. Warehouse pick/pack, physical
dispatch and a production carrier integration remain part of the future
warehouse and shipping package. The AP08.38 Commerce import needs the
approved AP06 channel, account, identity/revision and partner/article
mappings. AP08.39 additionally needs the approved reservation authority,
offline budget, consumption and reconciliation contract. The AP08 core
status retains those blockers. This completes the local AP08-UX sequence.
