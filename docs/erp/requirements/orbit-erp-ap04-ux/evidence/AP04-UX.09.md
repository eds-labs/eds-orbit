# AP04-UX.09 — Integrated acceptance and release assessment

AP04-UX.01 through .08 have local package acceptance. AP04-UX.09 is blocked
on the complete browser, repository and rollback acceptance. The feature
branch is `codex/ap04-ux-shipping`. The checked upstream commit at the
start of the implementation was `4064729dec68a64bb04ae7b36d14272a4c517e9e`.
The final upstream check returned `c78969b474df839c78250dce86e33e4c1fb0ff2e`.
Local integration commit `a92424ac` includes that AP PACK.04 checkpoint.
The AP PACK.04 source branch was inspected at `73324b56` and the parallel
AP08-WF.04 branch at `424e930e`. The ERP and ODS reference worktrees were
used for comparison. Their working files were preserved.

## Packages and remaining gaps

| Package | Result and implemented scope | Local commit |
| --- | --- | --- |
| .00 | Architecture and integration plan approved. | Planning |
| .01 | Carrier and account administration. Distinct test and manual accounts, validated Connections references and protection for active shipping methods. | `221bef62` |
| .02 | Manual, external, pickup and API fulfilment. Optional account, explicit carrier and warehouse, sender country and immutable method snapshots. | `71c73443` |
| .03 | Customer and internal price profiles, Finance currency scope, draft editing and dated revisions on the tariff engine. | `d7a8c677` |
| .04 | Composable tariff rules and read-only simulation with conflict, eligibility and missing input diagnostics. | `ca6a9469` |
| .05 | Finance currencies and native Sales tax preview, with traceable mixed-rate allocation and review states. | `ae4cb29d` |
| .06 | Freight agreements on native Sales snapshots, deliveries and allocations. Workflow and imported Commerce freight use the native review, amendment and invoice paths. | `7df398d7` |
| .07 | Scoped internal estimates, actual costs and packaging. Protected reports and comparable variance. | `14f5e1ba` |
| .08 | Shipping settings navigation, profile editing, reusable Studio layouts and protected cost dashboard. | `799f3471` |
| .09 | Added native invoice and correction acceptance with official KoSIT and PostgreSQL grant regression. Overall acceptance pending. | `refs/tags/ap04-ux/09` |

The order draft UI captures a confirmed parcel count and individual freight
price. Offer and released-order freight overrides use the native API
contracts. Dedicated editing controls in the offer and released-order
revision screens remain open. The project-scoped MCP shipment and eligibility
contracts remain the external MCP surface. The simulator and internal cost
reports use the ERP's authenticated HTTP interface.

The business reference is the freight agreement frozen in Sales. A confirmed
ancillary supply is allocated by discounted net goods value per supported tax
group. A gross agreement also uses the applicable tax factor to preserve the
agreed total. The first qualifying delivery carries the attributed group.
Native invoice allocations consume only the unbilled amount and corrections
retain the original tax evidence. Unsupported cases require review. The
XRechnung pilot tested here covers synthetic domestic German B2B in EUR,
including mixed 7% and 19% with freight and original-tax corrections. Actual
pack data can affect internal estimates. A customer agreement changes only
through a deliberate Sales amendment.

## Acceptance matrix

Package evidence remains valid for the specific covered scenarios. The
complete integration run across all surfaces requires a healthy fixture.

