# AP08-WF.10 internal ERP acceptance

The baseline is `48c38cad`. This acceptance follows one internal order from
release and reservation through native warehouse, dispatch and Finance records.
Record the commit, test environment, run outcome and evidence for each case.
Sales, Warehouse/Dispatch and Finance sign off their own scenarios.

## Acceptance matrix

| Case | Expected outcome | Repository evidence |
| --- | --- | --- |
| A1 Manual standard order | Release reserves the six items once. A confirmed pick leads to one delivery note and one stock issue. The label keeps the shipment pending. A confirmed handover closes shipping from the same dispatch view. The order and its delivery remain available for the native Finance process. | [Standard dispatch browser test](../../../apps/web/tests/ap08-shipment-workflow.spec.ts), [order release](../../../apps/api/tests/sales-order-release.integration.test.ts), [native document chain](../../../apps/web/tests/ap08-acceptance-chain.spec.ts). |
| A2 Shortage and receipt | Distribute scarce eligible stock by earliest promise, then oldest release, then undated orders. Duplicate receipt returns the existing result. Stock released by an amendment or cancellation is manually allocated to backlog with a preview and replay-safe booking. | [Receipt priority and failure recovery](../../../apps/api/tests/sales-receipt-allocation.integration.test.ts), [manual allocation after revision](../../../apps/api/tests/sales-backlog-allocation.integration.test.ts). |
| A3 Partial and remaining delivery | With permission, six and then four items are fulfilled in two runs. Booked quantities, parcel contents, source order positions and invoice allocations remain attributable to their delivery. With permission off, the partial booking is blocked. | [Readiness and prerequisites](../../../apps/api/tests/sales-shipping-readiness.integration.test.ts), [delivery assistant](../../../apps/api/tests/sales-delivery-assistant.integration.test.ts), [two workflow waves](../../../apps/api/tests/erp-workflow.integration.test.ts), [mixed parcel batch](../../../apps/api/tests/logistics-shipment-batch.integration.test.ts). |
| A4 Amendment after release | Protected pick data and existing issued PDFs are preserved. Open positions can change. New totals and reservations reflect the revision. Replays and stale writes cannot duplicate stock movements. | [Order revisions](../../../apps/api/tests/sales-order-revisions.integration.test.ts), [revision browser cases](../../../apps/web/tests/ap08-order-revision.spec.ts). |
| A5 Review, invoice terms, prepayment and pickup | The native review checks source, rule priority, holds and payment evidence. Only authorized exceptions release. Prepayment can create the request on commercial release and waits for current coverage before dispatch. Invoice terms can proceed under the reviewed rule. Pickup ends at the existing manual handoff and Finance issues separately on the native delivery. | [Review mode and overrides](../../../apps/api/tests/sales-order-review-rules.integration.test.ts), [synthetic import and reprocessing](../../../apps/api/tests/sales-commerce-order-import.integration.test.ts), [advance coverage and reversal](../../../apps/api/tests/sales-order-advances.integration.test.ts), [pickup and Finance](../../../apps/api/tests/erp-workflow-finance.integration.test.ts). |
| A6 Guided dispatch and document output | The published branch consumes one confirmed pick. The worker uses one delivery, two manual parcel PDFs, final handover, separate issue and email rules and one native test mail receipt. The attachment digest matches the issued invoice and its allocation matches the delivery. Printing honors workplace precedence and site fallback. | [Guided workflow worker and Finance](../../../apps/api/tests/erp-workflow-finance.integration.test.ts), [stable document artifacts](../../../apps/api/tests/sales-document-output.integration.test.ts), [designer and browser print](../../../apps/web/tests/ap08-workflow-designer.spec.ts), [WF.08 contract](ap08-wf08-document-output.md). |
| A7 Interruption and recovery | Replay the booking worker claim after commit. Requeue a waiting print step only after all of its print job receipts. Duplicate acknowledgments reuse the current run. Unknown print, mail or carrier outcomes require an evidence check before another effect. The worker keeps the original version and result references. | [Full chain and print recovery](../../../apps/api/tests/erp-workflow-finance.integration.test.ts), [versioned resume and batch](../../../apps/api/tests/erp-workflow.integration.test.ts), [carrier test-adapter reconciliation](../../../apps/api/tests/erp-workflow-carrier.integration.test.ts), [native mail response recovery](../../../apps/web/tests/ap08-document-output.spec.ts). |

