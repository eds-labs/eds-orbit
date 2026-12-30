# ERP rollout roadmap

The [requirements catalog](requirements/README.md) tracks work-package scope
and requirement-level implementation evidence. This roadmap records rollout
milestones for the Sales, Inventory, Dispatch, Finance and Commerce workflows.

| Milestone | Status and next gate |
| --- | --- |
| AP08-WF.01–08 | The [internal acceptance matrix](requirements/ap08-wf10-erp-acceptance.md) records the Sales-to-dispatch scenarios and the isolated Finance and document-output boundaries. |
| AP08-WF.10.1 | [Dispatch operations](requirements/ap08-wf10-1-dispatch-operations.md) provides project-scoped redistribution, durable batches and workflow continuation. |
| AP08-WF.10.2 | [Release acceptance](requirements/ap08-wf10-2-release-acceptance.md) records isolated concurrency, restart, browser, permissions, migration and restore checks. |
| AP08-WF.10.3 | The [live EDS-Labs DEMO pilot](requirements/ap08-wf10-3-eds-labs-pilot-extension.md) was closed on 2026-12-28. Tested triggers include reservation release, quantity reduction and cancellation. The evidence also covers partial and remaining deliveries, mixed batch and retry, and document output. |
| Activation in business projects | Awaiting explicit project-specific approval. Review the [activation proposal](requirements/ap08-wf10-3-production-activation.md). WF.05 stays in review pending its own approval. |
| AP06.00–06 | [Architecture and Orbit implementation](requirements/orbit-erp-ap06/AP06.00.md#repository-status) integrated into main with all Commerce flags off. [Integration and verification](requirements/orbit-erp-ap06/AP06.06.md#main-integration-and-release-boundary). |
| AP06 Studio and operator acceptance | AP06.09 provides configurable stock worklists and channel-wide reservation and conflict filters. The [AP06.09 acceptance evidence](requirements/orbit-erp-ap06/AP06.09.md#recorded-verification) tracks layout, permission and browser verification. |
| AP06.07, AP08.38 and AP08.39 | [Generic order import and native reservation handoff](requirements/orbit-erp-ap06/AP06.07.md) are integrated into main with Commerce flags off. Pilot channels retain manual WF.05 release. |
| AP06.08 | [Order follow-up](requirements/orbit-erp-ap06/AP06.08.md) is integrated into main with Commerce flags off. The remaining rollout gates are listed below. |
| AP04.12 and AP02.8 integration | Integrated on main through `51fed74c` after the [combined acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/52511103427) passed. Commerce remains disabled. |
| AP04.13 (BST-026) | The [ERP integration gate](requirements/erp-integration-gate-ap08-wf09.md) records acceptance of the native Sales reservation lifecycle with AP02.8 and AP04.12. The project expiry switch defaults to off. |
| AP06.09 | Orbit Production runs `abdffbed` as of 2026-12-29. The rollout applied 15 approved migrations, confirmed eight healthy services and verified that all eight Commerce flags were off. [Acceptance record](requirements/orbit-erp-ap06/AP06.09.md#recorded-verification) and [production rollout evidence](requirements/orbit-erp-ap06/AP06.09.md#production-rollout). |
| AP06.10.1–2 | [ERP API scale](requirements/orbit-erp-ap06/AP06.10.1.md) records the AP06.09 upgrade rehearsal from 228 to 238 migrations with AP PACK 01/01.G and v1 compatibility. The [connector acceptance matrix](requirements/orbit-erp-ap06/AP06.10.2.md) records synthetic scenarios, measured capacity and the remaining real-partner checks. Commerce remains disabled by default. |
| AP08-WF.09.1 | [Internal Commerce and ERP acceptance](requirements/ap08-wf09-1-internal-commerce-acceptance.md) completed locally with all 19 synthetic scenarios verified on the accepted AP06.10.1/2 main baseline, including managed-parcel replacement. |
| AP08-WF.09.2 and AP06.11–12 | External connector acceptance remains open. The pilot must verify platform counter identity, publication and closure evidence, reconciliation and representative load. [AP06 follow-up packages](requirements/orbit-erp-ap06/AP06.00.md#synchronization-and-remaining-packages). |
| AP PACK 01.G | [PR #238](https://github.com/eds-labs/eds-orbit/pull/238) reached main at `ac6b60c0` with `[skip cd]`. The [acceptance gate](requirements/ap-pack-01-g-acceptance.md) records the integration baseline and checks. |
| AP PACK 02 | [Connected station acceptance](requirements/ap-pack-02-acceptance.md) tracks the touch workflow, ERP and native verification, and separate pilot gates. |
| AP PACK 04 | [Development and acceptance evidence](requirements/ap-pack-04-acceptance.md) tracks parcel redistribution, packaging and native shipment binding. Pilot acceptance depends on the final AP PACK 03 contract. |
| AP DESKTOP 03 | [Installed Packtisch Beta](../desktop/desktop-distribution.md) and [isolated pilot acceptance](../desktop/packtisch-test-environment.md). Full trace capture, reviewed multi-parcel handover and physical device qualification have separate gates. |
| Desktop Packtisch and Print Agent | Device execution and physical printing follow the desktop roadmap. [ADR 0032](../adr/0032-warehouse-execution-boundary.md) |
| AP04-UX.00 | Architecture and integration plan approved. Independent shipping methods, customer shipping prices, tax allocation and internal costing are tracked as subsequent delivery steps. |
| AP04-UX.01 | **Local acceptance passed.** The scoped worktree is ready for final merge and deployment approval. See [local acceptance below](#ap04-ux01--carrier-and-account-configuration). |
| AP04-UX.02 | Independent shipping methods passed local acceptance. See the [package evidence](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.02.md) and [implementation status](requirements/orbit-erp-ap04-ux/STATUS.json). |
| AP04-UX.03 | Versioned customer and internal shipping price profiles passed local API and PostgreSQL acceptance. See the [package evidence](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.03.md). |
| AP04-UX.04 | Composable tariff rules and the read-only simulator passed local acceptance. See the [package evidence](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.04.md). |
| AP04-UX.05 | Finance currencies and the native freight tax preview passed local acceptance. See the [package evidence](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.05.md). |
| AP04-UX.06 | Sales freight agreements, native delivery and invoice allocation, Commerce intake and mixed VAT passed local package acceptance. AP04-UX.09 tracks the inherited AP08 browser failures. See the [package evidence](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.06.md). |
| AP04-UX.07 | Protected operational shipping estimates, actual costs and packaging evidence passed local acceptance. See the [package evidence](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.07.md). |
| AP04-UX.08 | Shipping settings, profile editing and Orbit Studio passed local browser acceptance. See the [package evidence](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.08.md). |
| AP04-UX.09 | **Final acceptance in progress.** The isolated service, new Sales screens, upgrade and rollback reader were verified on the previous baseline. Current main at `90259350` is integrated in the local candidate. The final regression matrix and release decision are pending. See the [integration report](requirements/orbit-erp-ap04-ux/evidence/AP04-UX.09.md) and [status](requirements/orbit-erp-ap04-ux/STATUS.json). |
| Live carrier services | Each live carrier requires its own provider and billing acceptance. |

## AP04-UX.01 — Carrier and account configuration

The implementation starts from main commit `4064729d` (AP PACK 03). The
existing carrier and account records, IDs, version guards and audit events
remain in use. Manual accounts accept an empty product list and require a
null connection. An active method protects the product code it references
from removal. The account edit form defaults to manual, keeps legacy codes
editable and displays technical connection choices only for test or live
configuration. Carrier logos use the existing private upload control.

The project route `GET …/finance/shipping/master/accounts/connection-options`
requires `logistics.settings`. It returns only IDs and labels of active
project-owned connections granted for the selected carrier, shipping purpose
and Logistics module, filtered by environment. Writes recheck the same
conditions. The account list continues to redact private references for
read-only access. The existing database constraint accepts the new account
value, and existing shipment snapshots use their current schema. A release
rollback build needs the updated account readers before empty arrays occur
in live records.

### Local acceptance on December 30, 2026

The approved AP04.12 test services hosted a disposable PostgreSQL 17 database
created from `template0` for this worktree and a separate, initially empty
Redis logical database with its own queue and publisher namespace. The
database ran pgvector 0.8.6. All 239 baseline migration checksums and the
least-privilege grant checks matched. The browser fixture used synthetic
records and test execution mode with external writes disabled.

| Verification | Local result |
| --- | --- |
| Account configuration and tenant isolation | The PostgreSQL cases verified a manual account with an empty product list, separation between manual and test/live data, the project-owned connection list, revoked and disabled connections, private reference redaction, the active-method product guard and version conflicts. The RLS suite verified project and workspace boundaries, scoped grants and module data protection. |
| Shipping and snapshot regression | Existing carrier fixtures, manual and pickup operations, tracking, PDF-label handover, returns, Commerce scope and Packtisch shipping readiness passed. A real browser handover captured a shipment method snapshot, rejected removal of the product used by the active method and read the identical snapshot after the account was updated. Sales order and confirmation regression cases passed. |
| PostgreSQL suites and route access | 145 distinct tests passed across 16 files, including all eight route matrix cases and 24 administration cases. The matrix and administration suites passed via the direct loopback connection to the same database. Two assertions in the earlier run through the local relay reported one Prisma `P1017` on the system-administration overview. The complete matrix passed on the direct rerun without application or expectation changes. |
| Full ERP browser acceptance | Eight tests passed across Chromium and WebKit. Each engine covered both shipping master cases, the tariff and Commerce-channel regression, and shipment operations through partial dispatch, actual costs and PDF return. The routes read and wrote the isolated ERP database. |
| ODS and accessibility | The real account forms passed the scoped axe checks at the English mobile and German dark desktop sizes in both browsers. Keyboard focus, the connection empty state and the German saved account were checked. The design inventory reported six existing findings in unchanged files and no finding attributable to this package. |
| Build, types and API contracts | The optimized build and repository lint passed. The TypeScript check also passed with the browser fixture changes. All 27 focused implementation and regression tests passed across seven files. Commerce v1 and Desktop v1 remain byte-identical to the base revision. |

The disposable PostgreSQL database was dropped and its Redis logical
database was emptied. The pre-existing PostgreSQL catalog, database roles,
Docker containers and Paperless services were verified after cleanup. The
acceptance created no Docker containers, images or volumes. Local evidence is
recorded in `.runtime/ap04-ux-01-real/`, including the integration run, the
successful direct permissions rerun, browser logs and the ODS report.

Merge and production rollout require separate approval. AP04-UX.02 owns the
remaining account and product requirements on shipping methods. Live carrier
booking has its own acceptance.

## AP06.07–08 rollout gates and pilot limits

| Open gate | Acceptance required |
| --- | --- |
| Orbit Studio | WF.09.1 verified the internal import layout, restored and published revisions, and permission loss with an actual imported order. The external pilot still needs representative connector workflows in DE and EN. |
| Independent connector pilot | Verify platform and channel identities, duplicate and out-of-order events, key rotation, lost responses, restart, delta and snapshot reconciliation, and AP06.06 publication and closure evidence. Exercise representative quantities and load on each authorized channel. |
| ERP operations | The WF.09.1 report records the completed internal release, reservation transfer, shipping, Finance and return acceptance, including managed-parcel replacements. Execute representative external pilot checks in WF.09.2. Real Packtisch and provider handling have their own acceptance. |
| Production release and activation | The AP06.09 production release passed its approved schema, backup and health checks with Commerce off. Complete the recovery rehearsal, feature-grant review and project-specific operational sign-off before enabling Commerce. [Production verification](requirements/orbit-erp-ap06/AP06.09.md#production-rollout). |

- AP06.07 supports manual WF.05 release through the delivery lane. Pickup goes to clarification. Customer matches without an approved external identity need operator confirmation. Commercial values outside native representation need review.
- AP08.39 can transfer one physical position per article or bundle component, with multiple lots or serialized units at that position. Incompatible, unreconciled or insufficient external evidence keeps stock bound to the existing authority. Native Sales owns changes after release.
- AP06.10 removes the baseline catalogue-wide stock, price and Lifecycle feed ceilings through bounded snapshot and projection paths. The 500-package guard per order and the separate method mapping guard remain. The measured synthetic envelope and remaining pilot checks are recorded in [AP06.10.1](requirements/orbit-erp-ap06/AP06.10.1.md).
- The API withholds shared parcels with ambiguous line ownership and requires native handover or verified carrier evidence before publishing tracking as shipped. Existing tracking rows are unverified until there is trusted evidence. Shipping quotes use the native customer charge and applicable tax rules. Logistics freight tariffs remain in the native shipment workflow.
- External financial facts need matching native Finance transactions before they are reconciled. Native Logistics confirmation is required for physical receipt and disposition. Return requests with ambiguous origins need an exact native parcel. Live carrier and payment provider adapters remain separate from this pilot.
- A connector key supports at most 20 scopes and 20 channel grants. The receipt and feed APIs require contiguous event sequences and can recover an expired cursor with a full snapshot.
- The existing v1 stock reservation response adds `native_bound` to `handoffStatus` after an authorized AP08.39 conversion. Strict response validators must accept the extra state before the pilot. AP06.08 also accepts omitted shipping or payment references if an active channel default exists. Explicit AP06.07 references still work.

The integration gate passed 155 ERP, Commerce, worker and RLS checks plus
seven access-matrix tests. Chromium EN and WebKit DE exercised import,
follow-up and Studio entry points and the disabled feature paths. The
generated OpenAPI and client reproduced byte for byte. Fresh installation,
upgrades from AP06.06 and AP06.07, and the AP04 and AP08 historical fixtures
verified migrations against their exact checksums. Build, type checks and
framework validation passed. Design report mode retained six existing findings
in Packtisch, Analytics and the shipping label view.

The main integration retains AP06.07 `2e44ac78` and AP06.08 `d2258ee6`
as separate commits over `4820db1d`. Every commit in the push carries
`[skip cd]`. That push recorded the AP06.07–08 source integration. The later
[AP06.09 production rollout](requirements/orbit-erp-ap06/AP06.09.md#production-rollout)
verified the combined release on Orbit Production with Commerce off.