| Required scenario | Recorded evidence |
| --- | --- |
| 1 Manual shipping method without an account | .02 API and browser; native managed shipment prepared and handed over. |
| 2 API-linked method | .01 and .02 HTTP guards and synthetic carrier contract. |
| 3 Pickup | .02 carrier-free mode and native pickup regression. |
| 4 Flat freight | .03 tariff and .06 native freight regression. |
| 5 Weight-based freight | .03 and .04 tariff evaluator coverage. |
| 6 Goods-value bands | .03 and .04 tariff evaluator coverage. |
| 7 Free shipping threshold | .04 tariff evaluator coverage. |
| 8 Threshold and surcharge | .04 tests the waived base plus the island surcharge and discounts. |
| 9 Customer-dependent freight | .03 and .04 scoped rules. |
| 10 Channel-dependent freight | .03 bindings and .06 Commerce contract. |
| 11 Country and zone | .03 and .04 scoped tariff matching. |
| 12 Rule conflicts | .04 publish and evaluation conflicts. |
| 13 Future revisions | .03 PostgreSQL profile and revision validity coverage. |
| 14 Missing inputs | .04 diagnostics, including confirmed parcel count. |
| 15 Currency scope | .05 Finance selector and no-FX/missing-tariff coverage. |
| 16 Single tax group | .05 native tax and .06 single-rate legacy regression. |
| 17 Mixed tax groups | .09 native 7%/19% invoice plus correction accepted by official KoSIT. |
| 18 Rounding | .05 cent distribution, exact gross and unsupported round-trip review. |
| 19 Offer to order | .06 Sales contract and snapshot evidence. Complete browser replay pending. |
| 20 Order amendment | .06 native versioned amendment. Browser replay pending. |
| 21 Split delivery | .06 native delivery grouping and replay. |
| 22 Partial invoices | .06 native invoice drafts and open allocations. |
| 23 Credits and corrections | .09 original-tax quantity correction on goods and both freight positions. |
| 24 Commerce order import | .06 Commerce and WF.05 contract evidence; full combined browser replay pending. |
| 25 Packtisch | .06–.08 Pack contract and workflow tests including the AP PACK.04 upstream checkpoint. |
| 26 Workflow retries | .06 supported workflow and native delivery/invoice replay coverage. |
| 27 Concurrent invoicing | .06 native issue race returned one successful receipt and one conflict. |
| 28 Internal-cost rights | .07 owner and restricted roles with cross-project and publication checks. |
| 29 Tenant isolation | .01–.08 project tests; .09 classifies the three profile tables and checks immutable revision grants. |
| 30 Orbit Studio | .08 profile editor, table configuration and publish/restore in Chromium. |
| 31 Design system | .08 shipping surfaces in Chromium and WebKit with light/dark Axe. Full ODS release matrix pending. |
| 32 MCP | Existing project-scoped Commerce/Logistics contract retained; AP04 MCP permission replay part of the unfinished full run. |
| 33 Historical documents | Upgrade retained sampled pre-change invoice snapshot and PDF bytes. Legacy reader and source hashing checks in .02/.06. |
| 34 Database upgrade | Fresh branch schema passed. The baseline-fixture upgrade preserved values across the sampled rows. Post-upgrade idempotence and full migration ledger comparison pending. |
| 35 Rollback compatibility | Compatible reader checkpoint identified; boot and exercise against retained new data still pending. |

The native PostgreSQL test in `sales-shipping-readiness.integration.test.ts`
issued a EUR 248.60 gross invoice for two goods groups and two freight
positions. Finance posted the accounting handoff. The original-tax correction
was EUR 135.60 gross. Both UBL artifacts were reported valid by KoSIT
Validator 1.6.3 with rules v2026-08-31. The archived bytes matched each
artifact's hash. The invoice PDF header and hash matched the issued receipt,
and its bytes stayed identical after the correction and XML exports. The
whole browser document-output matrix still requires a successful fixture run.

## Migrations and interfaces

| Migration | Purpose |
| --- | --- |
| `202612300010_shipping_method_fulfilment` | Add dispatch, optional carrier/warehouse and customer fields. Backfill existing manual-carrier methods as external, technical accounts as API and pickup as pickup. |
| `202612300011_shipping_price_profiles` | Profile, revision and binding tables; additive links to tariff revisions, forced RLS and narrowly scoped grants. |
| `202612300012_shipment_internal_estimate` | Shipment tariff estimate and cost channel references. |
| `202612300013_shipment_actual_cost_basis` | Explicit actual-cost basis and immutability trigger. |
| `202612300014_shipment_cost_basis_grant` | Inspectable application-role grant for the protected cost basis. |

