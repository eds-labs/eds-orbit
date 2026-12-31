# ODS 07.1 Sales migration acceptance

ODS 07.1f consolidates packages 07.1a through 07.1e on local branch
`codex/ods-07-1f-sales-acceptance`. The original start is `9e3b87e7`.
The branch integrates Main `48c38cad`. Package 07.1e ends at `a765d255`
and the final production UI is `41b70980`. The final browser test commit
is `cbbf41ea`. The subsequent commits in this
branch refine browser fixtures, assertions and evidence.

## Migrated surfaces and compatibility

| Package | Sales surfaces and reused patterns |
| --- | --- |
| 07.1a | Shared Sales document headers, position intake and editor, unit controls and totals. ODS roles, shared feedback and localized date-only fields. [Foundation evidence](ODS_07_1A_SALES_FOUNDATION.md) |
| 07.1b | Offer worklist and complete offer, search and filter focus, editable positions, price and tax readouts, acceptance and order handoff. Shared toolbar, date field and document actions. [Offer evidence](ODS_07_1B_OFFERS.md) |
| 07.1c | Orders and direct draft editing, order review, release and backlog operations. Shared worklist, configurable columns, action groups and compact controls. [Order evidence](ODS_07_1C_ORDERS.md) |
| 07.1d | Dispatch, delivery notes and invoices, issue and correction, PDF and email. Shared worklists, guarded draft filters, status, date and action patterns. [Delivery and invoice evidence](ODS_07_1D_DELIVERY_INVOICES.md) |
| 07.1e | Price lists and rules, draft review and publication, customer profiles and conditions, sales metrics and cockpit. Shared toolbars, page headers, configurable tables and compact controls. [Pricing, customers and cockpit evidence](ODS_07_1E_PRICING_CUSTOMERS_COCKPIT.md) |
| 07.1f | The shared workflow start dialog and purchase-cost watch form use existing ODS field, select, checkbox and form-action patterns. The dispatch list, dispatch Quick view, order draft and record, and delivery record continue to use the same workflow action. The pricing workspace continues to mount the cost watch editor with its existing access gates. |

The Sales cost-watch migration removes its copy of the old pricing-select
class. Inventory article pricing and calculation still use that export in
compatible controls within their owning module. The native position grid,
shared search picker and configurable tables keep their typed sizing,
column pinning and scroll ownership. Studio field IDs, native fallbacks,
draft guards and personal settings remain covered by their respective
contracts. Sales calculations, stock bookings, API authorization,
Finance and Logistics ownership and stored Studio layouts require no
schema or data migration for this package.

## Design inventory

| Revision | Sales findings | Repository findings | New against the calibration base |
| --- | ---: | ---: | ---: |
| Original 07.1 start `9e3b87e7` | 1,464 | 5,628 | 3 |
| Integrated Main `48c38cad` | 1,468 | 5,632 | 7 |
| Last package `a765d255` | 292 | 4,374 | 7 |
| Final UI `41b70980` | 260 | 4,342 | 3 |

The same checker and rules on Main and the final UI record 1,208 fewer
Sales occurrences, with zero added or increased occurrence keys across
the repository and zero baseline or exception changes. Package 07.1f
removes 32 occurrences, including the four Sales workflow additions from
Main. The three remaining new occurrences against the calibration base are
two in Analytics reports and one in the Logistics shipment label. They
are present on the original 07.1 starting revision and on the integrated Main.

| Sales rule | Main | Final |
| --- | ---: | ---: |
| Literal spacing | 655 | 77 |
| Literal typography | 295 | 34 |
| Literal size | 279 | 82 |
| Responsive breakpoint | 143 | 60 |
| Literal radius | 48 | 3 |
| Literal theme fallback | 26 | 1 |
| Deprecated token | 11 | 0 |
| Literal color | 9 | 3 |
| Standard component copy | 2 | 0 |

<details>
<summary>Sales findings by file</summary>

Paths are relative to `apps/web/src/modules/sales/`.

