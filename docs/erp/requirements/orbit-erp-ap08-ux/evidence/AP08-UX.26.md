# AP08-UX.26 Sales end-to-end acceptance

| Item | Value |
| --- | --- |
| Start | Local .25 checkpoint `0d2fef55` on top of current `origin/main@d9d2e7ef` |
| Branch | `codex/orbit-ap08-ux26` |
| Risk / environment | High-risk business workflows exercised locally. The baseline uses scoped stock, accounting and Mail writes. Synthetic data, isolated PostgreSQL and Redis and the fake Mail sink contain their effects. |
| Profile / workflow | Full-stack SaaS acceptance, with Web Frontend and Backend API checks. Existing Next.js, Fastify, Prisma/PostgreSQL and BullMQ stack. |
| Scope | [Package contract](../AP08-UX.20-26.md), [baseline capability matrix](../AP08-UX.20-contract.md), [status and implementation revision](../STATUS.json) |
| Delivery materials | [User guide](../AP08-UX.26-user-guide.md) and [separate release and live protocol](../AP08-UX.26-live-acceptance.md) |
| Next | Final task in AP08-UX.20–.26. |

## Business ownership and changed scope

Sales still owns offer, order, confirmation, fulfillment and source allocation.
Inventory owns warehouse movements. Finance owns invoice issuance, posted
records and issuer checks. Shared output reads native revision and archive
identities. Email and the durable worker carry the reviewed message and exact
attachment. Studio and native Quick and full records use the same authority.
The existing MCP Sales surface remains scoped to its allowlisted actions and
shows no dispatch tool.

AP08-UX.20 established the baseline. The workspaces and output actions are in
`6a91a557`, offer conversion and confirmations in `f9637ed9`, fulfillment and
invoice sources in `99d15a05`, pinned PDF and browser print in `0dda9f10`,
and reviewed Email and history in `27e124ff`. The current revision adds
acceptance, documentation and any scoped regression corrections recorded
below. No schema migration or new Studio registration is required. The
existing [workspace](../studio-ap08-ux.21-coverage.json),
[confirmation](../studio-ap08-ux.22-coverage.json),
[fulfillment](../studio-ap08-ux.23-coverage.json),
[PDF](../studio-ap08-ux.24-coverage.json) and
[Email](../studio-ap08-ux.25-coverage.json) Studio coverage records list the
exact view IDs and protected actions.

## Reproduction

Prepare the repo's isolated test database. Run
`scripts/ap08-order-list-fixture.ts` with `seed`, `serve` and `worker`
under `E2E_AP08_MODE=studio E2E_AP08_ORDER_WORKSPACE=1
E2E_AP08_INVOICE_ISSUANCE=1 E2E_AP08_OUTPUT=1 E2E_AP08_COMPOSER=1`.
Run Web on 4320 with `ORBIT_API_ORIGIN=http://127.0.0.1:4321`.
Use `PLAYWRIGHT_CHANNEL=chrome PLAYWRIGHT_BASE_URL=http://localhost:4320
E2E_SEED=.runtime/ap08/browser-user.json` for Playwright. Keep the fixture's
test execution mode and disabled external writes. It refuses Mail transport
outside the synthetic reserved domain and captures actual prepared messages
and attachment digests to the ignored runtime directory. Use one browser
suite at a time for the shared loopback API rate limits. Keep service billing
(Inventory disabled) separate from the stock and approval fixtures.

| Profile change | Browser seed and selection |
| --- | --- |
| `E2E_AP08_UX21=1` | `browser-ux21-user.json` for `ap08-ux21-workspaces`. |
| `E2E_AP08_ADVANCES=1 E2E_AP08_OUTPUT=0 E2E_AP08_COMPOSER=0` | `browser-advances-user.json` for `ap08-advances ap08-discount-approval ap08-process-profiles`. |
| `E2E_AP08_SERVICE_BILLING=1 E2E_AP08_OUTPUT=0 E2E_AP08_COMPOSER=0` | Fresh `browser-user.json` for `ap08-service-billing ap08-immediate-sale`. Service billing deliberately disables Inventory on the position project. |
| `E2E_AP08_MODE=unlicensed E2E_AP08_OUTPUT=0 E2E_AP08_COMPOSER=0` | Fresh `browser-user.json` for `ap08-email-output ap08-pdf-native ap08-pdf-output`. Sales remains licensed independently of Studio Designer. |

## Acceptance matrix

