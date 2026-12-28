# AP08-WF.10.1 internal dispatch operations

## Stock redistribution

A Sales settings owner can enable redistribution in the ERP process settings
for a single project. The switch defaults off and is independent of receipt
allocation. Sales commits order cancellation, an amendment or a manual
reservation change with its usual rules. The same transaction records the
net released stock movements and queues the redistribution worker. The worker
checks the project's setting generation and the originating actor's current
access. Turning off the setting fences queued work from earlier generations.

The worker uses the receipt allocator's promised date and release order
priority, physical stock constraints and native reservation ledger. A line
that gave up stock is excluded from that operation. Valid allocations remain
in place and another reservation can take available stock before the worker.
Each page updates the source and reservation receipts and records the
remaining quantity. The existing shipping readiness calculation reflects the
new reservations. Stock and confirmed picks publish prerequisite events.

## Order and dispatch batches

| Action | Entry point | Confirmation and result |
| --- | --- | --- |
| Release | Orders | Native release for eligible drafts. Holds, stale versions and reviews requiring a reason are handled in the individual review. |
| Delivery note and stock issue | Orders and Dispatch | Preview and one confirmation for eligible entries. Dispatch requires a confirmed pick and verifies the native dispatch token again during booking. |
| Invoice draft | Orders and Dispatch | Native draft for the remaining billable quantity on a delivery or sourced service proof. Finance issues the invoice through its established controls. |
| Workflow start | Orders and Dispatch | Preflight uses the published definition and native start conditions. Confirmation pins the selected version. Only unsuccessful starts can be selected for retry. |
| Document output | Orders and Dispatch | Resolve the native document, PDF and configured route and submit it to the existing print queue. A previously recorded job remains the source of truth for its output result and reprint. |

Batch confirmation creates durable per-entry jobs where booking or output
needs a background action. The existing delivery receipt and the Sales batch
receipt commit in the same project transaction as their native effect. After a
reload, users can reopen the batch history and see independent results. Retry
requires a fresh preview for the failed entry. Stock issue remains tied to
native delivery booking. Finance approvals, explicit shipment handover and the
current WF.05 review mode retain their established controls.

Workflow prerequisite events only resume eligible waiting steps. They advance
the existing execution cursor using the run's pinned version. Replayed events
are fenced by the run update time, and the periodic runner is available if an
event is delayed. Explicit Finance approval, manual handoff and reconciliation
remain distinct from dependency waits.

## Acceptance

| Case | Expected evidence |
| --- | --- |
| Released stock, priority and contention | Disabled projects leave freed stock available. With the switch enabled, cancellation, reduced quantity or reservation release gives remaining stock to eligible backlog in priority order, without refilling the source from the same operation. An intervening reservation remains intact. A replay has no extra ledger entry. |
| Picking and partial waves | A dispatch batch rejects unconfirmed picks. A confirmed partial pick books its own delivery and stock issue. The remaining quantity can be booked in a separate wave. |
| Batch with a stale entry | One confirmation queues all eligible entries. A recently changed entry fails independently, can be previewed again, and the successfully booked deliveries stay recorded. Ownership and the project boundary apply to history, confirmation and retries. |
| Document output | A native invoice draft stays an unissued draft. Replaying a print submission returns the existing queue receipt. Existing failed or ambiguous print receipts lead to the print queue for resolution. |
| Workflow restart and resume | A confirmed pick wakes the existing waiting execution. Replaying the event does not enqueue another attempt. The pinned version and completed steps remain intact. |
| Browser journey | Within the same filtered order view, select three orders and confirm the eligible deliveries once. Reload after a lost response and inspect the persisted results. Retry only the failed entry. Check keyboard interaction, layout and selection with an active Studio profile. |

Local checks use isolated worktree data with external writes disabled.
Deployment, production activation, real carrier or printer output, and AP06
Commerce acceptance require their own rollout and evidence.

## Local verification

The candidate was based on `8733df13`. The focused API and module checks
passed 83 cases. The HTTP access and PostgreSQL tenant isolation matrices
passed 47 cases. Chromium and WebKit each passed five browser scenarios with
an isolated database and worker, including a lost confirmation response, a
retry of an uncommitted confirmation, and creation of a native invoice draft
from a mixed selection. The Web production build and TypeScript checks passed.
