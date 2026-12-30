# AP04-UX.09 — Integrated acceptance and release assessment

AP04-UX.01 through .08 have local package acceptance. This report tracks
overall release readiness for `codex/ap04-ux-shipping`. The original
basis was `4064729dec68a64bb04ae7b36d14272a4c517e9e`.
The original integration included AP PACK.04 at `c78969b4` through
`a92424ac`. Main advanced to `90259350eab8c19bc9e03962a6f44564d49e477f`
during the follow-up. The updated Packtisch baseline entered the local
candidate at `e3d5441f`.

## Release recommendation

**GO for main integration after separate approval.** All local acceptance
gates passed on the candidate at `68630a34`.
The repository shards, five-migration upgrade, compatible rollback artifact,
isolated PostgreSQL backup and restore, WebKit freight and workflow scenarios
and all 65 ODS release cases passed. The pre-existing Studio picker overflow
was reproduced on unchanged main and corrected locally. The standard
Chromium run recorded 144 passes, 501 skips and 0 failures.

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
| .09 | Added native invoice and correction acceptance with official KoSIT and PostgreSQL grant regression. Overall local acceptance passed. | `refs/tags/ap04-ux/09` |

The native Sales offer, order draft and released-order revision surfaces
share the freight fields. Offer and revision previews use the native
calculation in a read-only transaction. Existing agreement projections,
manual pricing rights, and the optional revision approval hash
support commercial review. The project-scoped MCP shipment and eligibility
contracts remain the external MCP surface. The simulator and internal cost
reports use authenticated ERP HTTP routes.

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

Each row identifies its package-level evidence. The final candidate gates are recorded separately.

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
| 19 Offer to order | .06 native agreement evidence and Chromium WF.09.1 Commerce-to-Sales journey. The focused offer lifecycle and native PDF regressions passed on Chromium and WebKit. |
| 20 Order amendment | .06 native versioned amendment and .F2 live preview and save on Chromium and WebKit. |
| 21 Split delivery | .06 native delivery grouping and replay. |
| 22 Partial invoices | .06 native invoice drafts and open allocations. |
| 23 Credits and corrections | .09 original-tax quantity correction on goods and both freight positions. |
| 24 Commerce order import | .06 and three WF.09.1 scenarios per browser on Chromium and WebKit. |
| 25 Packtisch | .06–.08 Pack contract and workflow tests including the AP PACK.04 upstream checkpoint. |
| 26 Workflow retries | .06 supported workflow and native delivery/invoice replay coverage. |
| 27 Concurrent invoicing | .06 native issue race returned one successful receipt and one conflict. |
| 28 Internal-cost rights | .07 owner and restricted roles with cross-project and publication checks. |
| 29 Tenant isolation | .01–.08 project tests; .09 classifies the three profile tables and checks immutable revision grants. |
| 30 Orbit Studio | Unchanged main and the original candidate reproduced the same WebKit overflow. The local picker fix passed the profile manager, publication and mobile acceptance on Chromium and WebKit at 320 and 390 px. |
| 31 Design system | Scoped shipping and freight Axe cases passed. Candidate and main inventory report the same six inherited literal-size findings. The ODS release matrix passed 62 cases with Studio enabled and 3 with Studio disabled. |
| 32 MCP | AP04 Commerce and Logistics MCP integration covered by the repository and focused PostgreSQL suites. |
| 33 Historical documents | .F3 retained the legacy shipping, Commerce and accounting snapshots and original invoice PDF. |
| 34 Database upgrade | .F3 passed forward migration, unchanged historical values, RLS, idempotence and 245 identical ledger entries on fresh and upgraded databases. |
| 35 Rollback compatibility | .F4 and .F7 replayed archived document bytes on compatible application versions. The Packtisch rollback artifact also passed 20 native regressions. |

The native PostgreSQL test in `sales-shipping-readiness.integration.test.ts`
issued a EUR 248.60 gross invoice for two goods groups and two freight
positions. Finance posted the accounting handoff. The original-tax correction
was EUR 135.60 gross. Both UBL artifacts were reported valid by KoSIT
Validator 1.6.3 with rules v2026-08-31. The archived bytes matched each
artifact's hash. The invoice PDF header and hash matched the issued receipt,
and its bytes stayed identical after the correction and XML exports. The
full synthetic offer-to-invoice browser journey passed with four matching
native PDFs and four local Mail receipts on each browser. The XRechnung
and correction browser scenarios also passed.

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
`90259350`. Its regenerated runtime paths, components and security sections were also identical. The main sources are
`apps/api/src/modules/logistics/tariff-routes.ts`,
`apps/api/src/modules/logistics/shipment-cost-report.ts`,
`apps/api/src/modules/sales/order-drafts.ts`,
`apps/api/src/modules/sales/invoice-issuance.ts`,
`apps/api/src/modules/sales/xrechnung-source.ts`,
`apps/web/src/modules/logistics/shipping-price-profiles.tsx`,
`packages/module-contracts/src/erp-navigation.ts` and
`packages/studio/src/logistics-settings.ts`.

## Follow-up and release evidence

| Checkpoint | Record |
| --- | --- |
| .09.F1 | [Dedicated test infrastructure and outage diagnosis](AP04-UX.09.F1.md). |
| .09.F2 | [Offer and revision controls and focused Sales acceptance](AP04-UX.09.F2.md). |
| .09.F3 | [Fresh database and upgrade rehearsal](AP04-UX.09.F3.md). |
| .09.F4 | [Paused freight writes, same-data compatibility and rollback procedure](AP04-UX.09.F4.md). |
| .09.F5 | [Repository, native, browser and restore test results](AP04-UX.09.F5.md). |
| .09.F6 | [ODS inventory and Studio browser findings](AP04-UX.09.F6.md). |
| .09.F7 | [Packtisch main integration and public contract comparison](AP04-UX.09.F7.md). |

The first aggregate run on the original baseline stopped after the host
Docker disk filled. The recovered environment uses dedicated labelled
PostgreSQL and Redis containers and synthetic credentials and fixtures.
There is no GitHub CI result for the local candidate. Production activation
remains subject to a separate decision and the staged release procedure.

See the [architecture and release procedure](../architecture-and-release.md)
for migration, pilot activation and recovery, and the
[ERP operator guide](../operator-guide.md) for the GitBook draft.