| File | Original start | Integrated Main | Final UI |
| --- | ---: | ---: | ---: |
| `backlog-workspace.tsx` | 3 | 3 | 0 |
| `cockpit.module.css` | 31 | 31 | 1 |
| `consolidated-delivery.tsx` | 26 | 26 | 0 |
| `contextual-customer-create.tsx` | 1 | 1 | 0 |
| `customer-create-dialog.tsx` | 9 | 9 | 0 |
| `customer-pricing.tsx` | 17 | 17 | 1 |
| `customer-profile.tsx` | 31 | 31 | 2 |
| `customer-sales-metrics.tsx` | 8 | 8 | 0 |
| `customer-territories.tsx` | 16 | 16 | 1 |
| `customer-workspace.tsx` | 34 | 34 | 2 |
| `delivery-assistant.tsx` | 15 | 15 | 0 |
| `delivery-batch.tsx` | 40 | 40 | 0 |
| `delivery-details.tsx` | 2 | 2 | 0 |
| `delivery-followup.tsx` | 7 | 7 | 0 |
| `delivery-invoice-groups.tsx` | 14 | 14 | 1 |
| `delivery-record.tsx` | 28 | 28 | 1 |
| `delivery-workspace.tsx` | 9 | 9 | 0 |
| `direct-fulfillment.tsx` | 2 | 2 | 0 |
| `discount-approval-request.tsx` | 1 | 1 | 1 |
| `discount-approval-settings.tsx` | 4 | 4 | 4 |
| `discount-approval.tsx` | 4 | 4 | 0 |
| `dispatch-quick.tsx` | 18 | 18 | 0 |
| `dispatch-workspace.tsx` | 21 | 21 | 4 |
| `document-email-history.tsx` | 5 | 5 | 0 |
| `document-email-template-settings.tsx` | 6 | 6 | 0 |
| `document-header.module.css` | 42 | 42 | 4 |
| `document-output.tsx` | 6 | 6 | 0 |
| `document-pdf.tsx` | 12 | 12 | 1 |
| `erp-workflows/start.tsx` | 0 | 4 | 0 |
| `followup-review.module.css` | 27 | 27 | 0 |
| `invoice-advance-application.tsx` | 8 | 8 | 0 |
| `invoice-corrections.tsx` | 26 | 26 | 2 |
| `invoice-cross-border-evidence.tsx` | 4 | 4 | 0 |
| `invoice-draft.tsx` | 11 | 11 | 1 |
| `invoice-finance-handoff.tsx` | 4 | 4 | 0 |
| `invoice-issue.tsx` | 9 | 9 | 0 |
| `invoice-record.tsx` | 16 | 16 | 0 |
| `invoice-refunds.tsx` | 12 | 12 | 2 |
| `invoice-xrechnung.tsx` | 6 | 6 | 0 |
| `milestone-billing.tsx` | 2 | 2 | 0 |
| `offer-editor.module.css` | 70 | 70 | 6 |
| `offer-editor.tsx` | 2 | 2 | 2 |
| `offer-line-editor.tsx` | 1 | 1 | 1 |
| `offer-record.tsx` | 11 | 11 | 8 |
| `offer-workspace.tsx` | 3 | 3 | 0 |
| `order-advance.tsx` | 15 | 15 | 15 |
| `order-confirmation-actions.tsx` | 14 | 14 | 0 |
| `order-confirmation-history.tsx` | 7 | 7 | 0 |
| `order-confirmation-record.tsx` | 13 | 13 | 13 |
| `order-direct-revision.tsx` | 1 | 1 | 1 |
| `order-document-flow.tsx` | 39 | 39 | 4 |
| `order-draft-fields.tsx` | 3 | 3 | 0 |
| `order-draft-price-control.tsx` | 1 | 1 | 1 |
| `order-draft.module.css` | 86 | 86 | 4 |
| `order-draft.tsx` | 1 | 1 | 1 |
| `order-entry-layout.tsx` | 1 | 1 | 0 |
| `order-invoice-sources.tsx` | 4 | 4 | 0 |
| `order-pick-list.module.css` | 5 | 5 | 5 |
| `order-pick-list.tsx` | 10 | 10 | 0 |
| `order-process-profile.tsx` | 3 | 3 | 3 |
| `order-procurement.tsx` | 7 | 7 | 0 |
| `order-record-summary.module.css` | 18 | 18 | 3 |
| `order-record.tsx` | 12 | 12 | 0 |
| `order-reservation-actions.tsx` | 7 | 7 | 0 |
| `order-reservation-panel.tsx` | 7 | 7 | 0 |
| `order-revision-actions.tsx` | 11 | 11 | 0 |
| `order-revision-details.tsx` | 2 | 2 | 2 |
| `order-revision-history.tsx` | 6 | 6 | 0 |
| `order-service-proofs.tsx` | 11 | 11 | 0 |
| `order-shipping-readiness.tsx` | 17 | 17 | 0 |
| `order-workspace.module.css` | 87 | 87 | 9 |
| `payment-condition-choice.tsx` | 3 | 3 | 3 |
| `pricing-bulk-tools.tsx` | 54 | 54 | 4 |
| `pricing-draft-editor.tsx` | 40 | 40 | 9 |
| `pricing-drafts.tsx` | 34 | 34 | 5 |
| `pricing-filters.tsx` | 19 | 19 | 2 |
| `pricing-publication.tsx` | 18 | 18 | 0 |
| `pricing-workspace.tsx` | 45 | 45 | 1 |
| `process-settings.tsx` | 7 | 7 | 0 |
| `quick-workspace.tsx` | 1 | 1 | 0 |
| `recurring-orders.tsx` | 17 | 17 | 0 |
| `sales-article-picker.tsx` | 5 | 5 | 5 |
| `sales-cost-proposals.tsx` | 36 | 36 | 8 |
| `sales-customer-picker.tsx` | 1 | 1 | 0 |
| `sales-position-editor.module.css` | 92 | 92 | 68 |
| `sales-position-intake.module.css` | 14 | 14 | 4 |
| `sales-position-totals.tsx` | 19 | 19 | 1 |
| `sales-position-unit.tsx` | 3 | 3 | 0 |
| `sales-search-picker.module.css` | 15 | 15 | 15 |
| `sales.tsx` | 2 | 2 | 2 |
| `work-tabs.tsx` | 27 | 27 | 27 |

