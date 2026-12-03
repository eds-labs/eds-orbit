# AP02.6 — Purchase approval and goods receipts

AP02.6 is partial. Purchasing can approve a source-priced draft into a numbered order and post partial or full receipts for stock-tracked articles. The local implementation covers the normal receipt path. Cancellation, supplier returns, replacements and the full order workspace are separate follow-up work.

## Draft and binding order

- An authorized Purchasing editor creates a [sourced draft](../../../apps/api/src/modules/purchasing/order-draft-routes.ts) with up to 20 lines. The draft pins the supplier, concrete article and supplier SKU, localized purchasing text, exact quantity, currency, effective price revision, Inventory unit ratio and any selected Finance payment term. The expected source version and price revision protect the save against concurrent changes.
- A Purchasing owner approves the draft with `POST /api/projects/:projectId/purchasing/order-drafts/:id/issue`. The [order service](../../../apps/api/src/modules/purchasing/orders.ts) rechecks current module access, supplier and source activity, the effective price on the quoted date, the current Inventory conversion and purchase eligibility, destination and regulatory rules, and the optional Finance condition. The order receives a project-local sequence number and freezes the ship-to address and promised delivery day. The immutable draft retains the commercial snapshot. A draft can be approved once, and a matching request UUID replays the numbered order.
- `GET /purchasing/orders` lists and pages scoped orders by draft, supplier, article and status. `GET /purchasing/orders/:id` returns the frozen details and ordered, received and remaining quantities in both purchase and base units. Purchasing price-read access is required. An authorized editor can read historical orders after supplier or source changes. The request paths use the `/api/projects/:projectId` prefix.
- In **Purchasing → Suppliers → Sources → Prices → Purchase order drafts**, select an existing draft to fill the destination and approve it. The same panel shows the resulting order, per-line quantities and status, compatible stock-position choices and paginated receipt history. The approval is local and triggers no supplier transmission.

## Receipt and stock authority

- `POST /purchasing/orders/:id/receipts` requires Purchasing receipt and Inventory stock-write authority. A request may contain up to 20 distinct order lines and names a real Inventory position per line. The selected positions come from the Inventory-owned read contract. The [receipt service](../../../apps/api/src/modules/purchasing/order-receipts.ts) uses the frozen unit ratio and exact decimal and integer arithmetic. A delta must be a positive whole number of base units inside the supported range. The default is to reject delivery above the open quantity.
- The existing project transaction lock serializes issue, receipt and stock writes. Purchasing stores the receipt and lines and calls the [Inventory-owned committed receipt operation](../../../apps/api/src/modules/inventory/purchase-receipts.ts) in that transaction. Inventory re-resolves the persisted line, actor, concrete article, position, base unit, module state and regulatory rules before posting. The receipt and all stock, audit and Inventory outbox effects commit or roll back together.
- Each receipt line owns a stable movement UUID and an Inventory key namespaced by that line. A project-scoped request UUID and canonical payload hash make exact retries replay the committed receipt. A changed payload under the same key returns a conflict. An ambiguous response can be reconciled via `GET /purchasing/orders/:id/receipts/:requestId`. The browser retains only the opaque request UUID across a reload. Exact same-form retries keep the entered values in memory.
- Open quantities come from the original quantities minus committed normal receipts. The order is open before any receipt, partial after a receipt with outstanding positions and completed when every line reaches zero remaining. A failed movement changes neither status nor rest. The flow creates no payable, ledger entry, return or replacement.

## Data and rollback

[Migration 202612030109](../../../packages/db/prisma/migrations/202612030109_purchasing_order_receipts/migration.sql) adds five FORCE RLS tables with scoped relationships. Issued and received rows are append-only under the app role. Only the order counter's last number is updatable. A deferred foreign key requires an Inventory movement with the receipt line's ID in the same project before the transaction can commit.

The isolated upgrade rehearsal applied migration 109 after the previous 96 migrations. The old draft, line and price revision kept the same fingerprint. The existing synthetic partner, manufacturer, addresses, contact, CRM link and historical Sales offer also survived the upgrade. A code rollback may hide the new routes and UI. Keep the additive tables and all posted stock history, and reconcile any posted records before rolling forward again.

## Requirement coverage

| ID | Verified slice and follow-up |
| --- | --- |
| BEZ-019 | Scoped order history can filter by concrete article. A dedicated link from the Inventory article workspace remains open. |
| LIE-043 | Local numbered orders and open or partial state, with supplier and article filters and the existing draft detail UI. The dedicated order list with its full filter and preference controls remains open. |
| LIE-044 | Completion after fully posted goods receipts and durable, readable history. Cancellation and other closure rules remain open. |
| LIE-045 | Partial and full stock receipts against approved lines. Inventory posting, exact retry, lost-response recovery, actor checks and atomic rollback have local evidence. Non-stock acceptance needs its own contract. |
| LIE-046 | Exact remaining normal quantities in the frozen purchase unit and physical base units. Include approved cancellations once that lifecycle exists. |
| LIE-047 | Supplier return still needs original receipt traceability, protected Inventory withdrawal and an approved Finance boundary. |
| LIE-048 | Replacement still needs an approved link to the supplier return and independent quantity reconciliation. |

## Local evidence

- The full pre-change regression first passed on `98e5e017` with 8,757 passing, 9 skipped and zero failures across 781 files. The [progress log](ap02-progress.md) links the continuation gates and the local command logs.
- The [PostgreSQL HTTP integration](../../../apps/api/tests/purchasing-order-receipts.integration.test.ts) tests issue and snapshot rules, two partial receipts with a 4-to-1 unit ratio, open/partial/completed queries, receipt replay and conflict, project and module roles, stale or blocked articles, parallel over-receipt, rollback on a failing second line and rejection of a commit without the required stock movement.
- [Chromium](../../../apps/web/tests/ap02-purchase-order-receipts.spec.ts) drove the real approval and 4+6 receipts against the isolated database. It lost both committed responses deliberately, recovered the first by exact POST retry and the second by GET after a reload, and verified 10 pieces on hand and two receipt rows. The old draft UI test passed in the same run. [Desktop](../../evidence/ap02/purchasing-receipts-desktop.png), [390 px](../../evidence/ap02/purchasing-receipts-390.png), [320 px](../../evidence/ap02/purchasing-receipts-320.png).
