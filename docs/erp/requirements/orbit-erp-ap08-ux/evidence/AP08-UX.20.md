# AP08-UX.20 Local Sales workflow baseline

| Item | Value |
| --- | --- |
| Starting revision | `d9d2e7eff7aca5ed8afd1c5b4c3f8bbed7aec080` from fetched `origin/main` |
| Branch | `codex/orbit-ap08-ux20` |
| Work scope | Requirements intake, ownership/code audit, test-only browser coverage and fixture instructions |
| Risk / environment | Low change risk. Local loopback Next.js/Fastify, isolated migrated PostgreSQL and Redis namespace. |
| Profile / workflow | Full-stack SaaS for module and tenant boundaries, web frontend and backend API as supporting profiles. Existing stack. Feature intake and documentation workflow. |
| Contracts | [Supplied package](../AP08-UX.20-26.md) and [ownership, matrix and action descriptor](../AP08-UX.20-contract.md) |
| Baseline implementation | `f464be71e92223f7b9f2002187accf48b6467a0d` |
| Regression fixture correction | `47baf71239b33915bf59861b2f9e930ba14ddb03` |
| Next task | AP08-UX.21 (TODO). |

Reviewed the project profile, risk and local environment rules, ERP catalog, status/traceability, predecessor evidence, design system, Orbit Studio, module/tenant activation and Email/MCP contracts. Source review tracks the freshest AP04 merge. The checked-in release tag is the only deployment evidence used here. Production data and provider state were outside this run.

## Reproduce the synthetic reference

From a clean checkout, use the Node pin and the local infrastructure in the root README. Prepare only the current worktree's test database. If the original checkout configuration is stale, use the local configuration belonging to the running loopback Docker stack as the environment for the DB preparation command, without displaying it.

```sh
pnpm install --frozen-lockfile
pnpm db:generate
node scripts/test-db-for-worktree.ts

export E2E_AP08_MODE=studio
export E2E_AP08_ORDER_WORKSPACE=1 E2E_AP08_INVOICE_ISSUANCE=1 E2E_AP08_OUTPUT=1
export E2E_AP08_DELIVERY_FOLLOWUP=1 E2E_AP08_CORRECTION=1
export E2E_SEED=.runtime/ap08/browser-user.json
export PLAYWRIGHT_BASE_URL=http://localhost:4320 PLAYWRIGHT_CHANNEL=chrome
pnpm exec tsx scripts/ap08-order-list-fixture.ts seed
```

With those environment settings, start `pnpm exec tsx scripts/ap08-order-list-fixture.ts serve` and, for the durable delivery tests, `pnpm exec tsx scripts/ap08-order-list-fixture.ts worker` in separate terminals. The fixture restricts the database to the worktree and binds API port 4321 to loopback. Keep the fixture's test execution mode and disabled external writes. Use only its synthetic mailbox and reserved-domain addresses. Start the frontend in another terminal.

```sh
ORBIT_API_ORIGIN=http://127.0.0.1:4321 pnpm --dir apps/web dev --hostname 127.0.0.1 --port 4320
pnpm test:e2e ap08-document-output -g 'read-only browser baseline' --output=.runtime/ap08-ux20/capture --reporter=list
```

| Reference state | Existing fixture or native setup |
| --- | --- |
| Customer, supplier-independent stock, locations and shortage | Fixture creates the owner, seller/editor, restricted viewer, position project, sibling project and synthetic stock locations. It creates a carton position with stock and native warehouse items without stock. `ap08-invoice-helpers.ts` adds actual synthetic inventory receipts and uses scoped order release/reservation. `ap08-delivery-assistant.spec.ts` and `ap08-order-operations.spec.ts` exercise ready, shortage and partial coverage. |
| Offer draft, release, revision, accepted and converted | Retained accepted offers in the fixture, plus `ap08-offer-lifecycle.spec.ts` for current and superseded revisions and native conversion. |
| Order draft, confirmation, delivery, invoice draft and issued invoice | The output baseline creates a synthetic order, delivery, confirmation and issue-approved invoice through the real routes. Run `ap08-order-confirmation.spec.ts`, `ap08-delivery-assistant.spec.ts`, `ap08-invoice-draft.spec.ts` and `ap08-document-flow.spec.ts` for historical issues, remaining stock, the draft before issue and multi-document relationships. |
| Service and direct sale | On a fresh synthetic fixture run the same seed/serve pair with `E2E_AP08_SERVICE_BILLING=1`; run `ap08-service-billing.spec.ts` and the existing direct-sale/order-workspace tests. The service does not need warehouse stock. The integration suites use isolated transactions and their own synthetic projects. |
| Project, role, license and fallback | Use the separate fixture projects and synthetic owner/editor/viewer with `E2E_AP08_ORDER_WORKSPACE=1`. Re-run the seed/serve pair with `E2E_AP08_MODE=native` for flag fallback or `unlicensed` for Sales with the Studio Designer grant omitted. Run the Access/RLS/module-activation and Sales output/dispatch suites for project, module and off-license cases. The offer project's unconfigured mailbox gives an independent provider-off case for the browser baseline. |

