# AP08-UX.12 · Integrated order workspace

| Local checkpoint | Value |
| --- | --- |
| Status | DONE, locally accepted 2026-12-17T19:49:11+01:00 |
| Branch | `codex/orbit-ap08-ux12` |
| Start | `94d0169fded1ab10794c8fc8f13d6f6153c84446`, locally accepted AP08-UX.11 |
| Implementation | `984623b9550c2013d7bcd982c1b5b905b30edd41` |
| Environment | Isolated loopback PostgreSQL and Redis, synthetic Sales records, optimized Next.js application |
| Requirements | UX-001, UX-002, UX-003, UX-005, UX-006, UX-015 and UX-022 within the affected Sales views |
| Continuation | [AP08-UX.11–.16](../AP08-UX.11-16.md) |

## Order interaction

A list row selects the position-first Quick pane. The order number, Open
and row double-click resolve the scoped record state before opening the
corresponding full workspace. An editable native draft enters its editor
directly. A booked or otherwise locked order enters the record view.
Legacy draft links still resolve from the current record state.
Direct-sale booking and order release use their separate native actions.

The default draft form keeps customer, the billing address summary,
currency, promised delivery date, positions and live totals together.
Opening the address reveals the native inputs. Validation opens the
disclosure when one of its fields requires attention. The line editor
keeps quantity, price, tax, unit validation and AP08-UX.11 article lookup.
At desktop widths the line viewport scrolls independently and keeps the
position summary and draft actions reachable for large documents.

Save keeps the draft open at its document identity. Save and close leaves
only after successful native persistence or a successful no-change save.
Cancel applies the existing dirty transition guard. Conflicting writes
leave the user's inputs in the originating draft. The return link restores
the originating list's filter, sort, page, scroll, selected order and focus.
Separate open drafts can carry independent visits. A visit belongs to the
signed-in actor and project and contains list state, not document edits.

The read workspace displays stored addresses and available order terms
together with positions. Authorized users can reach the existing
amendment and confirmation actions, with a lock reason visible alongside
the record. Quick exposes stored dispatch instructions when the native
record has them. The scoped record API provides net, tax and gross from
the native draft calculator or the persisted released line prices and
tax rates, using the existing monetary rounding and excluding cancelled
quantities. Unsupported legacy totals are left absent. The native net
value remains available where it was already provided.

## Studio and scope

The standard full draft uses a version 2 form. It reuses the order customer,
currency and promised-delivery fields and the draft address, line and total
components. The full read view inserts `sales.order.workspace-summary`
in the primary Positions section. Documents, settlement and the other
native detail sections retain their registry identities and access rules.
Compatible view publications and personal layout/profile selections retain
their placements. A layout missing required editable controls resolves to
the native draft form for that session. See the [Studio coverage](../studio-ap08-ux.12-coverage.json).

Sales record reads retain their existing sensitivity rules. A project
Viewer without Sales read access receives the native denial. An authorized
actor opening an order that is no longer a draft sees the locked record
and its eligible native actions. Existing Sales scope, module rules and
versions run before an edit or release. The existing
`GET /api/projects/{projectId}/finance/sales/records/{kind}/{id}` response
adds optional `orderTotals` with `currency`, `net`, `tax` and `gross`.
The change requires neither new writes nor a schema migration. General customer comments and shipping costs have
no native draft field in this scope. AP08-UX.13 owns the additional master
data, commercial terms, addresses and pricing behavior.

## Implementation paths

| Area | Paths |
| --- | --- |
| Orders list and record workspaces | `apps/web/src/modules/sales/order-workspace.tsx`, `sales-record.tsx`, `order-draft.tsx`, `order-draft-fields.tsx`, `order-record.tsx`, `order-record-summary.tsx` and `work-tabs.tsx` |
| Scoped read projection and API types | `apps/api/src/modules/sales/record.ts`, `packages/schemas/src/sales-record.ts` and the generated OpenAPI and client contract |
| Studio and tests | `packages/studio/src/sales-order-record.ts`, the Studio order coverage tests, `apps/web/tests/ap08-ux12-order-workspace.spec.ts` and `scripts/ap08-order-list-fixture.ts` |

