# AP08-WF.10.2 release acceptance

WF.10.1 was merged in `9162a2fa`. The technical acceptance changes start from
`bba77d2e`, which pins the WF.10.1 deployment images. This package adds tests
and acceptance checks. The production sign-off requires its own release record.

## Isolated acceptance

| Area | Evidence and release criterion |
| --- | --- |
| Manual dispatch | The shipping browser suite covers order, confirmed pick, delivery note, stock issue, packages, stored labels and handover from dispatch. The label fixture uses manual or test handling. |
| Inventory and recovery | The Sales suites cover receipts, changed and cancelled orders, priority, partial reservations, competing demand and release replay. The real worker rejects queued work across a configuration change or project pause. A new qualifying release redistributes after reactivation. |
| Concurrency and worker restart | Two independently confirmed batches target the same order. The worker is killed before native commit and before job acknowledgement in separate cases. Restart reclaims the interrupted attempt and leaves one delivery and one matching stock issue. |
| Batch size and reconnection | The API accepts 24 entries, rejects 26 and processes a workload of 50 as two independently confirmed groups of 25. Browser cases cover mixed outcomes, lost responses, targeted retries, invoice drafts and selection across Studio table pages. |
| WF.05 and Finance | The browser case uses a project rule in review mode. One confirmation releases the eligible draft and retains the held draft. Separate synthetic Finance tests check draft-to-issuance, invoice PDF, and one message delivered to the isolated test receipt sink on replay. SMTP is disabled in this fixture. |
| Workflow and documents | The workflow suites cover pinned versions, simulated rules, duplicate events, partial and remaining deliveries, and resumption. Document output verifies the queued print receipt, PDF access, and the next step after queue acceptance. |
| Access and migrations | Retain project and actor isolation checks for batches, rules, workflow runs, print jobs and PDF files. Run the historical WF.04–06 upgrades and the current least-privilege grant checks. |
| Restore | The isolated rehearsal dumps the test database, restores into a separate database, reapplies grants and verifies isolation and recovery markers. Keep the report with the candidate CI artifacts. |

Use the [WF.10 scenario matrix](ap08-wf10-erp-acceptance.md) for the full business
scenarios, including prepayment, invoice terms, pickup and the handover boundary.
The [dedicated acceptance workflow](../../../.github/workflows/orbit-ci.yml)
runs the browser and migration checks with a manual dispatch or a scheduled run.
Its test summaries record the commit, browser, scenario IDs and results.

## Serverdiscounter release gate

1. Require full acceptance CI for the exact candidate, the schema fingerprint,
   verified images and rollback images. Verify a current backup and the isolated
   restore result before preparing the Coolify manifest.
2. With deployment approved, check all services, the browser-to-API readiness
   route, the migration journal and the worker heartbeat. Record the queue
   baseline, exceptions and any unknown external results.
3. Verify DEMO customers, articles, stock, roles and workflow scopes before
   approving any test write. Use invoice drafts, PDF and the print queue.
   Reserve final invoice issuance and email delivery for the isolated instance.
4. Approve redistribution for the DEMO project first. Compare settings across
   projects and inspect the resulting audit and reservation entries. Simulate
   each candidate workflow version before approving individual pilot runs.
5. Require clean tenant boundaries, matched stock and document totals, no
   duplicate effects, no issued invoices or email jobs from the Serverdiscounter
   pilot, and a documented Finance and ERP sign-off. WF.05 remains in review
   until separately approved.

On failure, pause the affected DEMO workflows and disable DEMO redistribution.
Record in-flight work and reconcile uncertain results against durable receipts
before retries. Use the previous schema-compatible image set and Coolify pin
for application rollback. Correct booked effects through the existing ERP
process and treat any data restore as a separate production operation.
