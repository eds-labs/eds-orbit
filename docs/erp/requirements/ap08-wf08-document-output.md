# AP08-WF.08 — Workflow document output

ERP → Administration → Workflows provides document output, print routing and Finance rules. The guided and linear editors can configure the new actions. Runs still execute under their published WF.06 version. Simulation resolves the native documents and checks the current routing or rule without queuing a job, issuing an invoice or sending a message.

## Print behavior

| Document | Source |
| --- | --- |
| Delivery note | The booked Sales delivery |
| Order confirmation | The issued confirmation for the current order revision |
| Invoice | The issued invoice bound to the workflow delivery |
| Shipping label | The existing active Logistics parcel and exact label artifact |
| Pick list | The native Sales pick confirmation, or a distinctly marked current preview, with warehouse, bin, quantity and trace data |

Routing first matches the document, site and workplace. The site-wide route applies when a workplace route is absent. An unavailable or incompatible matched route blocks the job. A job retains the PDF hash, source identity, printer, paper, copies and template. An authorized operator can refresh routing before any executor has claimed the immutable PDF. The project write lock serializes request-key replay, document deduplication, claims and state changes.

A test executor first claims a job for its configured route, then sends an acceptance receipt for its attempt ID. Its response is separate from print completion. A browser operator takes a lease, opens the PDF and confirms the result after printing. Either acceptance or confirmed print releases the waiting workflow. Physical printing remains a separate recorded outcome. A claim expires into an unknown result. An operator with settings access must record evidence before reprinting an uncertain job. An authorized reprint reuses the saved PDF and retains its reason, predecessor and its own lifecycle. The same label is read from the Logistics source. Print actions reuse the retained parcel and document records.

## Finance and transactional email

Finance rules are initially inactive and must be explicitly activated. A rule is bound to one action and optionally a shipping method. Issuance pins an approved issuer release. Invoice email, confirmation email and delivery email each bind to a verified Sales mailbox, the document recipient in CRM, language, template and attachment selection. Accounting and purchasing recipients use the corresponding CRM contact purpose. An optional exact address narrows the allowed CRM recipient. PDF is standard. Invoice PDF plus XRechnung requires an existing validated native XML artifact.

Automatic invoice issuance and invoice email retain the existing exact delivery, full billability and confirmed handover guards. Native Sales still previews and issues the invoice. The native email outbox checks that the rule, approving actor and recipient are valid again before provider delivery. Its receipt remains separate from customer inbox delivery. A failed or uncertain send stays attached to the original intent for reconciliation. The automated step displays the original intent and waits for operator reconciliation. Invoices without a configured automation rule keep their WF.06 Finance confirmation flow.

## API and deployment

The project-scoped API is under `/api/projects/:projectId/erp/document-output`. Job operations expose the saved PDF, claim, acknowledgment, reconciliation, reprint and routing refresh. The contract binds each acknowledgment to an attempt, state, expiry and authenticated actor. Route updates use revision checks. Rules retain immutable configuration and versioned activation actions. Private document output records use the existing scoped entity store, version history and audit trail.

`ORBIT_ERP_DOCUMENT_OUTPUT` defaults to false and depends on ERP Workflows. Set `ORBIT_ERP_DOCUMENT_OUTPUT_TEST_EXECUTOR=true` only with `EXECUTION_MODE=test` to exercise simulated acceptance. For production enablement, configure one route, test browser printing and publish a limited workflow. Activate issuance and email rules individually once Finance has verified the scope and native settings. Pausing an output rule also blocks any delivery attempt that has yet to pass the worker’s rule check. Preserve queued jobs and audit records for reconciliation during rollback.

[ADR 0032](../../adr/0032-warehouse-execution-boundary.md) governs desktop and device execution. AP DESKTOP 01 has local mock ports. Tauri and a site Print Agent can adopt the job and attempt contract once the device enrollment, task grants and native printing phases implement their production identity checks. PDF is the executable format for this package. The model reserves ZPL for a later executor.

## Acceptance

- Exercise routing precedence, offline handling and browser PDF output with a booked synthetic delivery.
- A repeated request returns the same job. Two operators cannot both claim it. An unknown print blocks automatic progression and reprint until reconciled. A verified failed job can be reprinted with byte-identical output. A test queue receipt advances the workflow while preserving the distinct accepted status.
- Simulation leaves jobs, invoice issuances and email intents unchanged. The issued invoice remains bound to the exact booked and handed-over delivery. A second active rule is required for email. A paused rule blocks a queued send and the workflow retains the resulting receipt.
- Verify tenant and role boundaries with the route access matrix, versioned Sales and Logistics sources with workflow integration tests, and existing manual approvals and document email with their regression suites.

The isolated dispatch integration exercises one booked delivery, two staged
manual labels, test-executor queue receipts, confirmed handover, issuance and
the native email test receipt. Other cases cover a late print acknowledgment,
duplicate requests, an exact-byte label reprint and a Finance rule paused
between queueing and execution. The Chromium case reads the saved PDF and
records the operator's confirmation through the browser print controls.
