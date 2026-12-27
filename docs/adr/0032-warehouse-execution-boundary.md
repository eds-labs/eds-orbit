# ADR 0032 — Warehouse execution and device boundary

Date 2026-12-20. Updated 2026-12-27 for AP DESKTOP 01. Status accepted
for local desktop foundations. Production execution remains proposed. Builds on [ADR 0030](0030-modular-architecture-licensing.md) and the [AP04 standard warehouse architecture](../erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/ZIELARCHITEKTUR.md).

## Context

The standard warehouse supports stable positions, traced stock, reservations,
order-level pick confirmations, sales deliveries and native shipments. Waves,
packing evidence and device handling need separate orchestration. A wave or a
scan cannot grant stock ownership, commit a delivery or authorize a carrier.

## Decision

Keep pack sessions, station leases and packing attestations in a single ERP
orchestration capability inside Orbit Core. Orbit Packtisch is a separately
licensed Tauri application. A future, separately entitled Orbit WMS uses the
same packing orchestration for its warehouse tasks and owns its wave and queue
planning. Station and mobile clients submit intents to that capability under
the original owner permissions.

Run the first print executor locally in Tauri at the station. A future outbound
site Print Agent implements the same server print job contract and can claim
jobs for its own authorized device binding. The renderer does not execute
native print actions directly. AP DESKTOP 01 implements a local fixture for
this boundary. Durable orchestration and print job enforcement are follow-up
work.

| Owner | Owns | Handoff |
| --- | --- | --- |
| Inventory | Stable warehouse, bin, article, position, lot and serial references. Availability, holds, tracking and stock ledger. | Read scoped position and allocation facts. Call the existing owner command for a change that actually changes stock. |
| Sales | Order and line readiness, reserved demand, pick confirmation and delivery. | Revalidate exact lines and allocations. Commit a delivery through Sales and use its receipt as the shipping source. |
| Logistics | Native parcel portions, packaging and method eligibility, shipment intent, carrier booking and label artifacts. | Revalidate shipment and method. Book or reconcile through Logistics. Release only the label version associated with the native result. |
| ERP packing orchestration | Pack sessions, station leases, draft revisions, observations and attestations. | Persist scoped owner references and delegate stock, delivery and shipment changes through their owner contracts. |
| Future WMS | Waves, task assignment and queue ordering. | Use the ERP packing orchestration and its lease rules when a task reaches packing. |
| Future station, mobile and print clients | Operator input or device execution. | Send scoped intents and acknowledgments. Orbit decides acceptance, state transitions and authorization. |

Packtisch and WMS have separate entitlements. Installation, workspace
entitlement, project activation, member role and task access are separate gates. The caller needs every relevant owner
permission for the operation. Device enrollment provides a device identity,
and a short-lived assignment provides task access. Neither grants a project
administrator role or inherits the rights of the person who enrolled it.
Store project and workspace scope for future task records and composite links
to native objects. Resolve the scope from the authenticated identity and the
assigned task on every request. Apply the same checks to background work.

The published roadmap leaves the standard warehouse with its current workflows,
including the scoped PDF download and manual printing. The station pilot uses
manual shipping with an externally supplied PDF label. AP DESKTOP 01 introduces
the app, typed mock ports and a restricted native shell. Server routes, station
enrollment and durable enforcement belong to AP PACK 01 and later packages.

## Proposed interfaces

The names below denote logical operations. URI paths, schema and credential
formats are reserved for later implementation reviews.

| Operation | Exact input | Accepted result and conflict behavior |
| --- | --- | --- |
| Plan or assign a wave | Stable warehouse, eligible order and line IDs, selected quantities, native reservation or position reference, expected revision, request key. | Queue tasks scoped to one warehouse, retaining each order allocation even when work is grouped. Claim a task under a short lease. A changed allocation or a second claim conflicts. |
| Read or confirm a pick | Task, native order, line and position IDs, traced allocations where applicable, quantity and native pick preview. | Return the Sales pick-confirmation receipt and update task progress. A stale native preview requires a new plan. Pick confirmation leaves the physical ledger untouched. |
| Submit a scan or complete a pack | Assigned station session, task, expected revision, submitted identifier and observation ID. Completion binds exact expected lines and accepted observations. | Resolve the identifier in Inventory scope and validate it against the current task. Return a per-scan result and a revision-bound attestation. Missing or conflicting items leave the session open. |
| Prepare shipment and request a label | Completed attestation, native delivery and quantified portions, authorized method/account and packing facts, request key. | Reuse the Sales delivery receipt and Logistics shipment ID. Return the existing shipment state or private artifact reference. An ambiguous booking is reconciled through Logistics. |
| Dispatch or acknowledge a print job | Device-scoped lease, stable job and label version, authorized printer binding and signed artifact metadata. Acknowledgment includes the attempt and observed outcome. | Return the job state and retain one auditable outcome per attempt. Reject expired, revoked or misassigned jobs. An uncertain local outcome waits for reconciliation. |

For a wave, grouping a common pick sequence leaves reservations and source
order lines separate. The native command permits one outstanding pick
confirmation per order and stock-progress milestone. Wave tasks must respect
that constraint, including when several users work on the same warehouse. A task may cover part of an order; unpicked or unreleased
quantities remain attributable to their original lines. Cancelling a wave
releases task leases and pending work. Releasing any actual reservation requires
an explicit, authorized owner operation. After a booked delivery, operators
use the owning correction or return workflow with the original references.

## Packing and mobile behavior

