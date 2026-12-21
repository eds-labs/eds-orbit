# AP08 Sales document release and live acceptance

## Release checklist

- [ ] Record the exact Git revision, immutable API/Web/Worker image digests and deployment window. Verify the migration manifest and restored-backup rehearsal for the release baseline.
- [ ] Link the local AP08-UX.26 evidence, automated pipeline results and review of feature flags. Record the approved Sales, Inventory, Finance, CRM, Email and Studio module/entitlement matrix and expected job configuration for the deployment.
- [ ] Schedule deployment and rollback with the named operator. Verify health, queue depth, scoped job failures, PDF-output errors and Mail retry/unknown metrics before and after the rollout. Keep provider writes behind the existing production authority and test them only with separately approved scope.
- [ ] Capture actual version, route, time, role, project and result for each smoke check below. Link the sanitized evidence and the operator's release decision.

## Read-only production smoke checks

| Route under the authorized project | Check | Result |
| --- | --- | --- |
| `/p/<project>/sales/offers`, `/sales/orders`, `/sales/deliveries`, `/sales/invoices` | Load all four lists, search representative known references, select one row each, compare Quick and full record. | Pending |
| Records opened through authorized list links | Compare offer/order, order/confirmation, order/delivery and delivery/invoice links with their source. Verify opening older issued versions still shows the archived identity. | Pending |
| Protected document output actions and the returned PDF route | Open an approved existing PDF, compare filename, custom headers, bytes and version; reach the native viewer for print. Review protected actions under the published Studio profile and a licensed native fallback project. | Pending |
| Existing Mail history and read-only compose state | Check verified sender availability, reason when unavailable, prior approved receipts and status labels. Use designated synthetic documents and do not expose addresses or message contents in release evidence. | Pending |
| Approved viewer plus a second authorized project | Confirm scoped lists, native actions and the denial of unauthorized document routes using the approved smoke-test records. Observe worker/queue health through the existing monitoring channel. | Pending |

Use a designated test organization and project with representative synthetic
documents for any subsequent approval of writes. Authorize the exact actions,
addresses, mailbox, resulting stock/invoice records and rollback responsibility
before confirming any order, booking, issuance or Mail submission. A subsequent
send verification must distinguish handoff and confirmed receipt in the
designated inbox and account for unknown states before any retry.

## Rollback

Return the API, Web and Worker to the prior approved image set together, check
the schema requirements of those images and monitor the original job IDs.
Preserve posted entries, issued documents, archived PDFs and durable email
requests. Reconcile unresolved jobs with the authorized operator before replay,
restart or resend. A backup restore requires its own data-loss decision and
authorization. Record resulting health, route versions and scope checks.
