# AP PACK 01 · Orbit Packtisch API

The Packtisch pilot runs on Orbit Core. The project-scoped queue is created from confirmed Sales picks in explicitly configured warehouses and manual PDF shipping methods. The same Sales write transaction records the routing decision before the pick event. The queue uses the promised delivery date from Sales and then the order in which confirmations arrived. The Packtisch workspace license, project activation, owning-module permissions, station membership and device binding are independent gates.

## Local setup

- Use an isolated worktree database and Redis namespace. Apply the migrations with the existing migrator and restricted runtime roles.
- Enable the Packtisch installation feature with `ORBIT_PACKTISCH=true`. Assign the explicit Packtisch entitlement to the workspace. An internal test workspace can use `ORBIT_INTERNAL_PACKTISCH_WORKSPACE_ID`.
- Enable Packtisch and its Sales, Inventory and Logistics dependencies in the project. Enable the Sales dispatch workspace and ERP document output features for the exercised paths.
- A system administrator can enable an existing pilot account through `PUT /api/admin/packtisch/pilot-users/:id`. The user enrolls an authenticator in the Orbit browser flow. A completed TOTP check is required for the Desktop grant.
- A project owner opens **ERP → Administration → Pack stations** or **Project settings → Modules → Pack stations**, configures the warehouse, site, document routes and station roles, and issues a short-lived device invitation. The operator pairs the authorized native installation using the invitation. The native app uses the system browser and the OS credential store.
- Select a manual PDF shipping method and configure the existing WF.08 document routes. Configure the matching OS queue and print parameters in the native Device Manager. The route's printer label must match the name of the locally approved device.

## Contracts and recovery

The native endpoints live under `/api/desktop/v1/projects/{projectId}/packtisch`. See the [versioned OpenAPI document](../../packages/schemas/openapi-desktop-v1.json). The generated TypeScript client uses the same Fastify route schemas. Desktop transport uses the static Public Client, OAuth Authorization Code with PKCE S256, a loopback callback, a short-lived opaque bearer credential and rotating refresh credentials. Project scope and the device grant are checked on each station request.

- **Packing.** A database lease fences writes by generation and revision. The current lock also protects the order from Web, consolidated, batch and workflow deliveries. A paused or expired lease retains the protected task. A supervisor checks the goods before transferring the task or freeing it for Web delivery. On the station, the recovery list shows interrupted work in the same warehouse and previously booked work for continued shipment and printing.
- **Network loss.** New scans pause. The client reloads the server draft and resolves submitted observation IDs before it resumes capture. An identical request returns its recorded result. Request IDs with different payloads conflict.
- **Shipping.** Sales books the confirmed delivery once. Logistics validates its native parcel portions, packaging and manual PDF method. Each parcel requires confirmed items and valid dimensions. Weight is required by default. A versioned manual PDF method can permit an omitted weight when the applicable tariff, regulatory and packaging checks allow it. Selected packaging requires an actual weight. Operators can enter a measured weight manually. Supply the PDF through the scoped Logistics upload. When a packaging type tracks material, confirm its Inventory position through the existing Logistics packaging workflow. Confirm handover explicitly after checking the shipment. Use native owner correction paths for already booked effects.
- **Printing.** WF.08 keeps the job, immutable artifact, route and attempt. The Desktop verifies the signed claim and digest and submits only to the approved AP02 local queue. A spool receipt records acceptance. A crash or uncertain submission requires case resolution before another attempt. Reprint uses a linked WF.08 job and the same PDF version.

## Installed station setup

- `GET /api/desktop/v1/packtisch/compatibility` describes the Orbit product,
  Core version, desktop protocol range and minimum desktop release. It is
  available without a session when the installation enables Packtisch.
- `GET /api/desktop/v1/packtisch/projects` accepts the Packtisch bearer
  before station activation. It lists only current business projects visible
  to that identity and uses an optional project UUID cursor.
- `GET /api/desktop/v1/projects/{projectId}/packtisch/setup` requires
  current project access and Packtisch and ERP permissions. It lists enabled
  stations granted to the caller. It does not expose device credentials.
- `POST /enroll` still takes the device ID and existing one-use code. The
  bundled activation code includes both values. An optional
  `expectedStationId` binds the enrollment to the selected station. The
  update consumes exactly one unexpired invitation within its scope.
- As long as Orbit still has the newly issued code in the open settings page,
  an owner can hide, show or copy the complete code. On reopening the page,
  **Create new pairing code** issues a replacement for the same unpaired device
  and invalidates the previous code. Credentials are stored as verifiers.
- **View order** opens a read-only preview. **Start packing** takes the lease.
  **Cancel packing** requires confirmation and is available for the owning
  operator and device before delivery booking, including after capture or pause.
  Return physical goods as indicated before confirming. The cancelled draft is
  closed and the same confirmed pick returns to the queue. A new claim starts
  with an empty draft. The order and its confirmed pick remain auditable.
- `GET /context` includes booleans for other open work on the bound device
  and unresolved WF.08 work at the station. The server continues to own
  session receipts, lease fencing, print state and device restrictions.

