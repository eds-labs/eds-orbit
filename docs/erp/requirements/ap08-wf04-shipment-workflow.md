# AP08-WF.04 Shipment workflow

The parcel panel is shared by the Dispatch workspace and the Sales delivery
record. The booked delivery is the grouping key. Its parcel rows retain their
own IDs, assigned delivery positions, dimensions, files and tracking numbers.
The open-order queue continues to show outstanding quantities after a partial
delivery. A new delivery has its own parcel allocation. The shipping method
and recipient default from the booked delivery when available. Sender,
carrier, service, and account data come from Logistics shipping methods.
Operators can edit parcel contents and dimensions while the parcel is still
eligible. A definitive cancellation releases its parcel capacity. A replacement
uses a new parcel ID linked to the cancelled parcel in the same delivery.

## Operational boundaries

- Sales books the stock issue with the delivery note. Parcel actions use the
  booked stock and delivery position evidence.
- Label creation means a PDF is available. Print and reprint read the saved file
  by ID and leave carrier booking and stock unchanged. Manual and external
  shipping use a saved carrier PDF and a manually entered tracking number.
- Handover records a physical transfer. Actual tracking progress also provides
  transport evidence. Dispatch distinguishes label availability, handover and
  remaining quantities. A parcel with a label awaiting transfer remains open.
- An unbooked parcel without a carrier label can be cancelled locally. Cancellation of an externally booked
  label requires a reference or confirmation from the operator. Automated
  cancellation settles only on definitive adapter evidence. An uncertain
  cancellation keeps its parcel allocation reserved. Cancellation and replacement
  retain the audit history and leave the Sales stock issue intact.
- Automatic booking, void and tracking can be exercised with the registered
  test adapter and configured fixture account. A first live carrier requires
  a separate release decision.

## Scoped actions

The paths below are under `/api/projects/{projectId}/finance/shipping`. The
native Logistics module and project permissions apply.

- `GET /workflow/deliveries/{id}` returns the exact delivery, parcel allocations,
  defaults and currently available actions.
- `POST /managed` creates a parcel using the existing request key, current
  method revision and delivery capacity. A replacement supplies
  `replacesShipmentId`.
- `PATCH /workflow/parcels/{id}` edits with the current parcel version.
- `PUT /{id}/label-file?expectedVersion={version}` imports a PDF and
  `GET /{id}/label?labelFileId={fileId}` pins retrieval to the intended artifact.
- `POST /workflow/parcels/{id}/book`, `/handover` and `/cancel` each perform one
  action against the current parcel version. `/book/reconcile` and
  `/cancel/reconcile` handle unresolved carrier results.
- `POST /workflow/batches/preview` validates an explicit parcel list for
  booking, printing or handover. `POST /workflow/batches` persists the confirmed
  preview, `GET /workflow/batches/{id}` reads the actor's receipt, and
  `POST /workflow/batches/{id}/resume` continues a safe retry. Each parcel
  retains its own outcome. Dispatch keeps the selection when the operator
  moves between orders. Print receipts identify the authorized artifacts.
  The browser groups available labels in one print job and shows which PDFs
  could not be prepared. The browser renders the print pages at 300 DPI and
  preserves the PDF page dimensions. Original PDFs remain available
  individually. Physical printer sizing and barcode scanning are pilot checks.

Stable delivery, parcel, label and action identifiers and the owning Logistics
commands are the integration boundary for the pack table, Print Agent,
Connect and the ERP workflow engine. External side effects must use the
existing carrier lease and reconciliation rules.

## Activation and recovery

`ORBIT_LOGISTICS_SHIPMENT_WORKFLOW` defaults to `false` and is independent of
the existing Dispatch workspace flag. The additive migration preserves
historical shipments and stock. A production rollout requires a reviewed
migration, verified database recovery, and a separate approval to enable the
flag. Monitor stuck bookings and voids, duplicate booking attempts, missing
labels, batch errors and discrepancies between handover and tracking. If the
pilot must pause, disable the workflow flag and retain the additive schema and
recorded evidence. Resolve uncertain adapter operations before authorizing a
replacement. Use the existing Sales correction flow for delivery stock
corrections.

## Acceptance

- Both entry points show the same parcels and refresh delivery coverage after
  create, edit, cancellation, upload and handover.
- Multiple parcels can split booked quantities. Remaining quantities and
  simultaneous claims are validated server-side. Separate and rest deliveries
  keep their own positions.
- Retried booking and handover keep one provider reference and one transition.
  Label retrieval and reprint leave shipment bookings and stock unchanged.
- Partial failures in a batch leave successful parcel results intact and
  report the next action on unresolved entries. Access is scoped by project
  and actor.
- The migration rehearsal with historical shipment and stock data runs with
  `bash scripts/check-ap04-warehouse-upgrade.sh ap08-wf04`. It verifies preserved
  history, replacement uniqueness, immutable committed parcels and real-role
  visibility.

## Local verification

The isolated API tests cover stale versions, replacement capacity, provider
response loss, confirmed and unresolved cancellation, actor and project
isolation, unchanged stock movements and duplicate tracking events. The access
matrix adds the eleven workflow endpoints and retains the existing outcomes.

The Playwright spec `ap08-shipment-workflow.spec.ts` covers the delivery and
dispatch entry points in Chromium and WebKit, including mobile layout, manual
PDF upload, one print invocation, handover and combined selection from two
orders. The spec checks the rendered label dimensions and stubs the operating
system print dialog. Run it against the isolated AP08 fixture with dispatch,
database Files and the shipment feature flag active.

The existing registry expectation for `DeletedProjectObject` also fails on
the base revision. The Logistics registry owns the new batch table.
