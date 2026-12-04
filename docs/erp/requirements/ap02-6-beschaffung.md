# AP02.6 — Purchase orders, inbound stock and supplier corrections

AP02.6 implements the stock-tracked Purchasing lifecycle locally. Draft approval, receipts, cancellation, supplier returns and linked replacements each use their own authoritative records. The order workspace exposes the commercial snapshot and actual event history. The flow has no supplier transmission, carrier action, payable or credit posting. Non-stock acceptance and transport workflows requiring additional condition or mode data need their own owner contracts.

## Order and ordinary goods receipt

- An authorized Purchasing editor creates a [sourced draft](../../../apps/api/src/modules/purchasing/order-draft-routes.ts) with up to 20 lines. It pins the supplier, concrete article and supplier SKU, localized purchasing text, quantity, currency, applicable price revision, Inventory unit ratio and any selected Finance payment term.
- A Purchasing owner approves it through `POST /api/projects/:projectId/purchasing/order-drafts/:id/issue`. The [order service](../../../apps/api/src/modules/purchasing/orders.ts) rechecks supplier/source activity, effective price, live Inventory conversion and regulatory rules, destination and optional Finance term. The order freezes its project-local number, delivery address and promised date. Its immutable draft retains the commercial snapshot.
- `POST /purchasing/orders/:id/receipts` requires Purchasing receipt and Inventory stock-write authority. The [receipt service](../../../apps/api/src/modules/purchasing/order-receipts.ts) converts through the exact frozen ratio, validates integral base units and rejects more than the open order-line quantity. The [Inventory owner](../../../apps/api/src/modules/inventory/purchase-receipts.ts) validates the actual position and appends the stock movement within the same scoped transaction. An order without receipts is open. An order with some receipts and outstanding quantities is partial. An order fully received is completed.
- The API paths below use the `/api/projects/:projectId` prefix. The originating detail under **Purchasing → Suppliers → Sources → Prices → Purchase order drafts** remains available. The issued order also appears in the dedicated **Purchase orders** workspace.

## Cancellation, return and replacement

| Operation | Authorization and effect |
| --- | --- |
| [Cancel open quantities](../../../apps/api/src/modules/purchasing/order-cancellation.ts), `POST /purchasing/orders/:id/cancel` | Purchasing owner with a reason. The server snapshots and closes every current open line balance. Inventory activation and stock writes are unnecessary. Existing receipts remain booked and replayable. A new normal receipt is refused after cancellation. A completely received order cannot be cancelled. |
| [Supplier return](../../../apps/api/src/modules/purchasing/supplier-returns.ts), `POST /purchasing/orders/:id/returns` | Purchasing owner and current Inventory stock writer. Each return cites an original normal receipt line and uses its frozen exact ratio. Cumulative returns from a line are capped at the original received quantity. Inventory verifies the matching original movement and withdraws from the actual receipt position without consuming reserved stock. The explicit supplier destination passes the Inventory transport gate. Technical cases that require missing transport context remain blocked. |
| [Approve replacement](../../../apps/api/src/modules/purchasing/order-replacements.ts), `POST /purchasing/orders/:id/replacements` | Purchasing owner approves a specific quantity against a posted return line. The aggregate approved amount cannot exceed that line's returned amount. Approval alone never changes stock. |
| [Replacement receipt](../../../apps/api/src/modules/inventory/purchase-replacements.ts), `POST /purchasing/orders/:id/replacements/:replacementId/receipts` | Purchasing receipt and Inventory stock-write authority. Each partial receipt checks its independent authorized balance, exact conversion, regulatory eligibility and actual compatible stock position before posting the positive movement. A return or replacement never reopens a cancelled or completed normal order. |

Each write uses the shared project transaction lock, a scoped request UUID and canonical payload hash. Exact retry recovers the original event, while changes under the same request ID are rejected. Returns and replacement receipts use distinct immutable movement keys. PostgreSQL defers the receipt/return line's movement reference to commit, so the commercial event and its stock movements, audit and Inventory outbox effects either commit together or roll back. The normal receipt, return and replacement APIs expose scoped recovery reads by request UUID. The browser retains only the opaque UUID after reload and holds the submitted values in memory while the form is open. Audit entries identify the event, order and line references without copying free-text reasons.

## Dedicated order workspace and projections

`GET /purchasing/orders` pages issued orders and filters before paging by supplier, article, status, issuance date range and outstanding status. The text filters match the frozen supplier name or article SKU/name. The date range and its display use UTC calendar days. Personal column layout and stable server-side sort are saved per signed-in user and project at `GET/PUT /purchasing/order-list-preference`. A historical record does not depend on live article, supplier or Finance entitlement to display its saved business fields.