## Local verification and visual review

The Playwright fixtures use a real persisted 50-position draft and native
open, partially delivered, invoiced and cancelled records. The before
capture uses the baseline optimized web application against the same
synthetic fixture as the after capture. The selected draft and posted
order business state are reused in each matching pair.

The local gallery `.runtime/ap08-ux12/abnahme.html` contains 36
before-and-after pairs for the full draft, position viewport and invoiced
order. Both optimized builds were captured at 1366 × 768, 1440 × 900,
1920 × 1080, 320 × 740, 390 × 844 and 760 × 900 in light and dark. Desktop
review confirmed that the customer, the first position field, gross total
and Save and close share the initial viewport. At 1366 × 768 the first two
lines fit. Position scrolling exposes the final row without a horizontal
page scrollbar. Mobile review confirmed stacked positions, reachable totals
and page containment. The invoiced order shows its editing status and the
persisted EUR 30.00 net, EUR 5.70 tax and EUR 35.70 gross above the positions.

| Optimized browser checks | Passed |
| --- | ---: |
| Chromium with Studio for the AP08-UX.12 order workspace | 6 |
| WebKit for draft persistence, list return, conflict and Studio | 4 |
| Chromium with the Studio workspace flag off | 2 |
| Chromium without the Designer entitlement | 2 |
| Chromium for native release, confirmation and direct sale | 6 |
| Chromium for process profiles and service release | 3 |
| Chromium for keyboard entry and persisted 20- and 50-line drafts | 3 |
| Total functional checks | 26 |

The order workspace cases cover new and existing drafts, full opening from
the list, restoration of two separate list visits, the four locked record
scenarios and Sales access denial, a real version conflict with 50 line IDs,
and published Studio configuration and fallback. The workflow regressions
cover the confirmation PDF and reservations, delivery and invoice progression,
sparse Studio saves, direct-sale booking and idempotent retry, and published,
profiled and restored direct-sale layouts. The process profile cases cover
the F06 hold, service release without Inventory and older Studio layouts.
The targeted local development browser also passed existing order draft, mobile, article selection, search
persistence and dual-tab checks.

The complete Studio unit directory passed 237 tests across 27 suites. An
8-suite targeted Vitest run passed 49 Sales lifecycle, access and list
regressions against the isolated database. A second targeted run passed
55 cases for the record registry, native drafts and amendments. These test
groups overlap. The full monorepo test suite was outside the focused run.

The optimized build, lint, typecheck, source and secret checks, the
621-requirement catalogue and the original AP08 package validator passed.
The framework validator reproduces the three diagnostics from the baseline.
Two existing documents refer to the unavailable Analytics pilot file.
The validator also flags the Analytics compose list entry at line 55.

Reproduce the core browser checks with `E2E_AP08_ORDER_WORKSPACE=1` and
`E2E_AP08_SEARCH=1` when seeding the local AP08 fixture. Run
`apps/web/tests/ap08-ux12-order-workspace.spec.ts` with the optimized web
service at port 4320 and the API at port 4321. Set `PLAYWRIGHT_BASE_URL`
to `http://localhost:4320`, `E2E_AP08_MODE=studio` and
`E2E_SEED=.runtime/ap08/browser-user.json`. Set `E2E_AP08_WORKSPACE_VISUAL`
to `before` or `after` to capture one side of the comparison.

## Risk and rollback

Risk is high in the local environment because navigation selects among
Sales records and versioned drafts at an authorization boundary. Web
frontend is the primary profile, with backend API and tenant-isolation
checks for the read projection and workflow routing. The implementation uses
the existing Next.js, Fastify and PostgreSQL stack and feature workflow.
Review covers authorization, optimistic concurrency, save and cancel
semantics, focus, layout permissions and the independent line grid.
The implementation can be reverted locally. The previous application can
read the same database schema and native records. The next task is AP08-UX.13.
