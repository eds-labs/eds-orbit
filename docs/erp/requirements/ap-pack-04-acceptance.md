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

## Source comparison against Main

The original product checkpoint `ca429bdb67ea540f50d83266584ea36a1392ad4e`
is ahead of Main and includes Packtisch session, packing, Logistics, Sales and
Inventory backend changes, one additive migration, Desktop renderer and Tauri
changes, generated contracts, test cases and documentation. The runtime
grant fix `ac4f0a215d8fe3a8c024bf6ee8dddb66f1ee15d0` restores SELECT and
INSERT for the new binding table after the standard database deploy script
revokes and reapplies runtime table privileges.

The [AP PACK 03 record](ap-pack-03-acceptance.md) documents the backend
already on Main and the missing Desktop trace contract. AP PACK 04 still
requires reconciliation against that final contract.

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

## Integration rehearsal

- The [first isolated ERP run](https://github.com/eds-labs/eds-orbit/actions/runs/52739791560)
  confirmed the migration upgrade from Main, matching fresh and upgraded
  schema, retained ERP fixture and migration ledger, and repeat deployment.
  The runtime role then failed on the binding table (PostgreSQL `42501`).
- The [runtime-grant rerun](https://github.com/eds-labs/eds-orbit/actions/runs/52740045089)
  passed the two-parcel Sales and Logistics integration, including the cached
  preparation result and blocked unreviewed handover. The initial rerun also
  exposed the outdated endpoint count and missing binding rows in the RLS
  fixture, corrected in `d85614a9` and `e177ed68`.
- On macOS ARM64, the packaged WebView smoke and isolated virtual CUPS probe
  passed. CUPS captured 210 × 297 mm and 100 × 150 mm PDF fixtures at native
  size. Replaying a print attempt reused its OS job. The temporary queue was
  removed. The [cross-platform workflow](https://github.com/eds-labs/eds-orbit/actions/runs/52739851381)
  checks the same Desktop source; it runs on an isolated verification branch.
  Windows x64 passed the packaged WebView smoke and the virtual IPP proof.
  The captured media measured 209.97 × 297.01 mm and 99.99 × 150.03 mm.
  The test verified artwork, barcode bars and printer receipts. These
  fixture runs verify the device path. The full ERP flow is a separate gate.
- The [full Commerce channel suite on Main](https://github.com/eds-labs/eds-orbit/actions/runs/52740272759)
  reproduced the 30-second timeout after the other five cases passed.
  The isolated test on the same SHA passed at the default timeout. The
  candidate isolates the retention test in a fresh tenant using the existing
  setup helper. The entry budget, two sweeps and journal assertions stay the
  same. Production retention and the suite timeout are unchanged.

The [combined candidate run](https://github.com/eds-labs/eds-orbit/actions/runs/52740942212)
tested product and test commit `3a3f4cf7f3e52fbe3ba6fece325687481aca8b06`.
The isolated Packtisch and Logistics job passed all 66 tests across six
files, including the authorization contract and RLS matrix. The migration
rehearsal passed again from `4064729d` with preserved ledger and data,
identical fresh and upgraded schema, and idempotent repeat deployment.
The separate Commerce job passed all six channel tests, with the retention
scenario completing in 6.217 seconds. Both jobs verified removal of their
synthetic containers and volumes. No Docker resources on the workstation
were modified by the ERP runs.

The [Web ODS job](https://github.com/eds-labs/eds-orbit/actions/runs/52739851381/job/163230047204)
failed the compact dark German desktop shell screenshot with a final
one-pixel difference. The candidate contains no Web or design-system source
changes. The screenshot and its tolerance are unchanged. GitHub's macOS
runner was still queued; the local macOS native and output evidence is
recorded above.

## Remaining integration gates

The final AP PACK 03 Desktop trace contract is outstanding. Full packaging
recommendations and pre-booking tariff assessment, ERP label review, label
printing, replacement binding and handover remain open. No production
activation, deployment, or Main update is part of this rehearsal. Final
acceptance also requires Web ODS evidence, full Orbit Acceptance at the accepted revision, approved visual
states and the packaged station against an isolated ERP from sign-in
through print and handover. AP PACK 04 is not yet accepted.