</details>

## Local verification

The local runs use Node.js 24.18.0, pnpm 11.19.0, isolated synthetic
PostgreSQL databases, namespaced Redis, a production Next.js build and
Chromium and WebKit. Their email
worker records messages locally and rejects delivery outside the
synthetic `example.invalid` addresses. The fixtures use browser PDF
output and do not target a physical printer. Logs, the detailed scanner
reports and Sales screenshots are under `.runtime/ods07f/`.

| Local check | Result |
| --- | --- |
| Build, lint, TypeScript and framework | Passed. The build used the final production UI and compiler configuration |
| Design scan and delivery preflight | Passed in report mode. The blocking preview and the delivery prerequisites are recorded below |
| Repository-wide `pnpm test` | 10,513 passed, three failed and 55 skipped across 1,063 files in three isolated shards on `4b079906`. Later changes affect browser tests and this report |
| Exact failure rerun | The three failed assertions reproduced identically on `a765d255` and `cbbf41ea` with fresh isolated databases |
| `pnpm test:design:release` | All 65 pinned browser cases passed, 62 with Studio enabled and three with Studio disabled |
| `ap08-acceptance-chain` | One integrated Studio-enabled case passed. The offer was released and accepted, the exact source line and delivery terms survived order creation, stock was booked once, and the delivery and invoice stayed linked. All four PDF and test email receipts matched |
| `ap08-core-acceptance` | Chromium passed four Studio and three native cases. WebKit passed the three native cases. The native modes each skip the published-layout-only case. The tests book partial shipments of 6 and 4 and invoices of 4, 2 and 4, then check sources, stock and retained PDFs |
| Sales workspaces and Studio | All 17 core document-header, offer lifecycle, position-editor and Quick workspace cases passed with Studio. They include 20 and 50 saved positions, publication and restoration, sparse draft protection, stale versions and offer conversion replay |
| No Designer license | Six native PDF and Quick workspace cases passed, including disabled Email, order draft protection and return to the same selection |
| Finance | Six applicable correction, settlement and refund cases and the project-scoped export evidence case passed. The transport-evidence requirement and correction/settlement links were exercised with synthetic records |
| Pricing | Six PR01 and PR05 cases passed. They cover permissions, current calculation sources, approval and publication, and a cost proposal that leaves the live price revision history intact |
| Workflow start and print | Both WF.06/WF.08 cases passed. The workflow picker exposes its label, disabled state, keyboard activation and return focus. Starting from a delivery keeps the exact target. Browser print confirms the stored PDF without a physical printer |
| Workflow designer and narrow controls | Three WF.07 cases passed, including scoped accessibility checks, keyboard and touch. Both cost watch cases passed after checking 320, 390, 760 and 761 px, and the workflow picker and Run action remained in view at 320 and 390 px |
| Document reflow and visuals | 169 document and email-composer reflow cases in each Studio mode, 338 in total. Both sets cover 13 widths from 320 to 2,560 CSS px with zero page overflow. Each mode captures 180 browser images at short and typical desktop heights and phone width, including 28 German-dark reference images |

The chain test now uses automatic VAT, reads captured mail from the
active fixture directory and dates issuance from the actual synthetic
booking. This preserves the business assertions while keeping the test
independent of an expired fixed date or a prior run's email log. The
operational and billing acceptance covers authorization, retries and
idempotency through existing APIs and normal browser entry points.

