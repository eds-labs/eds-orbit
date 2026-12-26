# AP08-WF.03 Dispatch workspace

The Dispatch workspace under ERP → Shipping processes released warehouse
orders. The Sales order list and Logistics shipment list retain their own
entrypoints. The workspace defaults to open work sorted by promised delivery
date, undated orders last. Search and filters run on the server. Orbit Studio
resolves the independent table and quick view. Operators can select up to 25
orders to review current eligibility, then open a native action for each.

A released order can be ready, partially ready, blocked, in picking, awaiting
physical handover, or shipped. The display retains both current readiness and
transport progress for a remaining quantity. A label or booked delivery note
does not represent handover. Outbound parcel positions are matched by delivery
and original Sales position, including consolidated deliveries. Missing or
inconsistent evidence is shown as unknown. Returns are excluded from outbound
coverage. The detail projection retains exact parcel quantities even when they
cannot be represented in the order's commercial unit.

The single-order delivery assistant keeps its preview, one explicit booking,
and replay behavior. In dispatch it verifies the current approved reservation
or active pick and reuses the native delivery command. The workspace offers
native PDF and browser print, saves invoice drafts from actual billable
delivery positions, and links to the existing Finance issuance workflow. The
existing managed shipment components handle parcel preparation, handover,
labels and tracking.

## API and access

All paths are scoped under `/api/projects/{projectId}/finance/sales` and use
existing Sales and Logistics access rules:

- `GET /dispatch-workspace` reads filtered orders. Continue until
  `nextCursor` is null, including after an empty result page.
- `GET /dispatch-workspace/{orderId}` reads the selected order's quantities,
  confirmed pick and related delivery and shipment references.
- `POST /dispatch-workspace/eligibility` is read-only. Continue with
  `remainingOrderIds` when the request reaches its assessment budget.
- `GET /orders/{orderId}/dispatch-delivery-assistant` prepares the native editor.
  Its `/preview` and `/book` routes revalidate the dispatch token and selection.
  Retry an uncertain booking with the identical request key and payload.

The boundary is high risk because a user can book stock and delivery documents.
The read model exposes minimal order and shipment facts in a read-only project
transaction. Booking, stock, print, billing and Logistics actions each retain
the owning service's checks, consistency rules and audit. The dispatch list
does not grant new roles. Local acceptance uses synthetic data. Coverage
includes denied roles, cross-project lookups and replay.

## Activation and recovery

`ORBIT_SALES_DISPATCH_WORKSPACE` defaults to `false`. A separately approved
pilot can enable the entrypoint and API independently of
`ORBIT_SALES_AUTO_RESERVE_RECEIPTS`. No schema migration is required. Stop new
dispatch processing by setting the workspace flag to `false`. Booked flows
remain available via native Sales, Inventory, Logistics and Finance entrypoints.
Use each domain's existing correction workflow for a booked transaction.
Monitor conflicts, uncertain attempts, incomplete evidence and parcel-to-order
allocation during the pilot.

Qualified new positive receipts can allocate stock to backlog when the
independent receipt feature is enabled. Earlier promised dates take priority,
followed by older releases. A reservation released by order amendment or
cancellation does not trigger automatic allocation. The manual backlog
workspace remains available where the operator is authorized.

The existing readiness token, order and pick identifiers, and delivery and
shipment references form the future pack-table and workflow handoff. Carrier
integrations, the pack table, Print Agent and workflow authoring are follow-up
packages.

## Local acceptance

- The related API, Logistics, navigation and Studio run passed 70 tests. It
  covered scoped filtering and pagination, confirmed picks, replay, same-order
  and consolidated handover, exact carton quantities and old focused shipments.
- The dispatch Playwright spec passed both scenarios in Chromium and WebKit
  against an isolated native fixture. The scenarios exercised keyboard row
  selection, saved columns, batch review, partial booking, browser print, invoice
  drafts, parcel preparation, handover and return to the selected order.
- The access matrix changed only for the six new routes. Each is unauthenticated
  for anonymous callers and inaccessible to project outsiders and system
  administrators. The dedicated workflow tests also exercise enabled-module
  access in the actual owning project.
- A separate module registry test already fails on the unchanged base
  `df4be7f2` because `DeletedProjectObject` has no registered owner.