| ID | Evidence and observed result |
| --- | --- |
| E2E-01 | `ap08-acceptance-chain` in Chromium creates the offer using the position editor, persists 3 × EUR 30.00 at 19%, releases, previews, downloads, opens the native print viewer, sends through the local worker and records acceptance. The order and confirmation retain the chosen handover terms, quantity and pricing. |
| E2E-02 | The same chain confirms conversion, finds exactly one order with the original offer and its revision as source, and follows both links. Offer conversion creates the open order directly. Separately drafted orders require their own release. The native confirmation issues against order revision 1. Its archived hash matches the viewer and the test receipt. |
| E2E-03 | The chain checks stock is unchanged during preview and decreases by exactly three on booking. One delivery is linked and zero remains open. The source-linked invoice drafts against three available units, issues at EUR 90.00 + EUR 17.10 = EUR 107.10 and leaves zero units billable. Bidirectional links, persisted allocation and one receipt per source are checked through the scoped API and the fake sink. |
| E2E-04 | Chromium books 6 + 4 units and invoices 4 + 2 + 4. The grouping scenarios separate incompatible addresses or invoice groups and retain each source position. API tests reject a competing allocation and stale group review. |
| E2E-05 | Chromium records and invoices 1.5 hours with Inventory off. The separate direct-sale scenario verifies its existing booking and recovers a lost booking response. |
| E2E-06 | Chromium verifies a stock shortage, invalidation of reviewed discount approval after pricing changes, and a prepayment hold until assignment. API and worker tests verify role and license changes. |
| E2E-07 | Browser recovery and stale-review cases plus API concurrency tests check receipt reuse, version and mutation authority. |
| E2E-08 | Historical document, correction and archive suites check stored revision and bytes after master changes. |
| E2E-09 | Chromium reopens a lost dispatch response after reload, observes one local receipt, and performs a separate deliberate, reviewed resend. API/worker tests inject hard refusal and ambiguous provider handoff with reconciliation, with no network delivery. |
| E2E-10 | Tenant negative cases cover foreign project and foreign organization with legitimate access in both, no cross-scope metadata, recipient, sender, history or PDF, a direct URL/API deny, the original actor, queued job scope and removal of the Sales license after a valid review. Access Matrix, RLS and MCP regressions independently cover the role and tool surface. |
| E2E-11 | Four list workspaces, Quick and Full, native output, layout restoration and work tabs. The seven-view publication/profile/restore serial rerun passed. |
| E2E-12 | Chromium at 1366×768, 1440×900, 1920×1080 and 390×844, light and dark. The gallery holds 152 captures and 11 additional chain captures, including both assistants. Keyboard navigation, named groups and document width are checked. The print action reached Chrome's PDF viewer. Hardware print is outside local verification. |

PDF evidence compares raw bytes from the scoped route, in-app preview and
download with the fingerprints used in the test transport. PDF.js extracts
document references and amounts from the real files and tests the first and
last pages of the dedicated multi-page case. Long delivery identifiers can
wrap across two text runs and remain complete. The test joins these runs when
checking the reference.

## Visual and navigation evidence

Open the ignored local gallery `.runtime/ap08-ux26/index.html`. It links the
four-size light/dark matrix and earlier galleries. The AP08-UX.21 and .23
galleries preserve before/after screenshots using fixed reference records and
the matched five-unit fulfillment and grouping datasets. AP08-UX.20 retains
the original output and Quick/Full baseline.

| Start and destination | Historical baseline | Current Chromium interaction |
| --- | --- | --- |
| Exact list result to Quick, then Full | The AP08-UX.20 script selected Orders, deliveries and invoices by table row. It opened full records by direct URL, so this run does not infer a historical Full click count. | 2 actions for each list: activate the row and its named Open link. No tab is required. |
| Order result to document flow | 2 actions: activate the row and select Document flow. | 2 actions, including the same deliberate tab. Linked documents in the tested chain open from the source record. |
| Issued confirmation to composer | 2 actions: Output and Send by email in the prior combined output UI. | 2 actions to open the composer and one additional action to reach the review. Dispatch requires explicit confirmation. |
| Issued confirmation to PDF, print or history | The archived confirmation provided a direct PDF link. The baseline did not record print or independent history. | 1 action to view PDF, 2 to reach Print, 2 to reach Email dispatch history. Print in PDF viewer opens the current PDF in a separate tab. |

The initial test group shared loopback API quotas with the visual capture.
A 429 reading a published Studio layout caused standard fallback; the test
then passed in a dedicated serial run. The background work-tab regression
also exposed a stale selector for the project picker. The test now drives the ERP
**Switch Orbit area** drawer, verifies that keeping the draft preserves its
unsaved address, and discards explicitly before switching projects. A sparse
Studio-save check reopened the now-collapsed native Billing address after
restoring the standard layout and continued to verify the retained field and
updated street. Both focused reruns passed.

