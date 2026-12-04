# AP02 local acceptance report

The local branch is `codex/orbit-erp-ap02`. The [independent local requirements checkpoint](#ap02-independent-local-requirements-checkpoint) records the latest local change set. The implementation baseline is `61a2e92982f4fe27347eab8d4c47479413c8332c`. The imported plan referenced AP01.4d `18a184d9`, which is an ancestor. This report records the local acceptance checkpoint. The [progress file](ap02-progress.md) links the individual package evidence, and the [four-layer matrix](ap02-status-matrix.md) records per-ID review.

## AP02.9 acceptance on the corrected candidate

- The locally frozen application and test candidate is `78cbb063035c804697bf6d41912ab9ca51583d64`. It includes the access correction `162554b1` and the manufacturer-to-partner browser regression. Re-fetched Main was still the AP01.7b baseline and is an ancestor.
- The live-rendered local OpenAPI path map matches the tracked one. It has 902 paths and 1,111 method/path operations. All 826 existing path definitions and 1,013 inherited generated client operations are unchanged, with 76 paths and 97 operations added over AP01.7b. The versioned machine API is byte-identical.
- The fresh upgrade database moved from 88 to 104 migrations. All names and checksums match tracked SQL. The preservation probe confirmed the manufacturer/partner/CRM chain, Inventory contact and address audiences, and historical Sales offer snapshot. Real application-role grants and RLS verification completed. An independent CP07 migration-profile rehearsal preserved its legacy data and verified forced RLS, activation and grants.
- The review narrowed Purchasing Files downloads to the owning Purchasing price-read permission, shared by ordinary reads and the native scheduled worker. It keeps existing editor/owner workflows and gives successful sensitive responses a private, no-store cache policy. The CRM partner link type accepts only the native Work task, Support ticket and Collaboration session relations. Unresolved partner references are omitted from generic link reads. The focused run passed 54 tests across purchasing HTTP, shared files, the native supplier worker and the three partner-link sources.
- The 23 distinct Chromium cases on the first candidate cover CRM, Sales, Finance, the stock-tracked Purchasing lifecycle, approved CSV/XML, stock, scheduling and simulated SFTP, and AP02.8 partner histories. The manufacturer specification first ran as a test-only working file on the initial application candidate and is tracked in the corrected candidate. It creates an Inventory manufacturer with an Inventory-only contact, selects its identity in both Sales and Purchasing, sees one CRM row and saves a distinct CRM billing address. It verifies both audience boundaries through the native APIs. [Manufacturer cross-flow](../../../apps/web/tests/ap02-manufacturer-partner.spec.ts) · [Billing address in CRM](../../evidence/ap02/ap02-manufacturer-crm-billing.png).
- The first browser run reached 17 of 18 cases. The final supplier approval test initially stopped at sign-in because the Next development process lost workspace package resolution during a local dependency relink. It passed after restarting Next, alongside the additional supplier cases. Signed Purchasing authorization is verified by app integration tests. The browser-only synthetic entitlement supplies no production licensing evidence.

### Corrected-candidate gates

- Eleven affected Chromium cases passed in a single run on `78cbb063`, including the manufacturer, Purchasing, Support, Work and Calendar scopes, approved CSV/XML, stock, scheduling, and simulated SFTP.
- The separate corrected-source regression passed 54 cases in the owning Files, Purchasing and link suites, plus 34 in the access and RLS matrices and queue dispatch. These targeted results are independent reproductions and should not be added to the all-shard test total.
- Lint, TypeScript, optimized local build, Compose/PVE contract checks, framework/requirements/plan validators, CP07 migration-profile, dependency inventory and the bounded secret pattern scan passed. The Compose checks are structural and do not load release secrets. No provider connections, external procurement, publication or deployment were exercised.

### Full Vitest regression

Six parallel shards ran on application and test candidate `78cbb063`, each with a separate migrated PostgreSQL database and Redis logical database. The raw run covered 795 suites with 8,876 passed, nine skipped and one failed test. The failing assertion in `module-contributions.test.ts` still expected the pre-AP02.7 worker registry and omitted the existing `purchasing_supplier_feed` class. The test expectation now includes that class. The corrected registry, native supplier worker and queue dispatch ran together with 23 passed and zero failures. This verifies 8,877 distinct cases across the full run and targeted rerun. Application source remained unchanged after the full run.

The nine skips comprise two opt-in Inventory benchmarks and seven Customer Context n8n integration cases requiring the dedicated n8n binary and local configuration. These skips supply no performance or n8n acceptance evidence. The repository-wide browser CI suite and release-dependent checks are separate from the scoped AP02 Chromium runs.

| Shard | Passed | Skipped | Initial failures |
| --- | ---: | ---: | ---: |
| 1/6 | 1,932 | 1 | 0 |
| 2/6 | 1,595 | 0 | 0 |
| 3/6 | 1,344 | 0 | 1, corrected and passed on rerun |
| 4/6 | 1,491 | 7 | 0 |
| 5/6 | 1,369 | 1 | 0 |
| 6/6 | 1,145 | 0 | 0 |

Local logs are under `.runtime/ap02/ap029/`, including `fixed-1.log` through `fixed-6.log`, `queue-registry-retest.log`, and the patched browser run. The [handoff](ap02-9-gesamtabnahme.md) records the release boundaries and the domain prerequisites.

### Requirement and package counts

The first accepted candidate matched all 157 AP02 IDs exactly once. The Markdown and JSON values match for all 628 layer cells. The 441 implementation-status records outside the AP02 IDs are unchanged from AP01.7b. Twenty-nine AP02 IDs are verified on all four layers and 61 remain missing on all four. Of the 121 P1 IDs, 19 are fully verified. Of the 36 P2 IDs, 10 are fully verified. The 57 IDs with only older AP00 evidence keep that evidence as historical.

| Package | IDs | Verified on all four layers | Local scope |
| --- | ---: | ---: | --- |
| AP02.1 | 27 | 0 | Partial. Canonical partner identity, manufacturer audience preservation and CRM master editing are verified within the package's delivered slices. |
| AP02.2 | 23 | 2 | Partial. Native Sales customer profiles and groups are available. Finance, assignment and Marketing handoffs remain open. |
| AP02.3 | 11 | 0 | Partial. Purchasing license, supplier profiles and groups are available. Tax, banking and shared profiles need owning contracts. |
| AP02.4 | 28 | 1 | Partial. Versioned Finance terms and Sales snapshots are exercised. Defaults and commercial policy remain open. |
| AP02.5 | 22 | 2 | Partial. Scoped sources and exact historical prices are exercised. Quantity tiers and richer pricing rules remain open. |
| AP02.6 | 7 | 7 | Verified for stock-tracked goods. Issuance, receipt replay, remainder cancellation, returns and replacement quantities were tested. Finance handoff and non-stock receipt contracts remain open. |
| AP02.7 | 9 | 2 | Partial. Local imports, approvals, native worker processing and stock freshness were exercised. Real supplier interfaces require provider specs and authorization. |
| AP02.8 | 30 | 15 | Partial. The available native histories are integrated. Remaining providers and typed metadata are tracked per ID. |
| AP02.9 | 0 | — | `done_local`. The review covers all AP02 IDs, available workflows, verified remediation and explicit open dependencies. |

### Files, rights and MCP coverage

| Representative policy | Evidence |
| --- | --- |
| Owner/editor read an encrypted Purchasing fixture; viewer, sibling project and disabled module denied | [Purchasing HTTP integration](../../../apps/api/tests/purchasing.integration.test.ts), [generic Files behavior](../../../apps/api/tests/files.integration.test.ts), [native supplier worker](../../../apps/worker/tests/purchasing-supplier-feed.integration.test.ts). |
| Work-only reads omit CRM partner metadata and only the permitted source relations are admitted | [Work and partner relation coverage](../../../apps/api/tests/work-partner-history.integration.test.ts), [Support association coverage](../../../apps/api/tests/support-partner-history.integration.test.ts), [calendar participant and organizer coverage](../../../apps/api/tests/calendar-partner-history.integration.test.ts). |
| Access matrix, independent module entitlement and forced project RLS | [Access matrix](../../../apps/api/tests/access-matrix.integration.test.ts), [RLS matrix](../../../apps/api/tests/rls-matrix.integration.test.ts), [module enforcement](../../../apps/api/tests/module-enforcement.integration.test.ts). |
| Existing ERP/Work MCP operations and approval behavior | [Finance MCP](../../../apps/api/tests/finance-mcp.integration.test.ts), [registry](../../../apps/api/tests/mcp-registry-tools.integration.test.ts), [Work MCP](../../../apps/api/tests/work-mcp.integration.test.ts), [proposal controls](../../../apps/api/tests/mcp-proposal-controls.integration.test.ts), [Work PM](../../../apps/api/tests/work-pm-mcp.integration.test.ts). |

Purchasing adds HTTP and worker contributions without registering MCP tools. The pre-existing Work tool excludes sensitive linked titles. The authorized partner relation can still carry the scoped object UUID and type to a caller with both source permissions. Work PM excludes sensitive linked content from shared model input. The ERP MCP registry and versioned API stay within the existing local authorization, capability and approval paths.

## UI evidence

All screenshots contain synthetic fixture data. The [browser fixture](ap02-browser-fixture.md) documents how to reproduce the flows.

| Workflow | Chromium evidence |
| --- | --- |
| CRM search, quick pane, full editor and shared address draft | [Full editor](../../evidence/ap02/crm-partner-full-desktop.png), [390 px quick editor](../../evidence/ap02/crm-partner-quick-390.png) |
| Sales customer profile reuse and group archive history | [Full editor](../../evidence/ap02/sales-customer-full-desktop.png), [390 px customer list](../../evidence/ap02/sales-customer-list-390.png) |
| Finance payment method and term definitions | [390 px settings](../../evidence/ap02/payment-conditions-390.png) |
| Permissioned CRM Sales history and invoice link | [Sales history panel](../../evidence/ap02/crm-history-desktop.png) |
| Finance history, exact open balances and native invoice links | [Desktop](../../evidence/ap02/crm-finance-history-1440.png), [German at 390 px](../../evidence/ap02/crm-finance-history-390.png) |
| Posted partner turnover by currency and booking period | [Desktop](../../evidence/ap02/crm-partner-turnover-1440.png), [German at 390 px](../../evidence/ap02/crm-partner-turnover-390.png) |
| Logistics return history and verified original shipment | [German at 390 px](../../evidence/ap02/crm-logistics-history-390.png), [native return detail](../../evidence/ap02/crm-logistics-return-desktop.png) |
| Partner contracts with object-reader scope and native revision history | [German at 390 px](../../evidence/ap02/crm-contract-history-390.png), [native record](../../evidence/ap02/crm-contract-history-native-1440.png) |
| Explicit partner-to-Support ticket links and protected source | [German at 390 px](../../evidence/ap02/crm-support-history-390.png), [native ticket](../../evidence/ap02/crm-support-ticket-native-1440.png) |
| Purchasing supplier quick/full edit and exact source price history | [390 px supplier](../../evidence/ap02/purchasing-quick-390.png), [2560 px sources](../../evidence/ap02/purchasing-sources-2560.png), [1440 px price revisions](../../evidence/ap02/purchasing-price-1440.png) |
| Purchase order draft save and reopen | [Desktop](../../evidence/ap02/purchasing-order-draft-desktop.png), [390 px](../../evidence/ap02/purchasing-order-draft-390.png) |
| Order approval and two goods receipts with lost-response recovery | [Desktop](../../evidence/ap02/purchasing-receipts-desktop.png), [390 px](../../evidence/ap02/purchasing-receipts-390.png), [320 px](../../evidence/ap02/purchasing-receipts-320.png) |
| Cancel outstanding quantity, supplier return and replacement intake | [Cancellation](../../evidence/ap02/purchasing-cancellation-390.png), [supplier return](../../evidence/ap02/purchasing-return-390.png), [replacement](../../evidence/ap02/purchasing-replacement-390.png) |
| Purchase order overview and full record | [2560 px](../../evidence/ap02/purchasing-overview-2560.png), [390 px](../../evidence/ap02/purchasing-overview-390.png), [320 px](../../evidence/ap02/purchasing-overview-320.png) |
| Supplier CSV preview with real source matching | [1280 px](../../evidence/ap02/supplier-preview-1280.png), [390 px](../../evidence/ap02/supplier-preview-390.png) |
| Supplier CSV price approval and idempotent application | [Approval at 390 px](../../evidence/ap02/supplier-price-approval-390.png), [application at 390 px](../../evidence/ap02/supplier-price-application-390.png) |
| External supplier stock with freshness and saved reports | [Fresh at 1440 px](../../evidence/ap02/supplier-stock-fresh-1440.png), [fresh at 390 px](../../evidence/ap02/supplier-stock-fresh-390.png), [stale at 1440 px](../../evidence/ap02/supplier-stock-stale-1440.png) |
| Scheduled local supplier feeds and queued-job recovery | [1440 px](../../evidence/ap02/supplier-feed-queued-1440.png), [390 px](../../evidence/ap02/supplier-feed-queued-390.png) |
| Supplier XML preview and approved price import | [1440 px](../../evidence/ap02/supplier-xml-preview-1440.png), [German at 390 px](../../evidence/ap02/supplier-xml-preview-de-390.png) |
| Local SFTP fixture profile and queued job | [390 px](../../evidence/ap02/supplier-sftp-simulation-390.png) |

## Scope and commit evidence

| Package | Local result | Commit |
| --- | --- | --- |
| AP02.1 | CRM directory and versioned address/contact operations. Explicit Inventory audience preserves legacy manufacturer access. | `e29a850b` |
| AP02.2 | Sales customer identities, groups, local numbers and profile editor. | `e29a850b` |
| AP02.3 | Optional Purchasing lifecycle, supplier profiles and groups. | `31bcc7a0` |
| AP02.4 | Finance payment methods/terms and immutable Sales payment-condition snapshots. | `8a26c680` |
| AP02.5 | Supplier/article identities, preferred-source compare-and-set, effective prices and exact historical price revisions. | `31bcc7a0` |
| AP02.6 | Verified local order lifecycle for stock-tracked goods, including approval, partial receipts, outstanding-quantity cancellation, supplier returns, linked replacements and the filtered order workspace. | Approval and receipt `db522ebd`, cancellation `3fec859a`, returns and replacements `67086003`. Overview `ab140501`. |
| AP02.7 | Scoped CSV/XML prices with owner approval and supplier availability with explicit freshness. The native worker runs simulated API/SFTP/EDI fixtures. Live integrations remain open. | Price workflow `a2cf43df`, external stock `3a937534`, XML contract `a6f72b3a` and XML UI `91e0b9a0`. See [AP02.7](ap02-7-lieferantendaten.md) for worker and UI evidence. |
| AP02.8 | The partner record integrates native Sales, Finance, Logistics, Contracts, Support, Purchasing, Work and Collaboration with source authorization, plus redacted CRM master changes. Remaining provider-dependent scope is tracked per requirement. | See [AP02.8](ap02-8-partnerakte.md#closeout-source-and-rights-evidence) for reproducible source tests and prior commits in Git. |
| AP02.9 | Exact-candidate acceptance, catalog reconciliation, source-rights corrections, fresh synthetic migration and handoff. | Rights `162554b1`, manufacturer cross-flow `78cbb063`. See the acceptance evidence above. |

The prior matrix contained 157 rows. Twenty-nine had verification in all four layers, including seven AP02.6 requirements and fifteen AP02.8 requirements. The remaining rows include implemented, partially implemented and missing layers. The package reports record the distinct source contracts and remaining acceptance work. OpenAPI includes 76 added paths since the AP02 base. AP02.6 refined three Purchasing order contracts introduced earlier within the AP02 branch. AP02.7 added scoped import, stock and feed profile paths. AP02.8 added Finance, Logistics, Contracts and Support partner routes, followed by 12 closeout paths for CRM, Sales, Purchasing, Work and Collaboration. The versioned v1 API is unchanged.

## Authorization and licensing evidence

| Case | Expected and observed result |
| --- | --- |
| Purchasing installation off, no signed entitlement, organization off, project off | Module disabled or forbidden. No supplier, source, import, price or draft permission granted. Existing default internal grants remain unchanged. |
| Purchasing-only licensed owner/editor | Create and maintain authorized profile without enabling CRM, Sales, Inventory or Finance. Owner can maintain groups. |
| Purchasing licensed viewer | Can read supplier profiles. Price, draft and import writes and price-bearing views remain unavailable. |
| Purchasing plus Inventory read access | Article eligibility, IDs and purchase units resolve through Inventory. Missing Inventory activation or rights deny source-dependent queries/writes. Draft creation produces no stock movement. |
| Sales only | Customer profiles/groups and permitted native history resolve through narrow CRM identity with CRM/Finance disabled. Issued invoices retain pinned payment snapshots after Finance deactivation. |
| CRM plus Inventory | CRM addresses and contacts remain outside manufacturer search/detail/replacement. Manufacturer edits leave CRM rows intact. Full CRM permissions are evaluated independently. |
| Finance only | Authorized reader can list condition definitions and owner can manage active and historical definitions. Unauthorized and foreign access is refused. |
| Same workspace sibling, foreign project, anonymous and out-of-scope roles | Request scope and required module roles deny or hide the foreign object. Lists, counts and preferences were exercised in owning tests; database FORCE RLS and the real application roles enforce the persistence boundary. |

Tests use generated isolated credentials, including a signed Purchasing fixture for the actual entitlement resolver. The browser's in-process test entitlement applies only to its synthetic workspace. No production authorization or credentials were used.

## Integration, migration and priority work

- Re-fetched `origin/main` at `61a2e929`. No schema or owner-contract drift appeared since baseline. All sixteen added AP02 migrations applied locally. No AP01 migration contents changed.
- Upgraded the full baseline (88 migrations) on a dedicated PostgreSQL database populated with synthetic legacy records. [Preservation probe](../../../scripts/test-ap02-upgrade.ts) confirmed unchanged partner, manufacturer, company, address, contact and existing Sales offer snapshot. AP02 added a forward cascade correction for draft reference checks after detecting workspace teardown ordering in a real test. Historical references still restrict targeted deletes.
- Order issuance, ordinary and replacement receipt, outstanding-quantity cancellation and supplier return are verified locally. Non-stock acceptance, payable, credit and supplier transmission each need separately authorized contracts.
- Next attach authorized customer and supplier defaults and Finance-owned credit, tax, debtor/creditor and sensitive banking projections. Add AP03 price precedence, AP04 delivery configuration, AP05 partner metadata, and the AP06/AP07 source capabilities when their real contracts are available.
- CSV/XML price changes have durable staging, an exact owner decision and idempotent application. Supplier-stock observations and scheduled local API, SFTP and EDI fixture jobs are verified. Live transport and concrete partner formats remain open.
- Extend partner history with the remaining independently authorized source projections. Follow the production schema approval, CI, restore and live acceptance steps separately.

See [AP02.9](ap02-9-gesamtabnahme.md) for merge, deployment and rollback preparation. All changes are local commits. Production rollout requires separate approval.

## Historical quality gates before AP02.9

| Gate | Result |
| --- | --- |
| Plan source and catalog | All 15 extracted files match the downloaded ZIP byte-for-byte. The AP02 validator passed for 157 IDs and nine tasks. The ERP validator passed for the 598 canonical rows. |
| Repository framework and Python | Full framework validation passed with zero errors and warnings. Python unit suite passed 26 tests. Compose contract checks, the bounded secret pattern scan and dependency inventory check completed. |
| Application | `pnpm lint`, `pnpm typecheck` and `pnpm build` passed. The build used Node 24.18.0, installed lockfile dependencies and the regenerated Prisma client. |
| Targeted regression | 153 tests passed across 15 Vitest files covering the affected Inventory, CRM, Sales, Finance, Purchasing, access matrix, RLS, registry, settings and database guards. A further 35 web navigation and modular-route tests passed. |
| Browser | Six AP02 Chromium scenarios passed in one run against the synthetic API and PostgreSQL. An expanded Finance scenario also passed against the built app and verified creation of payment methods as well as terms. Purchasing supplier/source and price controls were additionally checked in the actual shell at mobile, breakpoint and desktop widths. The documented screenshots are English. German UI rendering and the wider unrelated repository browser suite were not part of this fixture run. |
| Forward migrations | The disposable AP02 upgrade DB reached 104 migrations. The historical AP01.7b probe, sourced draft, issued order and matching received stock remained intact. The two AP02.7 upgrades also preserved an approved staged package through the application migration. Real-role grant checks passed. |

### Full regression run

All four Vitest shards completed on the synthetic database. The run started during implementation and included differing snapshots of route registration, tables, grants and expectations. The recorded result is **8,742 passed, 13 failed, 9 skipped** across 780 files. Each of the 13 failing cases was covered by a passing focused rerun on the completed code. The failures involved the access fixture, Purchasing route registration, module and RLS inventories, test database guard, settings section and sidebar fixtures. This implementation-era run is historical. Local logs are in `.runtime/ap02/suite/`.

Before starting order approval and partial receipts, the full equivalent run on frozen commit `98e5e017` passed with **8,757 passed, 9 skipped and zero failures across 781 files**. The subsequent order/receipt implementation passed 127 focused Vitest tests, the two Chromium scenarios, the local 96-to-97 migration upgrade and the checks recorded in the [progress log](ap02-progress.md).


The AP02.6 continuation then passed 215 focused Vitest checks (one skipped) across backend, permission, Inventory, worker and web shell files. All four AP02 Purchasing Chromium scenarios passed together. Migrations 110–112, their least-privilege grants and the change to 100 migrations in the preserved synthetic upgrade database passed. The exact branch and fixture verification are recorded in [AP02.6](ap02-6-beschaffung.md) and the [progress log](ap02-progress.md).


AP02.7 added the six scoped method/path combinations for CSV price preparation, listing, decision, readback and application across five new paths. The combined Purchasing integration passed ten cases and six Chromium scenarios passed in one run. The two migrations were rehearsed in sequence on the historical synthetic database. See [AP02.7 evidence](ap02-7-lieferantendaten.md) for stale, replay, rollback, scoped price history and remaining transport work.

The supplier stock and scheduled-fetch continuation passed 160 focused tests across 17 files with one Inventory test skipped, plus four Chromium scenarios. The real Redis/BullMQ worker processed both encrypted local feed types with a transient retry. The browser covered freshness, saved observations and recovery of a queued run. The 102-to-104 upgrade preserved the existing records and a supplier zero report written between migrations. See the [AP02.7 package record](ap02-7-lieferantendaten.md) for reproduction and scope.

The XML and simulated transport continuation passed 215 focused tests across 18 files, with one pre-existing skip, plus two native Redis/BullMQ cases and six Chromium scenarios. The local XML contract shares the exact approval and application pipeline. The three simulated transports use encrypted local fixtures. There was no migration or change to the versioned machine API. Lint, TypeScript, the optimized build and framework and catalog checks passed. [AP02.7 evidence and scope](ap02-7-lieferantendaten.md).

The AP02.8 continuation passed 190 focused tests plus three native Logistics tests and seven access-matrix tests. Four Chromium scenarios covered the two new partner histories and existing Sales and CRM flows. Finance and Logistics independently guard their projections and their native detail links. The 25-event Logistics detail resolves a scoped original shipment, and the Finance view preserves correction states and separates currencies. See [AP02.8](ap02-8-partnerakte.md).

The AP02.8 turnover continuation verifies native booked net documents, separate currencies and linked reversals by posting date. The four dedicated PostgreSQL cases cover exact values and scope within a 220-test focused regression across 18 files. The five Chromium cases include the new turnover view and the existing Finance, Logistics, CRM and Sales histories. [Posted partner turnover and reproducible evidence](ap02-8-partnerakte.md#posted-partner-turnover).

The Contracts and Support continuation verified reader-filtered contract revisions and explicit Support links under independent source permissions. The focused run passed 231 tests. The dedicated Support release, erasure and workspace checks passed separately. All seven combined Chromium scenarios passed, with a final isolated Support rerun also covering rejected non-decimal ticket input. The [AP02.8 package](ap02-8-partnerakte.md) links the tests and screenshots.

The AP02.8 closeout passed 284 focused tests across 32 files and seven independent access-matrix tests. All ten Chromium scenarios passed together for the closeout layout. The subsequently expanded Purchasing browser case passed after a fixture date-filter correction and confirmed data is discarded on tab hide and refreshed after return. Native drilldowns, order reliability and prices, scoped tasks and appointments and redacted partner audit are documented in the [closeout evidence](ap02-8-partnerakte.md#closeout-source-and-rights-evidence).

## Native follow-up on the extended candidate

The continuation from `59c3b81f` closed 34 additional primary requirements across all four layers. That checkpoint recorded 63 fully verified, 38 mixed or intermediate and 56 missing primary requirements. All entries use the same 157-ID manifest. The 441 unrelated catalog entries match the prior worktree.

| Package | Fully verified | Extended result |
| --- | ---: | --- |
| AP02.1 | 15 / 27 | Canonical rename across four modules and all listed CRM contact fields. CRM address defaults are exercised. Document-address snapshots remain open. |
| AP02.2 | 6 / 23 | Native Sales customer date, legal form, industry and website, alongside previously verified groups. |
| AP02.3 | 4 / 11 | Supplier legal form, website, exact own-customer reference and validated group operation. |
| AP02.4 | 5 / 28 | Scoped Sales method, term and currency defaults with immutable offer revisions. Purchasing standard lead time resolves through the supplier/source relationship. |
| AP02.5 | 9 / 22 | Both authorized source workspaces, preference and exact SKU/label, source lead time and product URL. |
| AP02.6 | 7 / 7 | Stock-tracked procurement lifecycle. Financial posting and non-stock receipt authority remain documented separately. |
| AP02.7 | 2 / 9 | Approved local price application. Partner-specific mappings and real provider transports are pending. |
| AP02.8 | 15 / 30 | Existing authorized partner histories. AP05 note ownership and lifecycle and the remaining native provider projections are open. |

The populated upgrade from 104 to 108 migrations preserved old Sales/Purchasing profile IDs, versions, article preference, SKU and own-customer leading zeros and the historical offer JSON. Each new value stayed null on these legacy rows. All migration checksums and effective role grants passed. The generated API contains 904 paths and 1,113 operations. The two new Sales paths require Sales write access. Five Purchasing path schemas were extended. The byte-identical versioned machine API and every other path were compared against `59c3b81f`.

The database changes are additive. A compatible prior binary can leave the added data in place. Validate the exact rollback binary against the schema and grants first, and pause new offers/source writes if a binary cannot preserve their applied semantics. Preserve native documents, source versions and accounting history.

### Extended candidate verification

The application and test revision is `b9064a6efd3ae910558516c532e290bb5ef2b886`. Eleven Chromium scenarios passed in one run, using synthetic data. They cover CRM fields and addresses, Sales defaults into a persisted CHF offer, Purchasing profile and groups, Inventory sources and permissions, Purchase drafts and order overview, and Finance settings. Route and RLS matrices passed 33 tests. Lint, TypeScript, optimized local build, framework, ERP catalog, plan, Compose structure and secret pattern checks passed.

Eight Vitest shards ran against separate clean PostgreSQL databases with all 108 migrations and isolated Redis fixtures. The initial result was 8,880 passed, nine skipped and three failed across 796 suites. The three failures were in the same Matomo suite. Two exceeded 30 seconds. A following mock call assertion also failed. All 25 cases in that suite passed on a new database in 17.69 seconds. The complete affected shard then passed all 1,134 tests across its 99 suites on another clean database without concurrent shards. Taking the seven passing original shards and that replay gives 8,883 distinct passing tests and nine opt-in skips across 796 suites.

The nine opt-in skips cover two Inventory benchmarks and seven Customer Context n8n cases. Browser evidence is scoped to the listed scenarios. Logs are retained under `.runtime/ap02/native-closeout/`, with raw shard, Matomo retry, isolated shard replay and synthetic upgrade output in the corresponding run folders. This local checkpoint supplies no deployment or live supplier-provider acceptance.

## AP02.5 tier pricing and comparison checkpoint

The continuation from `32c0e396` verifies eight more primary requirements, including BEZ-007, BEZ-008, BEZ-009 and BEZ-018. AP02.5 now has 17 of 22 requirements verified in all four layers. That checkpoint recorded 71 fully verified, 35 mixed or intermediate and 51 missing across AP02. The 441 unrelated catalog rows remain unchanged.

The same Purchasing resolver drives immutable supplier tier prices, quantities, dated quotes and purchase drafts. The Inventory article compares active supplier sources by exact net total for the same base quantity and selected currency. It retains independent supplier stock authority and observation freshness. See the [package evidence](ap02-5-bezugsquellen.md#tier-prices-and-comparison) for the application, comparison and rollback contracts.

The populated local fixture upgraded from 108 to 109 migrations. It preserved the former exact flat price and source version, initialized the optional fields as null and passed app grants, forced RLS and all migration checksum checks. The generated OpenAPI and client add one Purchasing GET path and extend thirteen existing scoped path schemas. The versioned machine API is byte-identical.

The focused Vitest run passed 71 in seven suites covering price and stock workflows, order drafts, receipts and immutable snapshots, partner prices, supplier feeds and both access matrices. Five Chromium scenarios passed against the optimized local build. Lint, TypeScript, build, plan, ERP catalog and framework checks passed. Logs and browser screenshots are under `.runtime/ap02/tier-pricing/`. The relevant screenshot evidence is linked from the package record.

## AP02.5 packaging and price list checkpoint

The continuation from `f90905d8` verifies BEZ-010, LIE-021, LIE-022 and LIE-050. This historical checkpoint recorded 21 of 22 AP02.5 primary requirements verified in all four layers. Its AP02 totals were 75 fully verified, 33 mixed or intermediate and 49 missing. Dropshipping eligibility was still open at this checkpoint. The 441 unrelated catalog rows retain their prior status records.

Supplier-specific packaging uses exact Inventory ratios through price selection, order issue and receipts. Supplier price lists publish immutable editions through the native price ledger, and percentage discounts use the shared quote resolver. The [package report](ap02-5-bezugsquellen.md#packaging-price-lists-and-rebates) records precedence, rights, rollback and browser evidence.

The populated local fixture upgraded from 109 to 112 migrations, preserving the existing flat price, version and preferred-source relationship. Existing packaging remained unset, the new list tables were empty, and their app access is append-only under forced RLS. All migration checksums passed. Generated contracts add three authenticated Purchasing paths and extend seventeen Purchasing path schemas. The versioned machine API is byte-identical.

The focused Vitest run passed 101 cases across ten files, including Pricing, Packaging, Purchase drafts and receipts, Supplier feeds and both access matrices. Six Chromium scenarios ran together. They exercise source packaging defaults and exact ratios, successive price list editions, percentage tier input, order drafts, price comparison and existing source links. Lint, TypeScript, optimized local build, framework, ERP catalog and plan validation passed. Logs are retained under `.runtime/ap02/packaging-lists/`.

## AP02.5 dropshipping checkpoint

The continuation from `fb253e6a` verifies BEZ-014 across all four layers and closes **22 of 22** AP02.5 primary requirements locally. This historical checkpoint recorded **76 fully verified**, 35 mixed or intermediate and 46 missing across 157 AP02 primary requirements. LIE-030 and LIE-032 then covered the sourcing prerequisite. The [AP02.4 direct supplier fulfillment checkpoint](#ap024-direct-supplier-fulfillment-checkpoint) records the subsequent workflow. The 441 unrelated catalog rows retain their prior status records.

The [package record](ap02-5-bezugsquellen.md#dropshipping-source-eligibility) links the approval, source override and destination-filtered price comparison, the HTTP and browser cases, as well as native desktop and mobile evidence. The 103 focused Vitest cases ran across ten files. Six Chromium scenarios ran together with the [local browser fixture](ap02-browser-fixture.md#dropshipping-source-eligibility). The populated local upgrade fixture preserved historical data and checked disabled defaults, narrow grants and all 113 migration checksums. The generated web contract adds two authenticated operations and extends four Purchasing path schemas. The versioned machine contract is byte-identical.

Lint, TypeScript, the optimized application build, framework checks, the AP02 plan and ERP catalog validation passed. Local logs are under `.runtime/ap02/dropshipping/`.

## AP02.4 direct supplier fulfillment checkpoint

The continuation from `ad8b1626` verifies LIE-030 and LIE-032 across all four layers. This historical checkpoint recorded **78 fully verified**, 33 mixed or intermediate and 46 missing across 157 AP02 primary requirements. AP02.4 had seven of 28 primary requirements verified in all four layers. LIE-031 was pending at that checkpoint. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#direct-supplier-fulfillment) records the exact Sales, Purchasing and Logistics transitions, independent roles, protected ship-to data, no warehouse posting, and the no-provider manual supplier handoff. The authenticated web contract adds ten operations across nine paths and extends two Logistics history response schemas. The machine API is byte-identical.

The focused PostgreSQL runs passed 93 cases across ten suites. The migration rehearsal verified all 114 checksums and retained the previous price data and warehouse defaults. Seven Chromium scenarios passed together with the [isolated browser fixture](ap02-browser-fixture.md#direct-supplier-fulfillment). They cover the entire direct workflow and the related sourcing, Sales defaults, CRM Logistics history and warehouse receipt scenarios. Lint, TypeScript, the optimized build, the framework and both ERP planning checks passed.

### Full regression and registry correction

The eight-shard run on the implementation checkpoint `be4fe4ec` reported 8,915 passed, nine skipped and three failed tests. The two registry failures led to explicit ownership for the Logistics workflow and the existing Purchasing price-list tables, plus a test of the composed platform route registration in `56787c08`. The third failure was a Matomo timeout during the parallel run. The two affected shards ran again on separate fresh databases and Redis namespaces. Shard 4 passed 1,052 cases and shard 6 passed 1,153 cases. Combining the six initially green shards and the two complete replays gives **8,918 passing tests and nine opt-in skips across 801 suites**, with zero remaining failures. The generated knowledge evaluation file was retained with the isolated logs and restored in the worktree.

The corrected candidate passed lint, TypeScript, the optimized build and the complete framework check. Full logs and individual exit codes are in `.runtime/ap02/direct-fulfillment/full/`. Browser, API and migration evidence remains linked from the package record.

## AP02.4 supplier dropshipping fee checkpoint

The continuation from `05437bc9` verifies LIE-031 across all four layers. This historical checkpoint recorded **79 fully verified**, 33 mixed or intermediate and 45 missing across 157 AP02 primary requirements. AP02.4 had eight of 28 primary requirements verified in all four layers. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#supplier-dropshipping-fees) records the exact same-currency purchase calculation, owner-only configuration, stale-version review, immutable release and migration evidence. The authenticated web contract adds two operations on one supplier fee path and extends three direct purchase paths. The versioned machine API is byte-identical.

The focused Vitest run passed 75 cases across nine suites. The access and RLS matrices passed another 33 cases. Six Chromium scenarios covered the fee editor, stale review, exact released total, dispatch and tracking, and existing sourcing and warehouse receipts. The previous whole-repository run belongs to the direct fulfillment checkpoint above. The latest upgrade rehearsal preserved the existing source prices and supplier values, checked unset fee defaults and grants, and matched all 115 migration checksums.

Lint, TypeScript, the optimized build, framework alignment, the AP02 plan and ERP catalog validation passed.

## AP02.4 supplier minimum and surcharge checkpoint

The continuation from `bb7b3c5b` verifies LIE-023 and LIE-024 across all four layers. This historical checkpoint recorded **81 fully verified**, 33 mixed or intermediate and 43 missing across 157 AP02 primary requirements. AP02.4 had ten of 28 primary requirements verified in all four layers. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#supplier-minimum-order-value-and-surcharge) documents the distinction between the goods subtotal and order charges, the configured exception below the minimum, the warehouse and direct purchase previews, and the frozen same-currency totals. The authenticated web contract adds four operations on three paths and extends six existing purchase paths. The versioned machine API is byte-identical.

The focused Vitest run passed 110 cases across 12 suites. The access and RLS matrices passed another 33 cases. Seven Chromium scenarios passed together. They covered warehouse minimum holds, direct purchase previews, both frozen totals and existing source, receipt, cancellation and tracking flows. The direct HTTP case with mid-review source repricing passed as an additional focused rerun. The 115-to-116 upgrade retained its prior supplier and price data and verified the append-only warehouse order amount field.

Lint, TypeScript, the optimized build, framework alignment, the AP02 plan and ERP catalog validation passed.

## AP02.4 supplier freight checkpoint

The continuation from `69feb71b` verifies LIE-025 and LIE-026 across all four layers. This historical checkpoint recorded **83 fully verified**, 33 mixed or intermediate and 41 missing across 157 AP02 primary requirements. AP02.4 had twelve of 28 primary requirements verified in all four layers. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#supplier-freight-and-free-freight-threshold) documents the fixed same-currency charge, inclusive discounted goods threshold, warehouse and direct approvals, rights and frozen snapshots. The local upgrade applied migration 117, retained the earlier supplier and pricing data and verified every migration checksum. The authenticated web contract adds two operations on one supplier path and extends seven existing paths. The versioned machine API is byte-identical.

The scoped regression passed 118 tests across 13 files, and the access and RLS matrices passed 33. Eight Chromium scenarios passed in one run, with a ninth supplier-profile scenario in a separate run. The browser coverage includes the warehouse freight waiver at threshold, the frozen direct purchase amount, exact supplier edits, concurrent-change recovery and existing receipt, cancellation, dispatch and tracking flows. The whole-repository suite result belongs to the earlier direct fulfillment checkpoint. Current logs are under `.runtime/ap02/supplier-freight/`.

Lint, TypeScript, the optimized build, framework alignment, the AP02 plan and ERP catalog validation passed.

## AP02.4 supplier delivery days checkpoint

The continuation from `5a3dc255` verifies LIE-028 across all four layers. This historical checkpoint recorded **84 fully verified**, 33 mixed or intermediate and 40 missing across 157 AP02 primary requirements. AP02.4 had thirteen of 28 primary requirements verified in all four layers. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#supplier-delivery-days) documents the weekday semantics, permissions, warehouse exceptions and frozen approval record. Both local upgrade checks matched all 118 migration checksums. The native web contract adds two operations on one supplier path and extends four existing warehouse purchase paths. The versioned machine API is byte-identical.

The scoped regression passed 116 tests across 13 files, including Purchasing partner history and the existing direct workflow. The access and RLS matrices passed 33. The whole-repository suite result belongs to the earlier direct fulfillment checkpoint.

All 11 Chromium cases passed in one run on the final candidate. They cover localized schedule editing, an explicit exception with concurrent supplier changes, immutable order readback and the existing purchase, source and direct shipment flows. Local logs and screenshots are retained under `.runtime/ap02/supplier-delivery-days/`.

Lint, TypeScript, the optimized build, framework alignment, the AP02 plan and ERP catalog validation passed.

## AP02.4 default purchase currency checkpoint

The continuation from `dcc8df6b` verifies LIE-017 across all four layers. This historical checkpoint recorded **85 fully verified**, 32 mixed or intermediate and 40 missing across 157 AP02 primary requirements. AP02.4 had fourteen of 28 primary requirements verified in all four layers. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#default-purchase-currency) documents price resolution, permission boundaries, frozen currency and supplier version, and replay. Both local upgrade checks matched all 119 migration checksums. The native web contract changes five existing Purchasing paths. The versioned machine API is byte-identical.

The scoped regression passed 124 tests across 14 files, and the access and RLS matrices passed 33. The whole-repository suite result belongs to the earlier direct fulfillment checkpoint.

All 13 Chromium cases passed in one run on the final candidate. The cases cover supplier default editing, currency and price inheritance and override, stale policy, frozen draft readback and the existing purchase, source and direct shipment flows. Local logs and screenshots are retained under `.runtime/ap02/supplier-currency/`.

Lint, TypeScript, the optimized build, framework alignment, the AP02 plan and ERP catalog validation passed.

## AP02.4 default supplier payment term checkpoint

The continuation from `a845c788` verifies LIE-014 across all four layers. This historical checkpoint recorded **86 fully verified**, 31 mixed or intermediate and 40 missing across 157 AP02 primary requirements. AP02.4 had fifteen of 28 primary requirements verified in all four layers. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#default-supplier-payment-term) documents Finance definition ownership, date validity, authorization, supplier default precedence, order snapshots and replay. Both local upgrade checks matched all 120 migration checksums. The native web contract adds one supplier payment-term options path and extends seven existing Purchasing paths. The versioned machine API is byte-identical.

The scoped regression passed 125 tests across 14 files, and the access and RLS matrices passed 33. The whole-repository suite result belongs to the earlier direct fulfillment checkpoint.

All 17 Chromium cases passed in one run on the final candidate, including the supplier editor, warehouse draft and order, existing receipt and direct shipment flows, and native Finance and Sales regressions. Local logs and screenshots are retained under `.runtime/ap02/supplier-payment-term/`.

Lint, TypeScript, the optimized build, framework alignment, the AP02 plan and ERP catalog validation passed.

## AP02.4 default supplier payment method checkpoint

The continuation from `3551de2b` verifies LIE-016 across all four layers. At that checkpoint, the matrix recorded **87 fully verified**, 31 mixed or intermediate and 39 missing across 157 AP02 primary requirements. AP02.4 has sixteen of 28 primary requirements verified in all four layers. AP02.5 remains complete locally.

The [package record](ap02-4-konditionen.md#default-supplier-payment-method) documents the separate method and term settings, selection rights, commercial precedence, order snapshots and replay. Both local upgrade checks matched all 121 migration checksums. The native web contract adds one supplier payment-method options path and extends seven existing Purchasing paths. The versioned machine API is byte-identical.

The scoped regression passed 126 tests across 14 files, and the access and RLS matrices passed 33. The whole-repository suite result belongs to the earlier direct fulfillment checkpoint.

All 19 Chromium cases passed in one run on the final candidate, including the supplier editor, warehouse draft and order, existing receipt and direct shipment flows, and native Finance and Sales regressions. Local logs and screenshots are retained under `.runtime/ap02/supplier-payment-method/`.

Lint, TypeScript, the optimized build, framework alignment, the AP02 plan and ERP catalog validation passed.

## AP02 grouped implementation checkpoint

The continuation from `170cd6b6` verifies KUN-003, KUN-010, KUN-050, KUN-052, KUN-073 and LIE-057 across all four layers. That checkpoint recorded **93 fully verified**, 30 mixed and 34 missing across 157 primary IDs. AP02.5 and the stock-tracked AP02.6 primary criteria are verified locally. The [remaining implementation ledger](ap02-remaining.md) records all 64 open IDs and their source dependencies.

Sales now supports B2B/B2C defaults, archived-customer version gates, Sales employee assignment and optional international register fields. CRM supports separate conversation, customer-internal and supplier-internal notes under its native permissions with content redaction. Purchasing links an exact, approved supplier contract revision. Sales and Purchasing show the saved early-payment terms. Partner-wide archive and privacy policy, financial settlement and date-effective enforceable supplier terms retain partial coverage.

Both isolated databases reached 127 migrations. The upgrade probe checked every applied checksum and retained existing partner profiles, prices, Finance payment conditions, 15 warehouse drafts with 15 frozen lines and eight issued purchase orders in the AP02 test project. The new native API contract has four added paths with six operations, two existing Sales operations updated and 1,139 unchanged operations. The versioned machine API is byte-identical.

The scoped regression passed 160 tests across 19 files. The access and real PostgreSQL role and RLS matrices passed 33 tests across two files. Ten distinct Chromium cases passed across the candidate run and focused history rerun. The history test now selects the exact partner section in the shared fixture with multiple customer records. The group exercises supplier agreement link, reload and unlink, partner note separation and confirmed content removal, purchase drafts and frozen terms, Sales assignment and offer inheritance, and optional register edits. Logs are retained under `.runtime/ap02/residual/` and representative synthetic screenshots are tracked with the package evidence.

Lint, TypeScript, the optimized production build, framework alignment, AP02 plan validation and the ERP catalog checks passed. The checkpoint uses local synthetic data and native application permission tests.

## AP02 local closeout continuation

The continuation from `a49eb115` closes 11 additional primary IDs across all four layers. At that checkpoint, the matrix recorded **104 fully verified**, 20 mixed and 33 missing across 157 IDs. Supplier warehouse ordering addresses are frozen and verified in their local workflow. LIE-006 remains partial for billing and returns. Each of the 53 remaining IDs appears once in the [remaining implementation ledger](ap02-remaining.md).

Both isolated upgrade databases reached 130 SQL migrations with exact checksums. The probes compared previous counters, partner profiles, prices, payment conditions, 15 historic drafts with 15 lines, and eight issued purchase orders. Older profiles and drafts start with the new optional details unset. The new territory table requires the project and workspace scope for both the self-owned definition and its assigned profile. DELETE stays outside the application grant. Issued records retain their immutable references.

The local preview keeps supplier live protocols and outbound dispatch separate. Finance posting, privacy erasure, provider connectivity and commerce, service, pricing and logistics rules require their respective native source contracts and acceptance. The prepared number migration uses synthesized mappings. Real imported references require an operator-confirmed mapping to exact profiles.

The targeted regression passed 169 tests across 21 files. Ten Chromium cases passed in one run, including direct fulfillment, native customer and supplier numbering, customer territory archival, mixed partner audit, Sales document addresses and the issue-stable warehouse supplier context. The new web-facing contract adds 10 paths with 13 operations, updates 11 operations across nine existing paths and preserves 1,136 existing generated operations. The machine API document remains byte-identical.

The access and real PostgreSQL role and RLS matrices passed 33 tests across two files. Lint, TypeScript, the optimized production build, framework alignment, AP02 plan and ERP catalog validation passed. Logs are retained under `.runtime/ap02/finish/`, and representative synthetic screenshots are tracked with the package evidence.

## AP02 acceptance checkpoint

This continuation closes six more primary requirements from `b2d508b8`. At that checkpoint, the matrix recorded **110 fully verified**, 16 partial and 31 missing across 157 primary IDs, leaving 47 IDs open. Full AP02 functional acceptance remains open.

The local behavior covers canonical partner blocking at the native Sales and Purchasing commitment boundaries, independent Finance debtor and creditor references, inclusive supplier agreement dates and authorized issue snapshots, and addressed supplier returns. Supported local XML import and deterministic SKU/GTIN field mapping satisfy their original generic criteria.

Both isolated upgrade databases reached 133 migrations with exact checksums. The probes preserved previous supplier and customer profiles, existing Finance ledger records, Purchasing price, return, draft and order records, and earlier document references. New date and address snapshots remain nullable for existing entries. Finance party identifiers are granted for scoped read and insertion. The native application role cannot rewrite or delete an issued identifier.

The focused regression passed 231 cases across 25 files. Thirteen distinct Chromium cases passed across the affected business flows and the separately enabled supplier-import cases. The new web contract has two added paths and changes seven existing paths. The machine API document remains byte-identical. Lint, TypeScript, the production build, framework alignment, Compose/PVE structural release checks and the ERP catalog and AP02 plan validators passed. Evidence uses synthetic fixtures. Logs are retained under `.runtime/ap02/complete/`.

### Full repository regression on the acceptance candidate

Application and test candidate `c6a4441b` passed **8,960 tests, with zero failures and nine opt-in skips**, across 805 discovered suites in eight isolated Vitest shards. Each shard used a separate empty PostgreSQL database cloned from a 133-migration checksum-verified template and an isolated fixture Redis database. All eight exit codes were zero. The test-generated Knowledge evaluation result was archived with the logs, and the tracked baseline was restored.

| Shard | Passed | Skipped |
| --- | ---: | ---: |
| 1/8 | 1,635 | 1 |
| 2/8 | 1,051 | 0 |
| 3/8 | 1,153 | 0 |
| 4/8 | 1,063 | 0 |
| 5/8 | 1,097 | 7 |
| 6/8 | 1,091 | 0 |
| 7/8 | 962 | 1 |
| 8/8 | 908 | 0 |

The full-run logs and exit codes are in `.runtime/ap02/complete/full/`. This records local repository acceptance. The 47 remaining requirements still need the identified Finance, privacy, external supplier or module contracts and their end-to-end acceptance.

## AP02 independent local requirements checkpoint

The continuation from `6262a335` closes six additional primary requirements. The [current matrix](ap02-status-matrix.md) records **116 fully verified**, 13 partial and 28 missing across 157 primary IDs. KUN-047 now has native Sales coverage and remains partial for shared approved definitions and logistics usage. The [remaining ledger](ap02-remaining.md) lists all 41 outstanding IDs. This iteration uses existing module boundaries and synthetic fixtures.

The two isolated upgrade databases reached 137 migrations with exact checksums. Existing partner profiles, terms, Finance journal rows, supplier reports, order drafts, issued orders and returns retain their values. The new identifiers have restricted project role grants, the Sales offer details are append-only and the new purchasing terms support archival. Older records start without added settings. New Sales and Purchasing commitments keep their saved text and Finance term versions.

The focused regression passed 180 tests in 23 suites. The access and database role matrices passed 33 tests in two suites. All ten Chromium cases passed, covering both new and existing terms, tax record permissions, native dispatch details and direct fulfillment. The native contract and generated client agree for the eight new operations and eleven changed operations. The existing machine API contract is byte-identical. Logs are retained under `.runtime/ap02/standalone/`.

Lint, root and Web typechecks, the production build and the full framework check all passed. The source manifest and the 598-entry ERP catalog validate. The AP02 Markdown and JSON agree for all 628 layer states, and the 41 distinct open IDs match the ledger. The full repository regression above records the preceding application candidate. This checkpoint has its own focused regression, browser and upgrade evidence.

## AP02 production release review

The release review closed two authorization gaps. Inventory product safety restricts party lookup and pinned evidence to Inventory-audience addresses and contacts, including when a known CRM record ID is supplied. CRM refuses deletion of a canonical partner with populated protected tax identifiers. The tax update and partner deletion share the scoped project transaction lock. CRM owners can clear the protected identifiers before an otherwise eligible deletion.

The 11 Inventory product safety and regulatory tests and the 22 CRM/Finance tests passed on the release corrections. The 49 pending migrations and the reviewed PVE schema-input digest are unchanged. The production database advances from 88 to 137 migration entries. Once AP02 writes scoped CRM addresses or supplier dispatches, use a compatible forward correction. The old Inventory readers and replacement logic do not distinguish address audiences, and the old Logistics code does not recognize supplier dispatch as a separate fulfillment path.

Deploying AP02 code does not grant Purchasing. Its installation switch, entitlement, organization and project activation, and member permissions remain governed by [the module activation contract](../../MODULE_ACTIVATION.md).

On 2026-12-04 the release operator verified an encrypted backup from the running AP01.7b production release and restored it into a dedicated PostgreSQL instance without application workers. The production migration entry point advanced the restored copy from 88 to 137 checksum-matched migrations with no unresolved entries. All 264 original table fingerprints matched, including the 170 encrypted database file blobs. The 40 AP02 tables have forced RLS and separated application/authentication grants. The read-only production preflight independently matched the original journal and reported healthy database and worker readiness. These checks record release preparation and apply to the existing scope without activating new project entitlements.

The release regression covered 806 discovered suites in eight isolated Vitest groups. The accepted results contain 8,966 passing tests, nine opt-in skips and no remaining failures. Groups 1, 3, 5 and 7 ran against the corrected application source on fresh databases, including both groups affected by the authorization changes. Lint, TypeScript, the production build, framework alignment, Compose/PVE and ERP-catalog checks also passed. Local release logs are under `.runtime/ap02-release/`.