For A1 and A3 also verify that selection, filters, columns, quick view and
focus stay meaningful after a write or return from a native record. Record
clicks, confirmations and navigation for A1, A3 and A7. The expected standard
dispatch route keeps one workspace URL from the selected order through
handover. Keep one deliberate acknowledgment for each distinct effect. Check
the existing order eligibility, workflow start and parcel booking, print and
handover batches with mixed outcomes. A delivery booking batch is outside
this scope. Use Orbit Design System controls and check keyboard input, mobile
layout, light and dark appearance and published Studio profiles.

## Safety and execution

Use the worktree database helper and synthetic workspaces only. The HTTP
access matrix and PostgreSQL `orbit_app` matrix include current workspace,
another project in the same workspace and an unrelated workspace. The matrix
covers all seven workflow tables, forced RLS, exact update columns,
append-only versions and attempts, denied foreign reads and writes and no
access through the auth role. Sales owns the workflow queue and private
document output record kinds. These kinds are excluded from project exports.

A print acknowledgment records the job before trying to enqueue the waiting
step in the same scoped transaction. All receipts for the current print
step must be `accepted` or `printed`. The worker revalidates the original
authority and configuration before processing the pinned version. A failed
queue wake keeps the receipt and falls back to the existing periodic runner.
For the browser timing check, a valid receipt should advance an unblocked run
within 60 seconds under normal fixture load.

Run the API suites linked above, plus
`module-contributions.test.ts`, `module-registry.test.ts`,
`rls-matrix.integration.test.ts` and `access-matrix.integration.test.ts`,
on the exact candidate. The existing `Orbit acceptance` workflow runs the
full unit and integration test matrix. Its Main design-inventory job is a
different check. Record the full matrix result separately from focused tests.

After `node scripts/test-db-for-worktree.ts` and `pnpm build`, run
`bash scripts/check-ap08-wf10-browser.sh`. The script starts a fresh
synthetic fixture for each browser, restricts the worker to its workspace,
runs the dispatch, review, designer and print specs and fails if a case is
skipped. The Playwright case folders contain the UX event audit. Pass `chromium` or `webkit` to run a single browser. Inspect
`.runtime/ap08/wf10-*-results.json` without publishing fixture credentials.

## Local verification

The selected API, workflow, access, RLS and Studio run passed 198 tests across
26 suites. The browser cases passed nine each in Chromium and WebKit. Both
browsers recorded nine clicks, one dialog and zero page changes from continuing
the confirmed pick to recording the standard shipment handover. The browser
print case reached a completed workflow within the 60-second allowance.

The historical WF.08 PR run already reported two screenshot differences.
The targeted local comparison passed the compact dark shell and reproduced
the one-pixel article-category difference. The checked-in visual references
were used for the comparison.

WF.10 production sign-off requires A1–A7, actual role checks and a passing
full acceptance run. Stop on any cross-tenant access, unapproved or duplicate
chargeable effect or mismatched stock or document state. Use existing native
correction flows for already committed effects. For a regression in the new
wake path, restore the previous API build. The persistent print receipts and
periodic runner remain compatible. This change has no migration.

Serverdiscounter checks in WF.10 are read-only and WF.05 remains in review
mode. AP08-WF.09 and end-to-end Commerce acceptance depend on AP06. Tauri,
physical printing and device execution follow ADR 0032. A simulated provider
receipt only counts as adapter contract evidence.