Re-seeding creates new synthetic identities. Keep browser account files, credentials, trace archives and screenshots under the ignored runtime directory. A baseline capture is retained at `.runtime/ap08-ux20/capture`. The updated test waits for rendered business content and captures four populated lists, four Quick and full cases, the order flow, confirmation and each of the four output dialogs at 1440 × 900. It binds the displayed filename and exact PDF URL to a real response with PDF bytes, inline disposition and matching SHA-256. It observes no Sales write requests during the navigation/output portion after synthetic setup. This task records the before state for the follow-ups because it adds no product UI changes. Confirmation and issued invoice can display a separate native PDF link. Offer output without a verified mailbox shows dispatch unavailable while retaining PDF preview. Browser print dialog, full PDF page/content checks and live SMTP are later or separately authorized checks.

## Verification

The commands below are run from the worktree root on Node 24.18.0. Test environment values remain in ignored files.

| Command / log under the runtime evidence directory | Exit / result |
| --- | --- |
| Frozen install, Prisma generation and `node scripts/test-db-for-worktree.ts` | 0. Fresh branch-specific schema, least-privilege grant deployment and real-role isolation probes. The first run used outdated local DB configuration; the local Docker stack's matching configuration worked without rotating shared credentials. |
| `pnpm lint`, `pnpm typecheck` with `NODE_OPTIONS=--max-old-space-size=8192` | 0 / 0. Initial default heap attempts exhausted the heap. No import-boundary violations. |
| `pnpm build` with `NODE_OPTIONS=--max-old-space-size=8192` | 0. Optimized Next.js build and production TypeScript pass after raising the heap. |
| Browser baseline command above (`capture.log`) | 0. One scenario, 18 screenshots. Visible document content, real read-only output, and mailbox unavailable with PDF still present. |
| `pnpm test:e2e ap08-sales-navigation ap08-offer-lifecycle ap08-order-confirmation ap08-document-flow ap08-document-output ap08-invoice-allocations ap08-invoice-draft ap08-delivery-assistant` (`browser.log`) | 1 initially. 16 passed, 1 failed, 5 skipped. The confirmation editor's customer choice timed out while another browser run used the same project and temporarily assigned a custom Studio profile. The confirmation test passed on a serial rerun. Document Flow and the Worker cases were run separately. The optional Logistics/returns variant was not part of this fixture run. |
| `E2E_AP08_CORRECTION=1 pnpm test:e2e ap08-document-flow` (`flow.log`) | 0. Four passed, including scoped Finance state and real Studio Designer publication and restoration. |
| `pnpm test:e2e ap08-order-confirmation ap08-delivery-followup` (`followup.log`) | 0. Five passed against a live local Worker, including explicit confirmation, immutable archive, permission-scoped retry and profile fallback. |
| `CI=true node --env-file=.runtime/local.env --env-file=.runtime/test.env node_modules/vitest/vitest.mjs run sales-document-output sales-document-dispatch sales-mcp queue-dispatch rls-matrix studio/src/sales-dispatch --fileParallelism --maxWorkers=3` (`priority.log`) | 0. 73 passed in 8 suites covering archive bytes, enqueue, synthetic transport, retry, scoped roles and project isolation, MCP and registries. |
| Same local Vitest runner with `run sales-document-output sales-document-dispatch sales-mcp sales-order-draft-reference-schema rls-matrix access-matrix queue-dispatch module-activation packages/studio/src/sales --fileParallelism --maxWorkers=2` (`core.log`) | 0. 240 passed in 25 suites, including the complete route Access Matrix and Sales Studio registries. |
| Same local Vitest runner with `run erp-warehouse-lifecycle inventory-stock-block-mcp ap04-commerce-mcp sales-delivery-assistant sales-consolidated-delivery sales-order-release --fileParallelism --maxWorkers=2` (`ap04-boundary.log`) | 0. 23 passed in 6 suites covering the AP04/Sales warehouse and MCP boundary. |
| Same local Vitest runner with `run sales- rls-matrix access-matrix queue-dispatch module-activation inventory-stock` (`vitest-configured.log`) | 1. 551 passed, three failed, two skipped in 79 suites. The only failed suite was the existing Sales operations suite below. |
| Same local Vitest runner with `run apps/api/tests/sales-operations.integration.test.ts` (`sales-operations.log`) | 1. 28 passed, three failed on original fixtures after the same issues appeared in the broader selection. See below. |
| `pnpm test:migration-profile`, `pnpm test:coolify-compose` | 0 / 0. Disposable legacy upgrade, real-role grant checks and Compose/schema release guards. |
| `pnpm framework:check`, `pnpm secrets:check`, AP08 package validator and `python3 scripts/erp-requirements/cli.py validate` | 0 for each. 47 core AP08 tasks and 621 catalog entries validated. No changes were made to the core AP08 status or the .01–.19 tasks and evidence. |