## External and release boundaries

- Core AP08.38/.39 depend on AP06 channel and offline reservation contracts
  and retain their existing blocked status. The standard local stock, service
  and invoice tests do not require these contracts.
- AP04 special external carrier, provider-dependent shipping tax and consented
  shipment email remain outside the available standard local fixtures. The
  repository release manifest is code evidence only. No live AP04 image,
  feature flag or provider delivery was probed or validated.
- Live Mail, hardware printing and production acceptance require a separate
  authorized environment. The prepared release protocol has no live results.
  No push, merge, production mutation or external messaging was performed.

## Local test record

Logs and captures are under `.runtime/ap08-ux26/`. Integration tests run
with `CI=true`, loopback Redis and the per-worktree database configuration,
so missing services cannot silently turn integrations into a pass.

| Command / log | Result |
| --- | --- |
| Frozen install, Prisma generation, worktree migration and grants (`install.log`, `setup.log`) | Passed on `orbit_test_eds_orbit_554c12` with real restricted-role checks. The main checkout's stale local login was replaced for setup with the existing isolated local test configuration, without copying credentials into evidence. |
| `pnpm test access-matrix rls-matrix sales-document-output sales-document-dispatch sales-mcp queue-dispatch email-ownership email-mailboxes apps/api/tests/email.integration.test.ts sales-order-confirmations sales-order-revisions sales-order-release sales-consolidated-invoice sales-invoice-issuance sales-operations packages/studio/src/sales --reporter=verbose` (`targeted-api.log`) | Exit 0, 340 passed across 32 files, including 7 Access Matrix and 9 document dispatch cases. |
| `pnpm test:e2e ap08-acceptance-chain` (`chain.log`) | Exit 0, 1 complete stock sale, four local Mail receipts and eleven captures. |
| `pnpm test:e2e ap08-acceptance-visual` (`visual.log`) | Exit 0, 1 matrix test covering 19 scenes across four viewports and two themes. |
| `pnpm test:e2e ap08-document-output --grep 'seven registered'` (`studio-publication.log`) | Exit 0, seven actual publications plus profile assignment and restoration. |
| `pnpm test:migration-profile` (`migration-profile.log`) | Exit 0, disposable database and current grants checked against the historical migration profile. |
| `pnpm build`, `pnpm framework:check`, `pnpm secrets:check`, ERP catalog and AP08 package validators | Passed. The catalog validated 621 requirements and the AP08 validator confirmed all 47 core task entries. |
| `pnpm audit --audit-level high` and dependency inventory | Passed at the high threshold. The audit listed 13 moderate and six low advisories for the existing dependency graph. No dependency change was made. |
| Stock and lifecycle browser suite (`stock-business.log`) plus `ap08-core-acceptance --grep 'optional field'` (`sparse-studio.log`) | 20 initial cases passed. The one sparse-save test with a stale field locator passed after the correction. Includes actual 6 + 4 split deliveries, 4 + 2 + 4 invoicing, incompatible groups, backlog, delivery retry, separate native order release, immutable correction, offer and confirmation history. |
| Standard output, Quick/Full and work tabs (`studio-output.log`) and targeted reruns (`studio-publication.log`, `project-guard.log`) | 15 passed in the grouped run and the two failed cases passed in focused serial runs. The Mail-off case belongs to the native profile. |
| `E2E_AP08_UX21=1 pnpm test:e2e ap08-ux21-workspaces` (`lists.log`) | Exit 0, four real 100+ record lists with paging, sorting, filters and record context. |
| `pnpm test:e2e ap08-advances ap08-discount-approval ap08-process-profiles` (`advances-approval.log`) | Exit 0, 9 passed on the separate F06 fixture. |
| Final `pnpm lint` and `pnpm typecheck` (`lint-final.log`, `typecheck-final.log`) | Exit 0, including source and import-boundary checks. Node used the 8 GiB heap option for the type checks. |
| `pnpm test:e2e ap08-service-billing ap08-immediate-sale` (`service-direct.log`) | Exit 0, 5 passed on the separate service fixture. |
| `pnpm test:e2e ap08-email-output ap08-pdf-native ap08-pdf-output` (`native-off.log`) | Exit 0, 3 passed with Email and Studio Designer unavailable. The configured-send case is intentionally skipped in this profile and passed with the Studio fixture. |
| Additional unfiltered monorepo `pnpm test --maxWorkers=4` (`vitest-final.log`) | Stopped with exit 130 after the scoped acceptance finished. The full monorepo run is separate from the 340 passing acceptance and regression cases. |
