# AP08-UX.25 Document email composer

| Item | Value |
| --- | --- |
| Start | Local .24 checkpoint `ff8e571c`, above refreshed `origin/main@d9d2e7ef` |
| Branch | `codex/orbit-ap08-ux25` |
| Risk / environment | High / local. The workflow can disclose authorized documents to a reviewed email address. Local execution uses only synthetic recipients, a fake transport and an isolated PostgreSQL/Redis namespace. |
| Profile / workflow | Web frontend, backend API and multi-tenant SaaS with the existing stack and feature workflow. |
| Scope | [Work package](../AP08-UX.20-26.md), [baseline contract](../AP08-UX.20-contract.md), [Studio coverage](../studio-ap08-ux.25-coverage.json) |
| Implementation | See the revision in [STATUS.json](../STATUS.json). |
| Next | AP08-UX.26 |

## Behavior and authority

| Area | Delivered |
| --- | --- |
| Compose | Offers, issued confirmations, deliveries and invoices share the protected **Send by email** action and a separate **Email dispatch history**. Only verified project mailboxes eligible for Sales are selectable. The sender and exact recipients are visible before confirmation. |
| Contact | The existing CRM partner record supplies a suggestion only for the authorized commercial source. Offers and confirmations look for purchasing, invoices look for accounting, and a designated preferred general address can be used when the purpose has no candidates. Multiple ambiguous addresses and historical invoices without verified sources require manual input. |
| Template | System DE/EN copy works without configuration. Sales owners can save a project-specific plain-text subject/body per document type and language in versioned module settings. Allowed variables are `{{reference}}` and `{{recipient}}`. An individual message never writes back to its template. |
| Review | The server validates and binds the sender and its configuration, single recipient, full plaintext message, selected template version and exact output SHA-256. Changing a reviewed field or the underlying template, sender or document invalidates the approval. The displayed attachment uses the same pinned PDF as AP08-UX.24. |
| Queue and recovery | The existing project writer lock, scoped intent, Email message and durable job remain authoritative. Same-key retries return the existing receipt. A separate affirmative review is required for deliberate resend. Ambiguous handoff remains blocked and can be reconciled using the same key after reload. Only the request UUID persists in browser storage. |
| Worker and history | The worker checks the original Sales actor, current mailbox ownership and reviewed From, and re-resolves the PDF against the confirmed digest. Existing Mail persistence retains the exact subject/body and attachment reference. History projects receipt, time, actor ID, sender, recipient, subject, PDF identity and provable status. The transport receives plaintext. Audit events exclude the message body. |

### API compatibility

The existing output reader provides the optional composer projection.
`POST .../sends/preview` issues a server-bound approval and is a read-only
transaction. The existing `POST .../sends` accepts this approval together with
the complete modern composer input, while the supported legacy confirmation
body retains its previous behavior. The owner-only template GET/PUT routes
use the existing module settings version. MCP tools gain no outward send
capability.

## Local reproduction

Seed and serve `scripts/ap08-order-list-fixture.ts` in the isolated worktree
with `E2E_AP08_MODE=studio`, `E2E_AP08_OUTPUT=1`,
`E2E_AP08_COMPOSER=1`, `E2E_AP08_ORDER_WORKSPACE=1`,
and `E2E_AP08_INVOICE_ISSUANCE=1`. Run its `worker` operation with the same
settings. Start Web on 4320 with
`ORBIT_API_ORIGIN=http://127.0.0.1:4321`. Use
`E2E_SEED=.runtime/ap08/browser-user.json`,
`PLAYWRIGHT_BASE_URL=http://localhost:4320` and `PLAYWRIGHT_CHANNEL=chrome`.
The fake sink stores the actually prepared sender, recipient, message and
attachment digest in ignored `.runtime/ap08/email-capture.jsonl`. Its guard
accepts only synthetic `example.invalid` addresses and refuses all network
transport. For the native fallback run, reseed with
`E2E_AP08_MODE=unlicensed`, `E2E_AP08_OUTPUT=0`, and
`E2E_AP08_COMPOSER=0`. Keep the invoice and Order workspace switches enabled.

## Verification

The local screenshot gallery is `.runtime/ap08-ux25/index.html`. Captures
show the previous output dialog, the 390 px review, the reloaded dispatch
receipt, the separate email history, owner template settings and native PDF
fallback with Email disabled.

| Local command / evidence | Result |
| --- | --- |
| Frozen install, Prisma generation, worktree migration and grants (`setup.log`) | Passed with isolated database `orbit_test_eds_orbit_bddf24`. |
| Local Vitest with `sales-document-output sales-document-dispatch sales-mcp rls-matrix packages/studio/src/sales --maxWorkers=3` (`regression.log`) | 226 passed in 21 suites. The existing scoped Sales MCP and Studio registry checks were included. |
| Local Vitest with `sales-document-dispatch sales-document-output --maxWorkers=2` (`contract-verified.log`) | 10 passed. Includes exact review payload, active/unknown/rejected status, approval expiry after sender or template changes, legacy requests, cross-project and disabled-role rules, concurrent same-key retry, deliberate resend, recipient ambiguity and CRM-off behavior. |
| Local Vitest with `apps/api/tests/email.integration.test.ts email-mailboxes email-ownership queue-dispatch --maxWorkers=2` (`worker-contract.log`) | 34 passed. Includes changed sender after queue, changed PDF/actor rights, actual fake transport outcomes and durable job scope. |
| Access Matrix regeneration and regular test (`access-matrix-final.log`) | 7 passed. Only three route entries added, with existing route verdicts preserved. |
| Chrome .24 `ap08-document-output --grep 'read-only browser baseline'` (`before-final.log`) | Passed and captured the previous workflow. |
| Chrome `ap08-email-output ap08-document-output --grep 'same composer\|lost send response'` (`composer-browser-final.log`) | Both passed. Four document kinds delivered to the fake sink with the chosen sender, purposeful/default and alternative recipients, final subject/text and exact PDF SHA/name. Includes custom template and fallback, deliberate resend, dirty close, evidence history and lost reply followed by reload. |
| Chrome `ap08-document-output ap08-email-output ap08-pdf-output` (`studio-compat.log`, `studio-output-final.log`) | Current CRM-safe code passed the core composer, lost response, seven-view publication/profile/restore and the four-kind PDF compatibility case. The read-only baseline passed on targeted rerun after aligning the missing-mailbox copy assertion. |
| Chrome `ap08-email-templates` (`templates-verified.log`) | Passed owner UI save/restore of a versioned invoice template and blocking an unknown variable. |
| Chrome `ap08-email-output ap08-pdf-native ap08-pdf-output` with Email and Studio unavailable (`no-mail-browser.log`) | 3 passed. The enabled-only send case was skipped by design. Tested disabled reason, narrow-screen native fallback, denied or tampered PDF access and exact multipage PDF output. |
| `pnpm lint`, `pnpm typecheck`, `pnpm build`, OpenAPI/Client generation, framework, secrets and catalog validators | All passed. The catalog validated 621 requirements and 47 core AP08 tasks. |

The initial browser attempt used an API process started before the final route
changes. After restarting the isolated API on the current code, the same
synthetic documents passed. No external provider call or mailbox login was
needed. The status UI shows the stored actor UUID for the dispatch audit
record; older records expose only the retained fields.

## Boundaries and rollback

Revert the implementation to restore the previous composer and route contract.
Configuring a template uses the existing JSON settings storage, and queued
messages keep their existing storage format with additive optional protection
fields. A rollback of a running deployment would preserve pending job records
and should retain the reviewed sender check until those jobs are reconciled.
This run created no production state and sent no provider email.
