# AP02 local acceptance report

The local branch is `codex/orbit-erp-ap02`. The implementation baseline is `61a2e92982f4fe27347eab8d4c47479413c8332c`. The imported plan referenced AP01.4d `18a184d9`, which is an ancestor. This report records the local acceptance checkpoint. The [progress file](ap02-progress.md) links the individual package evidence, and the [four-layer matrix](ap02-status-matrix.md) records per-ID review.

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
| AP02.9 | Catalog matrix, API surface, license checks, synthetic upgrade, browser and release handoff. | API fixture `f9a68970`. See local Git history for this report. |

The matrix contains 157 rows. Twenty-nine rows have verification in all four layers, including seven AP02.6 requirements and fifteen AP02.8 requirements. The remaining rows include implemented, partially implemented and missing layers. The package reports record the distinct source contracts and remaining acceptance work. OpenAPI includes 76 added paths since the AP02 base. AP02.6 updated three existing Purchasing order contracts. AP02.7 added scoped import, stock and feed profile paths. AP02.8 added Finance, Logistics, Contracts and Support partner routes, followed by 12 closeout paths for CRM, Sales, Purchasing, Work and Collaboration. The versioned v1 API is unchanged.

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

## Local quality gates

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