The three repository-wide failures are existing inventory assertions.
`module-contributions.test.ts` omits `erp-workflow-step` from the worker
queue expectation. `module-registry.test.ts` finds five ERP output and
print entity kinds without an owner entry. `rls-matrix.integration.test.ts`
omits seven ERP workflow tables from its expected inventory. Identical
assertions and observed differences were recorded on the package base
and final candidate.

The original test attempt encountered low storage during concurrent
browser and Vitest runs. Unused local Docker build cache was cleared and
affected runs were restarted on isolated data with browsers serialized.
The interrupted results are kept separate from the acceptance results.

## Matched visual evidence

The before images use the production build at `a765d255`. The after
images use the production UI at `41b70980`. Both use the same local
Chromium, fixture conditions, viewport and English light appearance.
The cost watch form is captured with both reference choosers loaded.
The mobile workflow dialog is captured before a workflow is selected.
The pairs are in `.runtime/ods07f/visual-comparison/` with their pixel
measurements.

The cost watch panel remained 862 px wide and expanded from 653 to 700 px
in height. The workflow dialog remained 341 px wide and expanded from 278
to 304 px in height at a 390 px viewport. The added space comes from the
shared controls and action layout.

The cost watch form aligns labels and control widths and places Close
beside Save watch at the end of the form. The narrow workflow dialog
keeps the Cancel and Run actions visible as full touch controls. The
selected form value, disabled and pending behavior, and modal focus
restoration are exercised by the browser cases. The checked-in ODS
reference images were unchanged.

Native Safari and VoiceOver were not sampled. The WebKit coverage uses
Playwright's engine.

## Original local decision and rollback

**Original decision: local acceptance with delivery held.** Main was still in
ODS 06.G report mode. Report-mode `pnpm design:delivery` passes. The local
`--preview-block` run exits with the three inherited Analytics and
Logistics findings. No policy, baseline or exception edits were used
for this preview. The exact delivery revision still requires the
approved active blocking gate and its passing result. There is no
GitHub Actions run for this local-only branch.

For a local rollback, revert the UI commits for the isolated packages
in reverse order and retain the prior tested application revision.
A later production rollback must preserve the active ODS baseline or
use the separately approved verified image rollback and the associated
health and Sales smoke checks. Sales documents and Studio publications
need no data rollback for these presentation changes.

## Integration with the blocking gate

The integration candidate is based on main at `3399a971` and consolidates
the reviewed changes through `15059639`. The current freight controls and
readouts, batch delivery and order actions, workflow preflight and retry,
and current native PDF assertions were combined with the Sales presentation
changes. This candidate contains no schema, API or deployment configuration
change.

The active ratchet reports 4,263 known occurrences and zero new findings
or exceptions. The trusted prune command removes 1,286 resolved occurrences
from the baseline. The original package results above are historical.
Delivery requires the results for the integrated candidate.

### Integrated acceptance and delivery

The approved application tree is `18fb28a0`, including the upstream
agent accessibility change at `6304dd17`. The current main image references
at `3547e669` were subsequently integrated without changing the tested
application or test sources. The final candidate excludes deployment.

| Check | Result |
| --- | --- |
| [Orbit acceptance](https://github.com/eds-labs/eds-orbit/actions/runs/52962746650) | All three repository test shards and the build and compatibility job passed. The scheduled inventory job was outside the pull request event. |
| [Framework Check](https://github.com/eds-labs/eds-orbit/actions/runs/52962746570) | Passed. |
| Local Sales browser acceptance | 27 passed across Chromium and WebKit. One Studio-only case was skipped in native mode. The suites covered order drafts, offers, the order-to-invoice chain with PDF and synthetic email, native partial shipments and invoices, workflow preflight, batch history without a selection, label handling, and pricing into Sales and Purchasing documents. |
| Pinned ODS browser release | 65 passed, including three checks with Studio disabled. Visual references passed without edits. |
| Current main integration | Blocking preflight passed. The upstream agent component's 26 tests and web typecheck passed. The newer release metadata passed the Compose and release guard checks. |

The browser suites exercised Sales application changes at `1efd9abb`.
The later application changes were confined to the independently verified
agent accessibility component and its test. Both isolated Docker browser
fixtures were removed. The test-only pinned browser image was removed
after verification.

The GitHub delivery uses `[skip cd]` on every outgoing commit. A production
deployment and its smoke checks require a separate release decision.
