# AP PACK 04 — Development and acceptance record

The working branch starts from `4064729dec68a64bb04ae7b36d14272a4c517e9e`.
That commit provides the server part of AP PACK 03. Mario authorized an early
implementation start. Final AP PACK 03 integration and acceptance remain the
reference for reconciling station trace capture, GS1 input, pick identity,
split-lot and serial semantics, expiry evidence and shipment reads.

The pilot decisions use the ERP's existing PDF import with an explicit visual
check for the exact shipment. An operator confirms the inspected label is
physically attached before the Logistics handover. The WF.08 print history is
independent, including when a label was printed externally.

## Risk and migration review

The pilot is high risk because Sales and Logistics writes update stock, shipping
and customer document records. The local candidate enables no installation or
project feature by default. Verify with synthetic projects, users, PDFs and
device bindings only.

`202612300002_packtisch_piece_shipment` adds a scoped append-only table and
supporting indexes. Both parent foreign keys include workspace, project and
delivery. The shipment has one scoped binding. The parcel generation is
positive and unique per session. FORCE RLS applies to the table and
`orbit_app` has SELECT and INSERT grants. There is no data rewrite or automatic
backfill. Previously booked work uses the legacy read path and its existing
deterministic parcel key. A version 4 parcel cannot adopt a shipment created
outside its binding transaction. Validate fresh installation, upgrade,
retained legacy receipts, cross-project and workspace denial and a backup
restore before acceptance.

Pause new AP PACK 04 work before rollback. Retain the additive schema and the
owner records for reconciliation. Use existing owner processes to correct
booked delivery, inventory, shipment or print records. An older client can
inspect a draft but cannot check or book the version 4 flow. A candidate rollback
must preserve the read path for booked sessions and device print attempts.
Track unresolved parcel bindings, stale packaging evidence and unknown print
attempts in the owning system during recovery.

## Acceptance matrix

| Case | Expected evidence |
| --- | --- |
| 1–3. One parcel, two parcels, exact split | One Sales delivery per confirmed scope and one native shipment per parcel. Replay returns the same references. Sale units convert to exact physical portions. |
| 4–5. Trace and separate shipment | Split-lot, serial identity and expiry survive moves. Set quantities are exact. Logistics isolation rejects incompatible contents. |
| 6–7. Packaging and weight | Correct warehouse, material position and trace. One consumption per bound shipment. Tara, payload, dimensions and fresh scale evidence are checked. |
| 8–9. Concurrency and interruption | A competing station and stale pick/route are fenced out. A booked delivery resumes parcel preparation without another goods issue. |
| 10–12. Label and output | Missing, wrong, stale and foreign labels are rejected. Batch printing preserves individual results. WF.08 reconciles unknown output before an authorized reprint. |
| 13–15. Handover, replacement and Commerce | Partial and later handover, replacement origin and published channel tracking reflect exact owner records. Duplicate requests do not emit additional events. |
| 16–18. Native ERP and isolation | Windows x64, macOS ARM64, virtual A4 and label queues, real scoped ERP permissions, duplicate requests and exact records. |

The local development checkpoint passed workspace TypeScript, 12 focused
Packtisch and Sales API unit tests, four Desktop unit tests, ten Chromium and
WebKit browser tests, thirteen macOS Rust unit tests, Desktop build and Prisma
schema validation. Browser coverage includes a lost move response and receipt
recovery. The ODS inventory reported six findings already present in the
baseline source. The build emitted its existing directive warnings for
bundled UI dependencies.

The isolated ERP scenario and RLS assertions are prepared. The host already
has an Orbit test stack holding the shared Docker lock, so the new migration
was not applied and the ERP integration suite was not executed in this
checkpoint. Full package recommendations and pre-booking tariff assessment,
ERP label review, label printing, replacement binding and handover remain
open. The final gate also requires the AP PACK 03 contract, approved visual
states, full Orbit Acceptance, Web ODS release, migration rehearsal, both
native IPC builds, both virtual-print captures and a connected native station
against an isolated ERP test instance. AP PACK 04 is not yet accepted.
