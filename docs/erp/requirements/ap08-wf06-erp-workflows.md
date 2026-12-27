# AP08-WF.06 ERP workflow engine

## Operation

ERP Administration → Workflows provides drafts, simulation, publication,
pause, run history and priority conflicts. Sales owners manage definitions.
Sales editors and owners can start published workflows from orders and the
dispatch workspace. Selection-based starts return an independent result for
each order. Each run retains its immutable version even after another version
is published. Automatic runs execute with the publishing user's current
rights. Manual and batch runs execute with the initiating user's current
rights. Native module permissions still apply to every business operation.

The engine consumes committed order creation, accepted Commerce import,
release, warehouse shipping readiness, package confirmation, delivery
booking and confirmed shipment events. The readiness check observes native
Sales state and confirmed picks. For existing orders, its first observation
establishes a baseline. A subsequent ready transition or a newly available
remaining delivery quantity can trigger a run. Replayed events for the same
milestone and delivery wave reuse the same start identity. A unique top
priority wins. A tie is recorded with its candidate versions for review.

## Native operations and approvals

- Order review invokes the WF.05 flow and waits for its decision. Payment,
  inventory and release checks stay with the native workflow. A rule in
  review mode can still require a human decision.
- Automatic delivery booking requires the action, its explicit automation
  setting and a valid confirmed pick. The Sales delivery assistant determines
  the quantities and owns the stock posting. Partial quantities use their
  own run and business reference. A stale delivery wave requires reassessment.
- Logistics processes the exact booked delivery. A configured parcel preset
  uses the native delivery destination, contents and shipping method. A
  manual parcel, missing transport data or manual label upload can be
  completed in WF.04. Existing labels are reused. The registered test
  carrier supports automatic booking and reconciliation under its original
  provider reference.
- Delivery notes and labels expose the current native PDF artifacts. Record
  operator confirmation after opening and printing them. The Print Agent
  can later consume the existing print action and artifact references.
- An eligible booked delivery can produce a Finance draft. Issuance waits
  for verified handover of the entire billable delivery. Finance confirms
  the exact issuance preview and separately confirms the exact email. The
  worker revalidates the confirmer's authority and the native hashes.
- The Connect action carries the delivery and parcel references and remains
  waiting while an eligible outbound adapter is unavailable.

## Execution and recovery

The native domain event, job and outbox infrastructure dispatches one
step at a time. Project-scoped rows retain the cursor, latest state and
result, revision, effect keys and attempts. Each transactional step commits
its native effect and next job together. The external carrier step retains
its native parcel/provider identity so an uncertain outcome can be
reconciled before another submission. Mail resumes from the native send
intent. Use run history to inspect a hold, fulfill the native prerequisite
and resume at the current step. Cancelling ceases future steps. If an
external outcome is uncertain, reconcile it first.

The first release uses an ordered list of typed actions and conditions.
The existing definition APIs and version format provide the editing model
for WF.07. The Packtisch can emit the existing package confirmation event
through Logistics. The Print Agent and Connect can consume the corresponding
workflow action, stable operation key and native artifact or parcel IDs.

## Pilot and validation

`ORBIT_ERP_WORKFLOWS` defaults to `false`. Apply migration
`202612260003_erp_workflow` with the deployment's normal schema approval.
Set the same switch on the API and worker, enable Sales and any modules
needed by the selected steps, then simulate and publish a pilot definition.
Pause an individual definition to stop new runs and block its next step.
Turning off the installation switch stops new ERP workflow work and retains
definitions, runs and native records. A rollback does not reverse posted
stock movements, issued invoices or sent emails.

Acceptance covers authorization and tenant scope, write-free simulation,
priority ties, immutable published versions, repeat starts, confirmed
partial and remaining picks, native stock posting, handover coverage,
exact Finance confirmation, and browser access to workflow execution results.
The isolated migration rehearsal also checks that earlier Sales, Finance,
Inventory and Logistics records survive untouched.
