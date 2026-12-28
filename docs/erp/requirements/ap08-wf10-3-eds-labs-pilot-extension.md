# AP08-WF.10.3 — EDS-Labs pilot closeout

The EDS-Labs DEMO pilot on Serverdiscounter was completed and closed on
2026-12-28 on release `73770704a923fe74af3e2df70a62dc59601e756a`.
The release passed full acceptance CI, including dispatch browser checks,
Orbit Design System checks and the isolated restore rehearsal. The
deployment finished with eight healthy services and 213 applied migrations.
The release record includes the off-site backup verification and retained
schema-compatible rollback images. [Full acceptance CI](https://github.com/eds-labs/eds-orbit/actions/runs/52297667372)

## Accepted live cases

All live writes used Orbit's web interface or the native workflow worker in
EDS-Labs. The project used synthetic orders, a DEMO stock location and a
manual test shipping method. Read-only reconciliation matched the saved
orders, the stock ledger, delivery notes and persisted batch results.
Operational evidence retains the record identifiers and before/after
snapshots.

| Case | Outcome |
| --- | --- |
| Native order review and release | A draft with a missing tax class remained blocked. A stock shortage held the corrected draft until a DEMO receipt. With full coverage, automatic review released the draft and reserved one unit. Saving a later draft also started and completed the event-driven review. |
| Standard delivery and invoice draft | The dispatch workspace booked one delivery note and one matching stock issue. A subsequent action saved an invoice draft linked to the delivery. |
| PDF output and workflow continuation | A manual workflow queued one delivery PDF. The PDF was saved from the browser and checked for the delivery reference, synthetic article and quantity. Confirmation advanced the waiting workflow to completion. |
| Redistribution after releasing a reservation | Releasing one reservation transferred one unit to an existing backlog in about six seconds. Physical stock stayed at three units. The recipient retained the existing two reservations and received one additional reservation. |
| Partial and remaining deliveries | One four-unit order was fulfilled in two native deliveries of three and one units. The first booking left one unit open. A DEMO receipt and confirmed backlog allocation supplied that unit for the second booking. Both delivery notes matched their stock issues. |
| Mixed batch and targeted retry | An unconfirmed pick blocked a second order while a single batch confirmation booked the eligible order's remaining unit. The saved batch retained both outcomes. After the missing pick was confirmed, the row-level retry booked only the blocked order. The eligible order's existing delivery reference was preserved. |
| Redistribution after quantity reduction | The source order's quantity dropped from two to one. The worker assigned the freed unit to the recipient after 10.5 seconds. The source retained one valid reservation and the recipient had two reserved units and one backordered unit. |
| Redistribution after cancellation | Cancellation of the source order's last open unit closed the source order. The worker assigned that unit to the recipient after 2.6 seconds. Orbit displayed three reserved units and **Versandbereit**. Both redistribution jobs recorded their distinct trigger and completed. |

## Closure check

The two WF.10.3 workflow definitions for order review and delivery PDF were
paused. The pilot's narrowly scoped automatic review rule was paused and
stock redistribution was switched off in EDS-Labs. A fresh scoped read
confirmed zero active WF.10.3 workflows, zero active order review rules and
redistribution off. The two existing manual workflows remained active.
Redistribution and automatic order review remained inactive outside the
DEMO pilot. WF.05 remains in review mode for the proposed rollout.

At closure there were zero unfinished workflow runs, zero pending Outbox
records and zero email-message records in the project. Shipment, print-job
and issued-invoice counts matched the closeout baseline. The last DEMO
recipient order remains open with three reserved units and zero deliveries
as retained test evidence. The pilot created no paid carrier booking, actual
shipment handover or issued invoice.

## Findings and scope of acceptance

- While a batch was running, its summary briefly displayed “Ausgang
  unbekannt” while the row displayed “Wird gebucht”. The persisted result
  settled automatically. A distinct in-progress summary would make a
  genuinely unknown outcome easier to identify.
- Correcting a missing pick required opening Picklisten and returning to the
  saved batch. The row-level retry and completed result survived that
  navigation. The open draft editor also needed a refresh after an
  event-driven release.
- The [WF.10.2 isolated acceptance](ap08-wf10-2-release-acceptance.md)
  covers concurrency, duplicate replay, worker restart, groups of 25, larger
  workloads, permissions and restore. Isolated Finance evidence covers final
  issuance and a test delivery sink. Actual SMTP inbox delivery was outside
  the demonstrated scope.
- AP06, WF.09, Connect, desktop packing, physical printing and live carrier
  booking retain their own acceptance gates. The live DEMO cases do not
  substitute for the target project's payment, pickup or role checks.

The DEMO pilot is closed. Activation in a live business project requires a
separate decision using the [production activation proposal](ap08-wf10-3-production-activation.md).
