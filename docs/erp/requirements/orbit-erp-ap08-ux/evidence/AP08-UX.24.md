# AP08-UX.24 PDF output and browser printing

| Item | Value |
| --- | --- |
| Start | Local .23 checkpoint `8379c5a1`, above refreshed `origin/main@d9d2e7ef` |
| Branch | `codex/orbit-ap08-ux24` |
| Risk / environment | High / local. PDF bytes contain protected project data; the existing Sales read rules, RLS transaction and private response headers stay authoritative. |
| Profile / workflow | Web frontend with backend API and full-stack SaaS rules. Existing Next.js/Fastify/PostgreSQL stack and feature workflow. |
| Scope | [Work package](../AP08-UX.20-26.md), [baseline contract](../AP08-UX.20-contract.md), [Studio coverage](../studio-ap08-ux.24-coverage.json) |
| Implementation | See the revision in [STATUS.json](../STATUS.json). |
| Next | AP08-UX.25 |

## Changes

| Area | Behavior |
| --- | --- |
| Output | **View PDF**, **Download PDF**, and **Print** share the authorized reader and selected fingerprint. Where the header already exposes View PDF, the Output group contains the other actions and dispatch history. |
| Preview | Shows the reference, revision when known, document language and stored date when available. The response is checked and displayed through the browser's PDF viewer, with an explicit new-tab alternative. A changed, incomplete, unrenderable or unverifiable file gives a specific error and a reload path. |
| Download and print | The authorized attachment response supplies the normalized file name and PDF type. The Print action opens a dedicated preview and its **Print in PDF viewer** link. The user controls the browser print dialog and chooses destination and settings. |
| Revision and permissions | Order Quick and full views continue to open the concrete issued confirmation, with explicit history selection. Issued confirmations and invoices retain their archived bytes. Offer and delivery rendering continues to use stored source projections. PDF access uses the existing Sales reader; Email authorization, send status, Finance and XRechnung are independent. |

## Local reproduction

Use the repository worktree database procedure. Seed and serve
`scripts/ap08-order-list-fixture.ts` with `E2E_AP08_MODE=studio`,
`E2E_AP08_ORDER_WORKSPACE=1`, `E2E_AP08_INVOICE_ISSUANCE=1` and
`E2E_AP08_OUTPUT=1`. Set `ORBIT_API_ORIGIN=http://127.0.0.1:4321`
for Web at port 4320. For the browser set
`PLAYWRIGHT_BASE_URL=http://localhost:4320`, `PLAYWRIGHT_CHANNEL=chrome`
and `E2E_SEED=.runtime/ap08/browser-user.json`.

Test output and captures are local under `.runtime/ap08-ux24/`. The
`ap08-document-output` read-only baseline on .23 records the old header,
full and Quick views, and legacy inline entry.

## Verification

The local screenshot gallery is `.runtime/ap08-ux24/index.html`. The Chrome
viewer shows the rendered multipage file including page navigation and its
native print control. The WebKit run exercised the platform's PDF download
fallback with the same pinned bytes.

| Local command / evidence | Result |
| --- | --- |
| Frozen install, Prisma generation, worktree migration and grants (`setup.log`) | Passed with the isolated test database `orbit_test_eds_orbit_dc3fd2`. |
| `CI=true node --env-file=<local test config> --env-file=.runtime/test.env node_modules/vitest/vitest.mjs run sales-document-output sales-document-dispatch sales-order-confirmations sales-invoice-issuance sales-xrechnung sales-mcp rls-matrix queue-dispatch packages/studio/src/sales --maxWorkers=3` (`regression.log`) | 250 passed in 25 suites. Two official-validator cases skipped because the optional external KoSIT configuration was unavailable. |
| Same Vitest harness for `access-matrix apps/web/src/app/api/`, then focused output and dispatch API suites (`access.log`, `contract-final.log`, `contract-module-off.log`) | 26 access/proxy cases and all 7 focused contract cases passed. The focused run was repeated for missing documents and Sales-module-off. Checks cover type, inline/attachment filename, malformed/stale fingerprint, private scope, frozen snapshots, historical unsupported characters, multipage Unicode and immutable hashes. |
| `pnpm test:e2e ap08-document-output --grep 'read-only browser baseline'` on .23 (`before.log`) | Passed and captured the previous header and inline-only output. |
| `pnpm test:e2e ap08-pdf-output` in real Chrome and Playwright WebKit (`pdf-browser-final.log`, `pdf-webkit-final.log`) | Both engines passed the four-kind multipage scenario. The checks include true bytes, local download names, viewer opens and retained archive hashes, with zero Sales writes during the output actions. |
| Headed Chrome native viewer diagnostic (`native-print.log`, `native-print-targets.log`) | Rendered the actual three-page offer in the isolated Chrome PDF tab and activated the browser's native Print control. Chrome DevTools did not expose the subsequent system/browser dialog. The desktop inspection interface returned `-10005: timeoutReached`; destination, paper and copy selection could not be visually confirmed here. The test stopped at the print entry and submitted no job. |
| `pnpm test:e2e ap08-document-output ap08-quick-workspaces`, `pnpm test:e2e ap08-offer-lifecycle ap08-order-confirmation`, and `pnpm test:e2e ap08-invoice-issue ap08-invoice-allocations ap08-consolidated-invoice` (`compat-output.log`, `compat-order.log`, `compat-invoice.log`, `compat-final.log`) | Studio dispatch across seven published/profiled/restored views passed, as did lost dispatch recovery, invoice issuance and both invoice views. Seven invoice cases, three Offer cases and three dispatch cases passed. The two confirmation and five Quick cases passed in the targeted reruns after aligning the PDF and compact-record selectors (`compat-final.log`, `quick-dirty.log`). |
| `E2E_AP08_MODE=unlicensed E2E_AP08_OUTPUT=0 pnpm test:e2e ap08-pdf-native ap08-pdf-output` (`no-mail-verified.log`) | Both cases passed in one run. All four document kinds passed without Email or Designer. The narrow Offer case verifies 320/390 px, the server rejecting a stale fingerprint with 409, a distinct unsupported-character message and the visible reload action. |
| `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm api:generate`, framework and secrets checks, ERP catalog, AP08 validator and `git diff --check` | Passed. TypeScript used the increased Node heap. 621 catalog entries and 47 core AP08 tasks validated. |

The current PDF Sales policy grants sensitive reads to effective Sales editors
and owners. There is no separate read-only Sales role authorized for PDF in
this checkout. The tests verify an authorized editor with unavailable dispatch
and the existing denial for viewers and foreign projects. Mail-provider
availability does not determine PDF entitlement. The AP02 partner fixture and
F06 advance fixture browser variants had their PDF selectors aligned; their
separate full suites were not repeated in this worktree.


## Boundaries and rollback

Revert the implementation commit to restore the previous UI and optional API
parameters. Legacy unpinned PDF callers still receive the existing inline
response. There are no production data, deployment, printer driver, Email
provider or schema storage changes. Printing is a browser and operating-system
operation, and Orbit records no physical print result.