The workspace uses the shared configurable table, resizable quick pane and addressable full view. The quick and full views read the same scoped API. The full view shows order positions, commercial details and native receipt, cancellation, return and replacement operations. Supplier and Inventory article links open the same overview with their real IDs in the filters. Commercial history remains subject to Purchasing price-read access.

## Requirement coverage

| ID | Local evidence |
| --- | --- |
| BEZ-019 | Article-linked order history via a scoped article filter and the Inventory article's Purchasing link. |
| LIE-043 | Numbered orders and a filtered, configurable open-order list. |
| LIE-044 | Complete receipt and cancelled-balance states with retained history. |
| LIE-045 | Partial and full goods receipts in the frozen units with exactly one Inventory movement per committed line. |
| LIE-046 | Exact ordered less received and cancelled quantities. Supplier correction and replacement balances are separate. |
| LIE-047 | Supplier returns scoped to the original receipt line and stock position, with quantity caps and reservation protection. |
| LIE-048 | Explicit replacement authorization linked to an actual supplier return and independent partial replacement intake. |

## Data and rollback

The migrations are additive and require no backfill. [109](../../../packages/db/prisma/migrations/202612030109_purchasing_order_receipts/migration.sql) adds orders and stock receipts. [110](../../../packages/db/prisma/migrations/202612030110_purchasing_order_cancellation/migration.sql), [111](../../../packages/db/prisma/migrations/202612030111_purchasing_supplier_returns/migration.sql) and [112](../../../packages/db/prisma/migrations/202612030112_purchasing_replacements/migration.sql) add immutable cancellation, supplier return and replacement events with FORCE RLS, scoped foreign keys and SELECT/INSERT grants. Apply the schema and grants before enabling the application routes.

A dedicated upgrade rehearsal ran from 97 to 100 migrations. The old draft, line and price version retained the same fingerprints. A synthetic issued order of 10 with a committed receipt and physical stock of 4 also retained its complete fingerprint. The pre-existing partner, manufacturer, addresses, contact, CRM link and historic Sales offer passed the original preservation probe. No receipt or correction was generated by migration.

For a code rollback to a version predating cancellation, quiesce Purchasing lifecycle writes first. That earlier writer does not account for cancelled balances. Retain all tables and movement history and roll forward before admitting further writes. Keep scoped native corrections append-only. A production rollout has its own schema approval and backup/restore gates.

## Local evidence

- The [PostgreSQL HTTP integration](../../../apps/api/tests/purchasing-order-receipts.integration.test.ts) covers approval, exact receipt, cancellation and receipt racing, a return from one specific receipt, concurrent over-return, reserved-stock rollback, replacement approval and receipt caps, replay, disabled modules, roles, project isolation, list filters and preference separation. The [progress log](ap02-progress.md) records the focused and wider test runs.
- [Chromium lifecycle test](../../../apps/web/tests/ap02-purchase-order-receipts.spec.ts) drives both the original 4+6 receipts and an independent 4-of-10 order. It cancels 6, returns 2 from the original position, recovers a deliberately lost return response, and receives two separate replacements of 1. Normal open quantity stays at zero, scope and movement counts remain intact, and stock returns to 4. [Cancellation](../../evidence/ap02/purchasing-cancellation-390.png), [supplier return](../../evidence/ap02/purchasing-return-390.png) and [replacement](../../evidence/ap02/purchasing-replacement-390.png) at 390 px.
- [Chromium overview test](../../../apps/web/tests/ap02-purchase-order-overview.spec.ts) verifies actual two-page results; supplier, article, date, status and outstanding filters; restored focus from the full order; personal settings after reload; and real supplier and Inventory article entry points. The combined Chromium run includes this scenario and the previous sourced draft. [Desktop at 2560 px](../../evidence/ap02/purchasing-overview-2560.png), [390 px](../../evidence/ap02/purchasing-overview-390.png), [320 px](../../evidence/ap02/purchasing-overview-320.png).

## Supplier return destination snapshot

The native return allows an authorized user to select a scoped CRM returns address for the seller on its exact issuing purchase order. The API validates the reviewed partner version, the exact address purpose and its country against the regulated destination. The immutable return stores the chosen address. The original country-only flow remains available. A committed request replays before accessing live CRM data, and the historical view suppresses address fields when the source becomes unauthorized.

Finance payable delivery and billing still need an owning purchase-to-invoice handoff. The return remains an Inventory-backed movement rather than an implicit supplier credit or a carrier request.

[Supplier document integration](../../../apps/api/tests/purchasing-supplier-document.integration.test.ts) · [Returns browser](../../../apps/web/tests/ap02-purchase-order-receipts.spec.ts).

[Supplier return address at 390 px](../../evidence/ap02/ap02-supplier-return-address-390.png).
