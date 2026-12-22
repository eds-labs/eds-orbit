# ERP Sales order workflow acceptance

The six-step scope follows the [approved order workflow plan](https://chatgpt.com/space/page_1c89b6442ec08191b438291b6593aff8). The local acceptance uses branch `codex/erp-order-save-release` from `f3ae27a3`, an isolated PostgreSQL and Redis environment, and synthetic accounts, customers, stock and Commerce data.

## Acceptance matrix

| Step | Evidence |
| --- | --- |
| 1. Save draft or release | A saved draft has no stock reservation. The create and saved-draft flows release through the shared command. Identical replay returns the same order. Validation, role and discount failures leave no partial release. |
| 2. Maintain reservations | A quantity of 10 with 6 in stock reserves 6. Reducing the order to 5 releases 1. Another order can reserve that unit. Increasing the original order to 9 keeps existing reservations and leaves the uncovered quantity outstanding. Reservation changes share the order transaction. |
| 3. Revise and protect documents | The released order is edited in place. The amount, shipping address and reservation change are verified. The issued confirmation PDF stays byte-identical and a new confirmation uses the new revision. A confirmed pick protects its selected data. The invoice for the first delivery retains its six booked units at their recorded price. |
| 4. Allocate receipts | The combined scenario gives the earlier promised order the next receipts while leaving the later order's existing reservation intact. The dedicated allocation suite also checks the oldest release on date ties, undated orders last, failed allocation recovery and duplicate receipt handling. |
| 5. Determine shipping readiness | Stock reservation and order release are independent of readiness. A partial selection requires explicit permission. An otherwise eligible line remains available when another line requires transport review. A receipt invalidates the previously issued pick token. An active pick removes its order from the queue for new picks. |
| 6. Release imported orders | An authorized synthetic Commerce order uses the native release and stock path. It competes for the same stock as the manually entered order. Replaying the Commerce order after later receipts returns its original ID and leaves stock unchanged. Dedicated cases cover source isolation, conflicts, grant and mapping failures. |

The combined fixture is in [sales-shipping-readiness.integration.test.ts](../../../apps/api/tests/sales-shipping-readiness.integration.test.ts). Targeted negative and lifecycle checks are grouped in [sales-order-release.integration.test.ts](../../../apps/api/tests/sales-order-release.integration.test.ts), [sales-order-revisions.integration.test.ts](../../../apps/api/tests/sales-order-revisions.integration.test.ts), [sales-receipt-allocation.integration.test.ts](../../../apps/api/tests/sales-receipt-allocation.integration.test.ts), [sales-order-advances.integration.test.ts](../../../apps/api/tests/sales-order-advances.integration.test.ts) and [sales-commerce-order-import.integration.test.ts](../../../apps/api/tests/sales-commerce-order-import.integration.test.ts). The Vorkasse cases check outstanding and satisfied coverage, and the requirement to check payment again when the commercial revision changes.

## Corrections from the review

- A saved standard draft can now be released directly from its order review. The action uses the same atomic reservation command as the editor. Configured discount and process exceptions retain their review path.
- A direct delivery or service proof advances the operational order version. A stale editor cannot reinterpret a quantity already booked as a new remainder. Existing replay returns the original booking.
- The legacy revision path reuses governed discount and price checks. A quantity-tier change requiring a new quote is directed to the native editor. When only an open remainder moves to another tax route, the booked line retains its historical VAT and the open lines and freight use the new route.
- Shipping readiness can offer eligible lines in a partial shipment and explain blocked lines. The queue retains its expansion cursor when it reaches the scan budget. The browser refreshes readiness after relevant local writes and when returning focus to the tab.

## Shipping handoff

The queue exposes each position's ready quantity. A `ready` order can carry reasons for excluded positions when partial delivery is allowed. Only positions with a positive ready quantity are included in the proposed pick. The final selection is revalidated together by the native pick planner. If the bounded eligibility checks cannot establish a safe selection, the row is blocked for review. Payment, shipping method, address and project authorization remain order-wide checks.

## Local verification

- The dedicated final pricing, order revision, service proof and advance-payment run passed 22 cases in four suites.
- Chromium passed nine core, confirmation and revision cases plus three order-workspace cases. The tests cover the standard mobile release, partial shipping, split delivery and invoice issue, the saved review flow, Studio history, quick and full order views, and keyboard and list state retention.
- WebKit passed three mobile cases covering one-click release, partial shipping and the confirmed-pick lock.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm api:generate`, `pnpm framework:check`, ERP requirements validation and `git diff --check` passed. The build was local.
- Browser evidence is in `.runtime/erp-workflow-ap08-final-chromium.log`, `.runtime/erp-workflow-ap08-final-workspace.log` and `.runtime/erp-workflow-ap08-final-webkit.log`. The workspace log contains the passing replay of the three older workspace scenarios after the local issuer fixture correction.

The local ERP acceptance passed **222 tests in 30 integration suites**. It includes the combined lifecycle, native Sales and Purchasing behavior, Commerce compatibility, and the HTTP access and PostgreSQL RLS matrices. The run log is `.runtime/erp-order-workflow-backend-acceptance.log`. The unfiltered repository run started before the corrections and was stopped after the definitive ERP matrix passed. A final repository-wide test result is pending.

## Pilot and rollback

Enable receipt-driven allocation separately with `ORBIT_SALES_AUTO_RESERVE_RECEIPTS`. It defaults off. Plan independent pilot activation and stop controls for the editor write path and the shipping handoff before any production rollout. Use existing authorization for the ERP project and retain already-issued documents, revisions, reservations and posted stock movements when stopping new processing. Reconcile incorrect movements through the existing correction workflow. Monitor reservation differences, pending and failed allocation events, conflicts and shipping blockers during the pilot.

This acceptance covers the shipping and packing contracts and the authorized synthetic Commerce handoff. Standalone dispatch and pack-table workspaces, the live AP06 adapter, externally held reservations and global backlog replay are separate scopes. The local workflow needs no schema migration.