See [pilot configuration and acceptance](packtisch-test-environment.md).

## AP PACK 02 station contract

- `GET /orders` accepts a bounded search term before cursor pagination. The
  station warehouse and project limit every result. The list includes the
  Sales customer display name, method name when available, and the number
  of expected packing positions. Promised delivery day, pick arrival time and
  task ID continue to order the queue.
- Preview and confirmed Pick List PDFs encode the same stable Sales order ID
  as Code 128 with the `ORBIT:` prefix. The printed order reference remains
  available for manual search. `POST /sessions` accepts either the existing
  task ID or that barcode. The station resolves only eligible tasks in its
  scope and uses the existing claim guard. A preview is usable after Sales
  confirms the pick and routes the work.
- `GET /sessions/:id?observationId=…` returns the current draft and the
  requested scan outcome for its authenticated operator and device. An
  observation lookup has no write effect. After an ambiguous response the
  station can advance the existing lease revision before concluding a scan
  was absent. It asks for a fresh scan when no receipt exists, and shows
  unsent scans explicitly. Only receipt identifiers and revisions are kept
  locally for recovery.
- Shipment reads return current document status per delivery and label for
  the station. Spooler acceptance and confirmed output are separate states.
  WF.08 reconciliation and the existing reason and permission rules apply
  before any reprint.

This local implementation covers the desktop portions of ERP requirements
`LAG-024`, `LAG-026` and `LAG-027`. Physical equipment qualification and
the broader traced inventory and multi-parcel workflows have their own
acceptance packages.

## AP PACK 03 trace evidence

The station submits a `trace` action on the existing session action route.
The request identifies a piece and pick position with `lineId` and `itemId`.
A serial capture supplies the printed serial code for one unit. A lot capture
supplies the printed lot code and a positive whole number of units. For a
required date, send the date observed on the label as `expiryDate`.

The server checks the current Sales pick and Inventory allocations, assigns
available confirmed trace slices to the piece in pick order, and saves the
trace IDs and quantities in the existing draft. A `remove-trace` action clears
the given serial or lot from that piece and position before booking. Both
commands use the existing request ID, revision and lease generation. The
session observation endpoint reports accepted or rejected trace captures by
request ID, including after a lost response.

Packing checks and booking require exact totals for each confirmed trace per
position, including the date evidence required by Inventory. The existing
Sales booking remains the owner of the delivery and its Inventory movements.
Older untracked drafts continue to use the ordinary quantity path.

This change starts `LAG-025` acceptance on the server. Station views,
GS1 input and the read view for a booked shipment are subsequent work.
See the [AP PACK 03 acceptance record](../erp/requirements/ap-pack-03-acceptance.md).

## AP PACK 04 development contract

The multi-parcel path remains a development candidate. Its installation feature
`ORBIT_PACKTISCH_MULTI_PARCEL` defaults to false and still requires the separate
Packtisch entitlement, project activation and station binding. The session
context advertises `multiParcel` when the path is available. Pack checks and
booking in that path require desktop action `contractVersion: 4`.

Parcel IDs remain stable. The server persists numbers in creation order and
retains a high-water mark when an empty parcel is deleted. The `move` action
uses two parcel IDs, an exact pick position, and either a decimal quantity or
explicit trace slices. An accepted move receives an observation receipt. The
station reads that receipt and the current draft after a lost response. It
keeps the original expiry evidence and does not request another move
automatically.

A station can save manual or stable scale weight separately from the packaging
inspection. The inspection is recorded only when the operator confirms it for
the current contents and measurements. Packaging reads and the material
choices use existing Logistics and Inventory eligibility within the station's
warehouse. The preflight compares aggregate material demand with free stock,
maps complete sets and physical units in Sales, and checks parcel isolation in
Logistics. The Sales booking freezes its native parcel portions with the draft.
Creating each bound shipment and confirming its packaging use one transaction.
The shipment bindings are scoped by workspace, project, session and delivery.
Cancellation retains both the binding and native shipment history.

Bound multi-parcel labels currently wait for the ERP artifact-review workflow.
The station and native print job entry points enforce this gate. Final
AP PACK 03 contract reconciliation, the external label review, replacement
binding, document and handover batches, Commerce acceptance and platform
acceptance remain open. See the [AP PACK 04 verification record](../erp/requirements/ap-pack-04-acceptance.md).

## Rollback and handoff

Stop assigning new work before disabling the Packtisch feature. Revoke affected devices or pilot grants and follow the recorded verification flow for every open pack, shipment or print attempt. Keep the Sales owner guard deployed until protected orders have been resolved. If returning to an auth build without the MFA feature, first suspend affected pilot access and invalidate its active sessions and grants. Preserve native receipts and the AP02 journal during any application downgrade.

AP PACK 02 receives the authenticated API, draft, scoped images, claim and failure contracts for the full station UX. AP PACK 03 receives exact pick, Inventory, article and unit references for lot, serial-number and expiry rules. AP PACK 04 receives native delivery, parcel, label and print references for the complete multi-piece handover. The standalone Print Agent can use the same device-side WF.08 job and attempt contract.