The internal ERP HTTP additions are the Logistics tariff profile, publication,
binding, currency and simulation routes, protected shipment cost routes,
and optional Sales freight terms and agreement projections. The public
Commerce and Desktop v1 OpenAPI files were compared byte-for-byte against
`c78969b4`. The comparison passed. The main sources are
`apps/api/src/modules/logistics/tariff-routes.ts`,
`apps/api/src/modules/logistics/shipment-cost-report.ts`,
`apps/api/src/modules/sales/order-drafts.ts`,
`apps/api/src/modules/sales/invoice-issuance.ts`,
`apps/api/src/modules/sales/xrechnung-source.ts`,
`apps/web/src/modules/logistics/shipping-price-profiles.tsx`,
`packages/module-contracts/src/erp-navigation.ts` and
`packages/studio/src/logistics-settings.ts`.

## Test environment and unresolved gates

The first run used the approved AP04.12 containers with a dedicated database
and a previously empty Redis logical database. The shared PostgreSQL
container's 1,250 MiB tmpfs filled during the repository suite. PostgreSQL
reported `No space left on device` while writing WAL during recovery and
exited. The dedicated Redis namespace was cleared. The existing PostgreSQL
container was left stopped after the crash. The state of its previous fixture
catalog could not be verified and existing container definitions, volumes
and images were preserved.

A second run used labelled PostgreSQL and Redis containers with separate
memory-backed data and no external network providers. The worktree schema
migrated successfully and the role check passed. The upgrade probe applied
all five shipping migrations to a database prepared at `c78969b4` and verified
equality of existing account, method, tariff revision and shipment snapshot
values plus offer, order, delivery, invoice and PDF values. A probe assertion
expected `manual` for a legacy manual-carrier account. The declared mapping
is `external`, which PostgreSQL returned as intended. The two rehearsal
databases were removed by the probe. A full corrected rerun could not finish.

Docker Desktop stopped during the independent Orbit Acceptance and ODS runs.
Its local log reported `No space left on device`. The standard Docker
recovery commands did not restore the daemon. Runs after loss of the database
are inconclusive; the database outages and pre-existing AP08 browser failures
are tracked separately. AP08 direct-order scenarios still use manual VAT
expectations in the automatic tax UI. The Chromium PDF response capture
returned empty bytes in that legacy test. Both issues had reproduced on
AP04-UX.05. No test threshold or test flag was changed to produce a pass.

Lint, TypeScript, ODS tokens, import boundaries, Compose contracts and the
repository secret-pattern scan passed. All 35 focused unit tests passed
with the official KoSIT validator configured, in addition to the native
mixed invoice and correction test.

The broad local equivalents of Orbit Acceptance and ODS release did not
complete. The last production build completed on .08. CI for this local
branch has no GitHub result. The blocked items are the full repository run,
the remaining Chromium/WebKit suite, both full ODS configurations,
MCP/Commerce end-to-end reruns, and the complete upgrade and rollback replay.
Runtime logs and container ownership records are in the worktree's ignored
`.runtime/ap04-ux` directory. Only explicitly labelled disposable resources
are eligible for cleanup once the Docker daemon is reachable. The cleanup
commands ran but could not contact the daemon. The resource labels are
`com.edslabs.orbit.test=ap04-ux-09-isolated` and
`com.edslabs.orbit.test=ap04-ux-09-ods`. All three containers used `--rm`.
The two service containers used tmpfs for data, and the ODS browser mounts
were read-only. The runner used pre-existing images. Verify final inventory
before another run on this host.

## Deployment and rollback gate

Main integration and deployment are on hold for complete local acceptance
and explicit release authorization. Recheck upstream, rerun the gates on
the updated exact commit and record the precise migration ledger, build and
backup/restore point. Rehearse a maintenance rollout with the five additive
migrations, verify projects, document bytes and protected access, and monitor
freight allocations, shipping mode and invoice errors in the first eligible
operations. Carrier calls and outbound mail require their own authorized
configuration.

For rollback after new data exists, retain the expanded schema and all
archived PDFs, XML, freight agreements and accounting allocations. The
minimum compatible code checkpoint to rehearse is local `a92424ac`. It
includes the application readers, invoice allocations, shipping mode and
upstream Packtisch schema. Quiesce writes before switching artifacts, compare
retained snapshots and prove existing invoices, corrections and shipments
remain accessible. A pre-shipping binary is insufficient after new writes.
No destructive down migration is part of the recovery plan.
