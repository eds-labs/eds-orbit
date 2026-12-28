# AP08-WF.10.3 — production activation proposal

**Decision pending.** Start with one explicitly named project and its
approved Sales and Warehouse owners. Use the
[EDS-Labs pilot closeout](ap08-wf10-3-eds-labs-pilot-extension.md) as evidence
for the tested paths.

## Scope for the first approval

| Stage | Approval scope and limits |
| --- | --- |
| 1. Observe | Verify the target project's rule matches, current backlog and permissions. Simulate the intended workflow with supported order, payment and delivery variants. Keep WF.05 in review mode and record proposed decisions, holds and exceptions before enabling effects. |
| 2. Stock redistribution | Enable it only in the approved project after reviewing eligible warehouses, backlog priorities and the existing reservation baseline. Reconcile one qualifying release and assignment with the stock ledger before expanding use. |
| 3. Workflow and document output | Publish only reviewed versions and named triggers. Start with internal output and invoice drafts. Enable a booking step only when explicitly included in the decision and require confirmed picking through the existing Sales flow. Keep actual shipment handover with the operator. |

The initial approval must name the project, workflow versions and triggers,
enabled actions, responsible operator, rollback owner and observation window.
Any move of WF.05 from review to automatic release requires separate
approval and target-project evidence. Finance retains separate decisions for
final invoice issuance and customer email. Paid carrier booking and device
execution keep their respective acceptance gates.

## Go and stop criteria

- Verify active runtime health, the successful acceptance run for the
  deployed release, backup and recovery evidence, queues and project access.
  Confirm the operator can use each approved action and that another project
  or unauthorized role cannot use it.
- Reconcile quantities, reservations, movements and document links in the
  first eligible cases. Confirm per-order causes in exceptions, targeted
  retry, queue progress and exactly one effect per action. Expand only after
  Sales and Warehouse record sign-off and Finance reviews the draft boundary.
- Stop on scope drift, unexpected external effects, a duplicate or unmatched
  booking, a stuck or unknown result, or a permission mismatch. Pause the
  affected workflow definitions and automatic review rules, disable
  redistribution for that project and disable any affected output rule.
  Preserve history and reconcile pending and completed attempts against native
  receipts before retrying or correcting a committed record.
- Restore the previous schema-compatible image pin if an application rollback
  is required. Any data restore needs separate approval. Use native ERP
  corrections for committed effects after reviewing their linked records.

Record the approval, selected versions, configuration before and after the
change, outcome, and any stop or reconciliation action in an operational
release record.