The standalone pack station obtains a short-lived, task-scoped operator
session limited to its assigned project, warehouse and station. It receives
only the expected articles, packaging and identifying facts needed for the
task. It may read a scoped result, submit an observation or complete the
assigned session. Carrier secrets, generic admin access, price data and
arbitrary project selection remain outside that interface. A supervisor's
exception requires the appropriate role and an explicit, audited reason.

An item scan uses the native SKU, GTIN or approved alias and unit mapping.
Preserve significant leading zeros. Read the expected native article,
position, quantity, unit and where required exact lot or serial allocation.
A valid GTIN identifies an article or packaging unit. The serial check also
requires the Inventory trace bound to the exact expected item. Repeated
observations with the same ID return their recorded result. A new observation
trying to use a serial already packed is rejected. Repeated scans of an
unserialized code can be accepted up to the exact expected quantity with
distinct observation IDs. An unknown, ambiguous, wrong-item, wrong-lot or
surplus scan remains visible as a rejection and cannot satisfy completion.

Keep pack evidence tied to the station, operator, task, accepted observation
IDs, exact packed quantities and allocation revision. A packing attestation
records verification rather than a stock movement. Before shipping, Sales
must have committed the exact portions against its current allocation.
Logistics independently checks parcel capacity, eligibility and method.
Once an artifact or dispatch intent exists, changing the pack requires
reconciliation with its owner before a new intent can be approved.

A future standalone mobile client uses the same scoped task operations for
scanner or smartphone input. Expose a labeled manual entry path, visible and
announced success or failure, and a review before completion. In a degraded
network, allow a bounded and expiring local queue of pending observations.
Queued observations are provisional. Queue entries retain the task, revision
and request identity. On reconnect, reauthenticate, replay only to the same
task and show any conflicts for operator resolution. Final confirmations,
stock commits, shipment or print commands require current server access.
Evict task data at sign-out, expiration or reassignment.

For the pilot, permit one active session claim per project and sales order. Bind
the claim to a warehouse and workstation and maintain a lease generation and
draft revision. A stale writer after transfer or expiry must refresh before it
can submit. Preserve a paused draft and accepted evidence. On finalization,
validate the existing Sales release, allocation, pick and order revision and
serialize through the owner guard, including with deliveries booked from Web.
Reconcile an ambiguous response by the original intent and owner receipt.

## Label and printer boundary

A future pack-to-label transition persists a native precondition and stable
Logistics intent. A worker can act after the transaction commits under an
approved carrier policy and configuration. Store the intent and immutable
label reference apart from the print job. A provider timeout means the result
is unknown. Reconcile against the original provider intent before retrying.
A manual label or collection flow follows its existing method rules. A
warehouse job cannot silently move an order to a live carrier.

The Tauri executor and a future registered site Print Agent use outbound
authenticated connections and the same claim, receipt, reconciliation and
reprint operations. Each executor claims only jobs for its enrolled project,
station and approved printer. The server persists one print job and its attempt
generations independently of shipments. Both executors use the same lease
semantics and retain the same artifact reference. No public printer ports are
needed. The service signs an expiring job envelope
using an established signing implementation. Bind the stable print job ID,
device and printer binding, artifact version and digest, authorized format and
expiry. The agent verifies the job and artifact before printing. Enrollment,
device revocation and key rotation must be reviewed before rollout. Constrain
local destinations to explicitly configured printers and confine the agent to
its approved local network and device privileges.

PDF and ZPL are separate declared capabilities. Choose a format supported by
both the artifact and printer. The release step retains Logistics' PDF
retrieval eligibility check for a prepared shipment. The agent accepts only approved label artifacts
for that job. It uses a durable job and attempt journal plus acknowledgments
to distinguish pending, accepted by the spooler, failed and unknown outcomes.
A spooler acknowledgment is evidence of submission. Confirmation of a
physical label requires evidence from a supported device or the operator.
An unchanged retry returns the prior known result. After an uncertain attempt,
resolve it before printing again. An intentional reprint is a separately
authorized attempt against the same artifact with a recorded reason. Reprinting
does not request new carrier booking, shipment or stock movement. Minimize
artifact access and remove temporary local copies on the approved retention
schedule.

## Alternatives and consequences

- A second independent stock database would introduce competing availability
  and movement orders across reservations, releases and returns. A separate
  WMS client can keep a task cache and observation queue while Inventory
  owns the durable stock ledger.
- An unrestricted administrator session at a station would simplify client
  setup while broadening device authority beyond a single assigned task.
  Short-lived task grants add provisioning and revocation work and keep
  operations bound to the people and devices involved.
- Direct browser-to-printer access would tie the workflow to the browser and
  printer. A local agent supports approved USB and LAN installations with
  consistent acknowledgments at the cost of enrollment, updates and local
  support.

The future implementation has heightened authorization, device enrollment,
data minimization, carrier and reconciliation risk. Rollback should stop new
WMS assignments and printer claims, revoke affected grants and drain or
reconcile in-flight carrier and print attempts. The original owner records
remain available to the standard warehouse.

## Implementation gates

Review the task and allocation contract before wave implementation. Separately
approve device and station authentication, offline retention and replay policy,
carrier automation capabilities, supported printers and artifact formats.
Validate multi-tenant denials, concurrent task claims, stale plans, serial
identity and duplicate observations before enabling the station. Test rejected
and lost carrier replies, printer crash after spooling, device revocation and
controlled reprint on the approved hardware before rollout. AP06 retains the
channel policy and mapping boundary defined in [AP04.12](../erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.12_IMPLEMENTATION.md).