The initial broad Vitest invocation did not have usable test configuration. The rerun loaded the test-only runtime configuration at process startup and worktree URLs before imports with `CI=true`. The test-only captures and both commits preserve the runtime product and schema. OpenAPI generation, schema changes, MCP changes, Studio publications and public help changes are unnecessary for this baseline snapshot. The Playwright acceptance temporarily publishes synthetic layouts in the local fixture only and restores their content.

## Initial regression and local resolution

The existing EOP 36 Sales operations tests failed against the original synthetic fixtures. The service-only Finance handoff and canonical billing/shipping selection cases failed with `SALES_TAX_CROSS_BORDER_REVIEW_REQUIRED`. The Sales defaults and document overrides case failed with `SALES_CROSS_BORDER_DESTINATION_UNVERIFIED`. These errors come from the authoritative existing cross-border and destination checks during `issueDelivery` in `service.ts:2256`. The initial positive fixtures expected automated issue for unmatched issuer and recipient jurisdictions.

The fixture correction keeps the service handoff recipient and the French-language buyer in the synthetic US issuer's jurisdiction. The language and localization assertions remain independent of country. The canonical Canadian address test now exercises the expected cross-border refusal with the US issuer before releasing a scoped Canadian test issuer through the existing company profile and release functions. Issuing with that release preserves the existing archived-address assertions.

The complete EOP 36 suite passed on the corrected fixtures. Build, authorization, module, Studio and worker results from the initial check apply to the same runtime sources. The broad initial run is retained above as historical evidence. The test-only recheck reran the affected suite and adjacent tax/issuance and output suites in the same isolated configuration. Chromium repeated the 18-capture local baseline. AP08-UX.20 is DONE locally and AP08-UX.21 is the next open part. No production release or migration is associated with this change. Local rollback is a revert of the documentation/test commits. Synthetic DB and logs are isolated and can be retained for diagnosis.

| Local recheck / log under the runtime recheck directory | Exit / result |
| --- | --- |
| `CI=true node --env-file=.runtime/local.env --env-file=.runtime/test.env node_modules/vitest/vitest.mjs run apps/api/tests/sales-operations.integration.test.ts` (`eop36.log`) | 0. 31 passed. |
| Same local Vitest runner with `run invoice-cross-border cross-border-tax sales-document-output sales-invoice-issuance --fileParallelism --maxWorkers=2` (`adjacent.log`) | 0. 28 passed in four suites. |
| `pnpm test:e2e ap08-document-output -g 'read-only browser baseline' --output=.runtime/ap08-ux20-recheck/capture --reporter=list` (`browser.log`) | 0. One scenario passed in Chrome against the actual local Web and API. |
| `pnpm lint` with the increased Node heap, framework, secrets and Git diff checks | 0. The earlier full build and the 78 other regression suites were not repeated for the fixture-only recheck. |
