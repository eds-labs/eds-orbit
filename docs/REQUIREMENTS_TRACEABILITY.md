# Requirements traceability

## AP DESKTOP 01 Packtisch foundation

See [ADR 0032](adr/0032-warehouse-execution-boundary.md) for orchestration and
print ownership, [the foundation](desktop/packtisch-foundation.md) for the mock
and security contracts, and [the acceptance evidence](evidence/AP_DESKTOP_01.md)
for independent builds and platform coverage.

## ERP AP08-WF.10.1 dispatch operations

The [dispatch operations contract](erp/requirements/ap08-wf10-1-dispatch-operations.md)
traces released stock redistribution, durable order and delivery batches,
workflow preflight and dependency-driven continuation.

## ERP AP08-WF.10 acceptance

The [internal ERP acceptance matrix](erp/requirements/ap08-wf10-erp-acceptance.md)
traces scenarios A1–A7, automated evidence, role checks and release criteria.
It covers AP08-WF.01–08 with isolated fixtures.

## ERP order workflow acceptance (local)

The [six-step acceptance record](erp/requirements/sales-order-workflow-acceptance.md)
ties the native order flow to SAL-002, SAL-004–006, SAL-008, SAL-011, SAL-016,
SAL-019 and BST-026. Broader requirement status remains in the ERP catalog.

## ERP AP08-WF.08 document output (local)

The [document output contract](erp/requirements/ap08-wf08-document-output.md)
traces print routing, job evidence and Finance output controls to the shared
workflow actions, document sources, email outbox and local acceptance cases.

## ERP AP08-WF.07 workflow designer (local)

The [designer contract](erp/requirements/ap08-wf07-workflow-designer.md) traces
guided authoring, path validation, simulation, versioned run visualization
and template handoffs to the workflow schema, integration and browser checks.

## ERP AP08-WF.06 workflow engine (local)

The [workflow contract](erp/requirements/ap08-wf06-erp-workflows.md) traces
WF.06 trigger selection, existing booking commands, immutable execution
versions, operator approvals and external reconciliation to focused
integration, browser and schema rehearsals.

## ERP AP08-WF.04 shipment workflow (local)

The [shipment workflow contract](erp/requirements/ap08-wf04-shipment-workflow.md)
connects Sales delivery booking (SAL-005 and SAL-006) to Logistics parcel
allocation, carrier labels, tracking and batch actions. It records acceptance
checks, migration verification and the boundary for future consumers.

## ERP AP08-WF.05 order review (local)

The [order review contract](erp/requirements/ap08-wf05-order-review.md) connects
the SAL-019 Commerce intake, SAL-004 commercial release and BST-026 reservation
rules to a scoped review queue, rule simulation and auditable decisions.

## ERP AP08-WF.03 dispatch workspace (local)

The [dispatch workspace contract](erp/requirements/ap08-wf03-dispatch-workspace.md)
covers the operator entrypoint for SAL-005 and SAL-006, consumes the existing
BST-026 reservation contract, and hands booked delivery positions to the
existing Sales invoice draft and Logistics shipment workflows.

## ERP Sales workflow follow-ups (local)

| Scope | Implementation and evidence |
| --- | --- |
| ERP navigation and Administration | Pointer and keyboard resizing, browser persistence and Administration paths verified in Chromium. |
| Automatic Sales VAT | Project-scoped sender, recipient and catalog rate resolution with release-time route verification and existing invoice evidence gates. |
| Sales document references and shipping | Draft update validation and confirmation and delivery snapshots exercised against an isolated database. |

See the [workflow notes](erp/requirements/2026-12-21-sales-workflow-followups.md).

## ERP CSV data transfer (local)

| Requirement | Local CSV scope |
| --- | --- |
| AP05 / UX-010 | Shared ERP import and export with reusable field mappings, read-only validation, native and external identities, field changes in the preview and spreadsheet-safe output. The ODS workflow adds an ERP navigation entry and optional header-only AI suggestions for the selected dataset. |
| CF-022, ARC-005, ARC-013 | Dataset-specific field catalogs and module permissions. Scoped run receipts, exact replay and a mandatory recheck before mutation. AI suggestions use a scoped inspection receipt, approved headers, dataset-scoped outputs and the existing AI budget. |

See the [ERP CSV transfer guide](erp/ERP_CSV_DATA_TRANSFER.md) for dataset scope,
setup, and verification.

## ERP PR07.9 price management and VAT

| Scope | Implementation |
| --- | --- |
| Purchasing source, supplier net price and preference | Full and Quick Edit share existing source records and a Chromium round-trip regression. |
| Article list price and gross/net preview | Tax-class, country and date use the central rate resolver, with explicit manual previews. |
| International Sales VAT | Approved issuer, delivery route, IDs and evidence gate supported exemptions. Unsupported VAT cases surface review states. |
| Historical evidence | Project validity intervals and dated source metadata are distinct. Issued documents retain their snapshots. |

See the [implementation and acceptance notes](erp/Orbit_ERP_Preismanagement/PR/PR07_9_ACCEPTANCE.md).

## ERP country VAT and cross-border Sales (local)

| Requirement | Implementation and evidence |
| --- | --- |
| STD-009, ART-016 | Project tax classes, versioned country rates, official reference candidates and article selection. Coverage includes Chromium persistence and database permission and date tests. |
| Sales applied VAT | Offers and orders resolve the confirmed tax country and date on the server. Invoice issuance checks rate changes and evidence for the two cross-border exemptions. |

See the [country VAT and cross-border contract](erp/requirements/country-vat-and-cross-border-sales.md).

## ERP PR07.8 article pricing acceptance (local)

| Requirement | Implementation and evidence |
| --- | --- |
| Standard list identity, price formatting and VAT | The shared editor shows the standard once, pages additional lists separately and updates the derived amount through the native preview. Browser coverage includes two-decimal display and six-decimal persisted history. |
| Supplier terms and profitability | Both article surfaces use a single supplier workflow. The `TEST-PR078` browser fixture verifies two suppliers, preference changes, costs, native gross profits and margins. |
| Pricing and document boundary | Exact browser checks cover fixed and derived prices, the discount matrix, individual overrides, offer conversion, order drafting, purchase issue, role gates and independent project scopes. Existing regression suites cover Studio and variant inheritance. |

See the [PR07.8 acceptance results](erp/Orbit_ERP_Preismanagement/PR/PR07_8_ACCEPTANCE.md).

## ERP PR07.7 article pricing UX (local)

| Requirement | Implementation and evidence |
| --- | --- |
| Standard and customer-group prices, first setup | The shared article workspace resolves prices natively and reviews fixed revisions. A confirmed setup reuses the project and currency standard list. Coverage includes concurrent setup, configured VAT and group prices from Quick Edit and full details. |
| Supplier costs and profitability | Existing supplier sources, preferred selection and price revisions are available directly in the article. The purchase resolver contributes the preferred cost and the calculation service returns profit and margin. |
| Studio and ERP navigation | The standard rail prioritizes pricing. Existing layouts retain their placement. CRM hosts the cross-role business partner directory with stable favorite and route identifiers. |

See the [PR07.7 article pricing implementation](erp/Orbit_ERP_Preismanagement/PR/PR07_7_ARTICLE_PRICING.md).

## ERP PR07.6 workflow navigation (local)

| Requirement | Implementation and evidence |
| --- | --- |
| PR07.6 navigation and administration | The module contract defines the ordered bilingual ERP tree. Available article, supplier and customer workspaces use the new functional areas. Administration links to shared project and module configuration. |
| PR07.6 partner records | Role workspaces and CRM continue to reach the canonical partner record, its contacts, documents and history. |
| PR07.6 favorites, permissions and direct links | Stable target IDs preserve the scoped favorites. The server projects module eligibility before the UI renders destinations. The route resolver maps detail views and native pricing presets to their ERP entries. |

See the [PR07.6 acceptance and supported destinations](erp/requirements/navigation-dashboard-favorites.md#pr076-workflow-navigation).

## Studio layout title localization (local)

| Requirement | Local contract |
| --- | --- |
| CF-018, UX-006 | The form runtime and editor resolve delivered titles by locale for the same saved layout. Current custom titles remain fixed. Browser coverage includes published CRM and Inventory layouts, the mobile rail, language switching in the editor and draft continuity. |

See the [localization and compatibility rules](ORBIT_STUDIO.md#how-layout-titles-follow-the-interface-language).

## Studio layout updates (local)

| Requirement | Local contract |
| --- | --- |
| CF-018, UX-006, UX-015 | Studio can prepare an additive pricing update in the current project or profile draft. Browser checks cover project publication history, exact profile pins, role and user assignments, applied organization templates and private form rebase. |

See the [layout update workflow](ORBIT_STUDIO.md#how-to-update-a-published-layout).

## ERP PR07 Article pricing workflows and Studio acceptance (local)

| Requirements | Implemented behavior |
| --- | --- |
| CF-018, UX-006 | Unified article navigation, versioned updates to existing Studio layouts, and central localization of standard titles across the record runtime and editors. |
| PRE-004, PRE-009, PRE-017, UX-015 | Quick edit reviews and publishes simple fixed net Sales prices with native authorization and revisions. Advanced and scheduled prices retain their full editors. |
| BEZ-017, PRE-001, PRE-017 | Quick edit can link or register a supplier and publish an authorized source-price revision with its validity, reason and existing conditions. |

[PR07 browser acceptance](erp/Orbit_ERP_Preismanagement/PR/PR07_ACCEPTANCE.md)
links the repeatable tests and records the local release boundary.

## ERP PR06 Pricing across Studio, MCP and Commerce (local)

| Requirement | Local contract |
| --- | --- |
| PRE-001–009, PRE-017, CF-018, UX-006 | Authorized native price cells and pricing components in the Inventory table, full layout and Quick view. Versioned fixed-price editing remains bound to the native Sales revision. |
| PRE-023, UX-015, SAL-021 | Existing project and module roles apply to price data and commands. Pricing consent scopes and an exact ActionRequest govern the new MCP operations. |
| PRE-015, PRE-016 | Project API keys expose dated, currency-bound list metadata and anonymous quotes. The future Commerce channel authority is exercised using a fixture. |

See the [verified PR06 scope](erp/Orbit_ERP_Preismanagement/PR/PR06_ACCEPTANCE.md)
for test evidence and the remaining Commerce, Finance and historical data boundaries.

## ERP PR05 Central price management (local)

| Requirement | Implementation and evidence |
| --- | --- |
| PRE-007–009, PRE-014, PRE-021 | The Sales batch preview uses native revisions for amount, date and calculation changes, with review of floor and margin effects. The cost watch keeps its configured margin or markup, cost basis, currency, unit and rounding in the proposal evidence. |
| PRE-017, BEZ-017, LIE-042, UX-013 | Approved batches track scope, actor, reason, execution and references to retained native revisions. AP02 supplier edition approval remains available, and Purchasing source history remains separately readable. |
| PRE-022 | An opt-in watcher samples the authorized effective cost and stores one change proposal per observed transition. The PostgreSQL and browser checks cover the 40.00 → 50.00 to 62.50 scenario, plus denied access and unchanged native Sales revisions. The PostgreSQL check covers variants and published set components. |
| LIE-035, LIE-050, UX-010 | The two price workspaces support bounded versioned UTF-8 CSV with stable native identifiers and safe formula-like text. This evidence covers pricing interchange. |
| STD-011, UX-008, UX-015 | Central Sales and Purchasing views stage scoped price changes against pinned selections. The pricing workflow checks prepare, approval and publish rights, plus tenant isolation. The broader ERP-wide UX requirements retain separate tracking. |

See the [PR05 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR05_ACCEPTANCE.md)
for executed checks and limits.

## ERP PR04 Article pricing and calculation (local)

| Requirement | Implementation and evidence |
| --- | --- |
| PRE-001–004, PRE-017–018 | The article workspace combines native scoped price and cost projections, VAT context, dated revision history and base-unit amounts. |
| UX-006, UX-015 | The full article has one Studio section rail. The pricing browser flow verifies shared preview and calculation context. The Studio browser flow covers profile placement, direct links, layout recovery and module-scoped pricing access. |
| PRE-005–006, MER-015 | Retail reference values, floors and list prices use the native pricing rules and explicit child inheritance, own value or exclusion. |
| PRE-007–008, PRE-021 | The calculation separates net gross profit, margin, markup and contribution. A proposal with a reviewed native target and price terms can be published by an authorized user. |
| REL-005 | A set quotes each component from the selected Purchasing basis, using the effective native BOM. Missing components leave total cost unavailable. |

[Direct article pricing](erp/Orbit_ERP_Preismanagement/PR/PR04_ARTICLE_PRICE_ENTRY.md)
covers PRE-001, PRE-004–006, PRE-008–009, PRE-017 and BEZ-017 through native
Sales and Purchasing revisions and the existing module capabilities.

The [PR04 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR04_ACCEPTANCE.md)
links the pricing and permissions contracts to the database and browser checks.

## ERP PR03 Central Sales price resolution (local)

| Requirement | Implementation and evidence |
| --- | --- |
| PRE-009–012, KUN-033, KUN-035 | Existing priority and exact tier behavior extend to explicitly published, versioned list derivations. Direct target prices and exclusive assignments retain their existing policy. |
| PRE-013–014, KUN-034 | Dated campaigns and matrix conditions share the native priority order. Explicit zero and optional quantity stacking retain one eligible rule per layer. |
| PRE-015, PRE-016, PRE-018 | Currency and authorized Commerce channel are independent selectors. Sales previews expose a physical reference-unit amount when the required conversion exists. Commerce channel authority is covered by a scoped synthetic integration fixture. |
| PRE-017, PRE-023 | Publication pins exact revisions and is independently audited. Quote review and native offer and order draft writes share the same transaction-time check and preserve saved values through delivery and invoice. |

The [PR03 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR03_ACCEPTANCE.md)
links the pricing decision table, the scoped APIs and the upgrade and regression evidence.

## ERP PR02 Purchasing prices and cost basis (local)

| Requirement | Implementation and evidence |
| --- | --- |
| PRE-001, BEZ-002, BEZ-018 | The Purchasing resolver identifies the preferred and cheapest eligible quote independently at the same exact quantity, unit, date and currency. Manual confirmed cost uses its own audited revision. |
| PRE-002–003, LIE-045, LIE-047–048 | Accepted receipts retain the issued cost. Linked returns and posted replacements reconcile each cohort. The 365-day weighted projection uses retained quantities in the requested currency. |
| PRE-017, BEZ-016–017, LIE-021, LIE-050, LIE-054 | Native history filters by date, current status, unit and currency and preserves publication and price-list evidence. |
| BEZ-005–011, LIE-022 | Native quantity tiers, discounts, minimums and multiples are applied before ranking, with exact unit conversion and no automatic purchase selection. |
| LIE-024–026, LIE-031, REL-005 (partial) | Frozen per-order charges feed a separately identified allocation for eligible stock receipts. Direct fulfillment keeps its own fee and fulfillment evidence. Set calculation consumes cost data in PR04. |

The [PR02 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR02_ACCEPTANCE.md)
links the scoped contract, regression checks and compatibility evidence.

## ERP PR01 Sales price management (local)

| Requirement | Implementation and evidence |
| --- | --- |
| PRE-009, PRE-016 | The native Sales list is the target of an optional versioned derivation. Preview selects exact native fixed prices and tiers and checks scope, currency, unit, dated references and cycles. |
| PRE-010, KUN-032–033 | Native CRM grouping and native Sales list rules remain separate from versioned discount groups. The customer record shows group lists, own list assignments and its draft discount group. |
| PRE-011, PRE-012, PRE-014, KUN-034–035 | Native specific, tiered, dated and discount rules retain existing precedence. An individual zero-percent rule is explicit and suppresses the native quantity discount fallback. |
| PRE-017 | Formula, group, membership and matrix revisions retain the prior values and reasons under project and conditions access. |
| PRE-023 (partial) | Shared native fixed-price selection and exact draft preview. Native orders still store the operational decision. Resolution of draft-only rule types is covered by PR03. |

The [PR01 acceptance record](erp/Orbit_ERP_Preismanagement/PR/PR01_ACCEPTANCE.md)
links test cases, scope, limitations and the upgrade/rollback result.

## AP08-UX.26 Sales end-to-end acceptance (local)

| Requirement | Acceptance evidence |
| --- | --- |
| SAL-004, SAL-014 and SAL-017 | One linked browser-originated sale preserves reviewed terms and exact output through conversion, warehouse booking and issuance. Scoped API state and the test transport record the same invoice and document fingerprints. |
| UX-015 and UX-022 | Four Sales lists, Quick and Full views, follow-up links, work tabs, all affected Studio publications and native fallback are exercised in the acceptance matrix. |
| ARC-003 and ARC-005 | Access and RLS matrices, OAuth MCP scope, foreign organization reads and writes, and entitlement removal before Mail processing. |

See the [acceptance scenarios and evidence](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.26.md).

## AP08-UX.25 Document email composer (local)

| Requirement | Implementation evidence |
| --- | --- |
| SAL-017 | Shared composer and independent email dispatch history use the existing Sales intent, Email request and durable job. Exact PDF, reviewed payload and dispatch receipt remain linked. |
| SAL-004 and SAL-014 | The composer uses the concrete issued confirmation or other authorized document identity and the same PDF digest as preview and download. |
| UX-015, UX-022, ARC-003 and ARC-005 | Verified mailboxes, CRM-purpose contact suggestions, project-scoped templates and the existing module, role and worker checks. Studio-protected actions stay native. |

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.25.md).

## AP08-UX.24 PDF output and browser printing (local)

| Requirement | Implementation evidence |
| --- | --- |
| SAL-004 and SAL-017 | Orders select a concrete issued confirmation. The shared PDF view, download and browser print entry use its exact archive, as for issued invoices. Offers and deliveries render their stored snapshots. |
| UX-015, UX-022 and ARC-005 | Quick and full record actions share authorized Sales readers. The printable revision is pinned by fingerprint, while mail remains independently authorized and Studio publications retain the protected header actions. |
| SAL-014 | Revision, language, date when available, and business reference identify the document fetched from its scoped record. |

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.24.md).

## AP08-UX.23 Fulfillment to billing (local)

| Requirement | Implementation evidence |
| --- | --- |
| SAL-003, SAL-005 and SAL-006 | The shipment dialog and inline receipt show exact per-line units, warehouse information and remaining quantities. One explicit confirmation runs the existing preview and revision-bound booking, and an uncertain result reuses the booking request key. |
| SAL-008, SAL-009 and SAL-014 | Order, delivery and service proof entry points link existing invoice drafts and issued invoices through scoped source IDs. Delivery groups reuse the existing compatibility checks and exact source allocations. |
| UX-015, UX-022 and ARC-005 | The existing role and module guards apply to the Quick and full record actions, the invoice list filters and the separate PDF and Finance operations. |

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.23.md).

## AP08-UX.22 Offer, order and confirmation (local)

| Requirement | Implementation evidence |
| --- | --- |
| SAL-003 and SAL-014 | Exact accepted revision and commercial snapshot in the conversion review, existing one-order writer, scoped lost-response reconciliation and two-way source links. |
| SAL-004 and SAL-017 | Explicit issuance for the current released revision, opening the resulting archive, version-aware history and unchanged prior PDF bytes. |
| UX-015, UX-022, ARC-003 and ARC-005 | Shared Quick and full record actions, list return context, Studio publications and native fallback, existing role, module and tenant guards. |

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.22.md).

## AP08-UX.21 Unified Sales workspaces (local)

| Requirement | Implementation evidence |
| --- | --- |
| UX-001, UX-002, UX-003, UX-005 and UX-006 | Toolbar placement, Quick controls, direct full-record links and scoped resume state in the four Sales lists. |
| UX-015, UX-022, SAL-002 and SAL-004 | Native action groups keep the existing lifecycle decisions, Studio layout policy, drafts and confirmation history. |
| SAL-014 and ARC-005 | Delivery customer projection reads a scoped frozen source and preserves unverifiable history. |
| SAL-017 | Native Output and confirmation history controls reuse the existing archive and dispatch authority. |

See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.21.md).

## AP08-UX.20 Sales workflow and output baseline (local)

The [workflow and output matrix](erp/requirements/orbit-erp-ap08-ux/AP08-UX.20-contract.md)
traces the continuation to existing readers, writers, archive and dispatch paths,
Studio placement, authority and test evidence. The core AP08 requirement statuses
retain their existing delivery state.

## AP08-UX.19 stable Sales order draft references (local)

| Requirement | Implementation and verification |
| --- | --- |
| UX-003 and SAL-001 | Orders and customer history find the same draft by its short reference and legacy key. The Orders table presents the authorized draft number or official order reference through its existing column. |
| UX-005 and UX-006 | Native and published Studio layouts expose the same reference in Quick and full editors, review and work tabs. Technical details remain accessible through the native action. |
| SAL-002 and SAL-004 | First-save allocation and legacy backfill use a project and UTC-year sequence under RLS. Retry, concurrent writes, restricted roles, direct sale and explicit release keep the canonical order identity and native numbering. |

See the [acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.19.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.19-coverage.json).

## AP08-UX.18 compact Sales draft workspaces (local)

| Requirement | Implementation and verification |
| --- | --- |
| UX-006 and UX-007 | The standard full Order and Offer editors expose the common controls, save actions and one calculated summary above the positions. Matched 20- and 50-line fixtures verify the desktop space gain, phone editing and keyboard return from extended conditions. |
| UX-015, SAL-002 and SAL-003 | Dirty guards, version conflicts, scoped customer defaults and existing native release and reservation remain covered. Compatible Studio publications and Quick editors retain their registered placements and actions. |

See the [acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.18.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.18-coverage.json).

## AP08-UX.17 Orders filters and workspace context (local)

| Requirement | Implementation and verification |
| --- | --- |
| UX-003 | The native Orders filter bar applies the existing server search, status and work group across the authorized list. Browser acceptance covers counts, reset, favorites, personal views and a restricted role. |
| UX-005 and UX-006 | The position-first Quick pane restores selection, scroll and sorting after return. Standard full editors default to a collapsed context. Tests exercise keyboard section switching and published Studio navigation. |

See the [acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.17.md)
and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.17-coverage.json).

## AP08-UX.16 Sales workflow acceptance (local)

| Requirement | Implementation and verification |
| --- | --- |
| SAL-001, SAL-002, UX-003, UX-005 and UX-007 | Browser checks for article and customer intake, 20/50 positions, direct opening of writable orders and restoration of list context in the tested workflow. The same synthetic data is used for the interaction and viewport comparison. |
| SAL-003–006, SAL-008–010, SAL-014, UX-014, ARC-006 and ARC-011 | Journey checks for Offer and Order identity, explicit release, stock and financial actions, quantities, persisted source references, service proof and frozen commercial values. The settlement case records one full payment. |
| UX-015, UX-022, ARC-003 and ARC-005 | Two draft contexts, version conflicts, scoped permissions, module boundaries and the Studio standard, custom and fallback paths. See the [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.16-coverage.json) and [acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.16.md). |

## AP08-UX.15 shared offer and order editing (local)

| Requirement | Implementation and verification |
| --- | --- |
| UX-006, UX-007 and SAL-002 | Direct list opening for current writable offer drafts. Full and Quick share intake, keyboard editing and the guarded native save. Verified with the real Offers list, persisted revisions and the existing draft recovery flow. |
| UX-015, KUN-056 and ARC-006 | Authorized editing and explicit revision, release and acceptance preserve immutable offer versions. Studio uses compatible publications or the native standard with protected lifecycle actions. See the [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.15-coverage.json). |
| KUN-057, SAL-003 and SAL-014 | The accepted-offer conversion copies frozen commercial values, source line IDs and the accepted offer link. See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.15.md). |

## AP08-UX.14 fast order entry and keyboard editing (local)

| Requirement | Implementation and verification |
| --- | --- |
| UX-007 and SAL-002 | Direct lookup, explicit bulk insertion, keyboard-led row entry and correction, native units, available stock and server-calculated amounts. Verified with 10 sequential article selections and 20- and 50-line orders. |
| UX-006 and UX-015 | Full and Quick drafts share the registered line editor. Native authorization, validation and versioned saving apply to Ctrl/Cmd+S. See the [local evidence](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.14.md) and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.14-coverage.json). |

## AP08-UX.13 order defaults, pricing and commercial snapshots (local)

| Requirement | Implementation and verification |
| --- | --- |
| KUN-020–022 and KUN-036–039 | Authorized address and customer-condition suggestions, order-local overrides, frozen draft and release snapshots, and explicit default refresh. Covered by the AP08-UX.13 browser and Sales API tests. |
| SAL-002, SAL-003 and UX-015 | Shared versioned workspace, exact native amounts for explicit prices, and Sales role boundaries. See the [local evidence](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.13.md) and [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.13-coverage.json). |
| PRE-009–012, PRE-023 and KUN-033–035 | Native AP03 customer, group and tier selection, dated publication, exact amounts, authorization and frozen native order prices. Verified by `sales-order-pricing.integration.test.ts` and `ap08-ux13-pricing.spec.ts`. |

## AP08-UX.12 integrated order workspace (local)

| Requirement | Implementation and verification |
| --- | --- |
| UX-001, UX-002 and UX-003 | Existing table configuration and sorted, filtered list context are preserved when closing the full order workspace. Covered by the AP08-UX.12 browser suite. |
| UX-005 and UX-006 | Position-first Quick view and integrated draft and locked order workspaces. Compact responsive layouts keep the large draft grid independently scrollable. See the [local acceptance record](erp/requirements/orbit-erp-ap08-ux/evidence/AP08-UX.12.md). |
| UX-015 and UX-022 | Sales authorization, scoped locked records and module-gated native sections. Existing draft conflict handling, release and booking are covered by browser and PostgreSQL Sales regressions. |
| Studio compatibility | Stable Sales order component IDs, compatible publications and fallback to the integrated standard. See the [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.12-coverage.json). |

## AP08-UX.11 article and customer search (local)

| Requirement | Implementation and verification |
| --- | --- |
| Bounded native article and customer lookup | Inventory identity search, Sales customer search and contextual CRM creation. Real PostgreSQL verification in `sales-article-selection.integration.test.ts` and `access-matrix.integration.test.ts`. |
| Keyboard selection and persisted draft identities | Shared Sales search, optional stock-position lookup and native draft saves. Verified in `ap08-ux11-search.spec.ts`, with the existing position, offer and work-tab regressions. |
| Studio and access compatibility | The existing Sales customer field and line editor IDs retain standard, published, profile and native resolution. See the [Studio coverage](erp/requirements/orbit-erp-ap08-ux/studio-ap08-ux.11-coverage.json). |

## Orbit Studio 04 table designer (local, 2026-12-09)

| Requirement | Implementation / verification |
| --- | --- |
| UX-001 and UX-002 | Stable column IDs, visibility, alignment, order, width and pinning for the three reference tables. See `table.test.ts` and `orbit-studio-table-designer.spec.ts`. |
| UX-003 and CF-021 | Scoped personal views and defaults, declarative filters and existing native query adapters. See `orbit-studio-tables.integration.test.ts` and `orbit-studio-table-references.spec.ts`. |
| UX-015 | Studio entitlement and owning table authorization, tenant scope, and validated document projection. See `orbit-studio-tables.integration.test.ts`. |

See the [catalog and coverage](erp/requirements/orbit-studio-04-table-catalog.md) and [implementation record](plans/ORBIT_STUDIO_04.md).

## Orbit Studio 03 full article workspace (local, 2026-12-09)

| Requirement | Implementation / verification |
| --- | --- |
| CF-018 and UX-006 | All eligible Inventory article fields and panels are registered for the full view. The Studio structure shares the existing Inventory state and workspace controls. See `inventory-full.test.ts` and `orbit-studio-full.spec.ts`. |
| UX-015 | Inventory read and write authority continues to govern Studio runtime and record actions. Purchasing information requires the separate owning module and permission. See `orbit-studio.integration.test.ts` and the component coverage matrix. |
| ART-001–003, ART-005–007, ART-017 and ART-025 | The existing registry IDs and authoritative article draft remain in use. See `article-studio-fields.test.tsx`, the current Inventory master integration test and the AP03 audit. |

See the [article coverage audit](erp/requirements/orbit-studio-03-article-catalog.md) and [implementation record](plans/ORBIT_STUDIO_03.md).

## Orbit Studio 02 references (local, 2026-12-09)

| Requirement | Implementation / verification |
| --- | --- |
| CF-018 and UX-006 | Schema v2, persisted v1 compatibility, configurable Inventory and CRM contact detail trees and tabs. See `layout-v2.test.ts`, `orbit-studio.integration.test.ts` and `orbit-studio-advanced.spec.ts`. |
| UX-015 | Server scope and owner-module role checks, restricted condition sources and safe fallback. See `orbit-studio.integration.test.ts`. |
| KUN-023–027 | Existing contact draft and versioned API reused by the CRM Studio reference, including preferred-channel validation and error navigation. See `orbit-studio-crm.spec.ts`. |

## Orbit Studio 01 reference (local, 2026-12-09)

| Requirement | Implementation / verification |
| --- | --- |
| CF-018 Inventory slice and UX-006 record workspace | `packages/studio/src/inventory.ts`, `article-studio-fields.tsx`, canonical layout validation and Orbit runtime renderer |
| ART-001–003, ART-005–007, ART-017 and ART-025 | Eight code-owned field bindings to the existing article draft and Inventory write contract |
| UX-015 reference permissions and cross-project layout isolation | Studio platform permissions, source module authorization, scoped revision store, forced RLS, Studio integration suite |

See the [Studio verification and manual acceptance guide](ORBIT_STUDIO.md#focused-local-verification).

## ERP AP04.01 warehouse structure and stable positions

| Requirement IDs | Contract and evidence |
| --- | --- |
| BST-012–014, LAG-001–008 | Inventory warehouses and hierarchical locations, project-scoped identities and access, article/warehouse defaults, compatible position binding and backfill. |
| LAG-009–012, LAG-014 | Capacity metadata, occupied-position counts, sales and reservation settings, and article-specific location ranks. Load utilization depends on AP04.08a. Sales and reservation enforcement belongs to AP04.02, and native picking uses AP04.04. |

The [implementation and acceptance record](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.01_IMPLEMENTATION.md)
links the per-requirement matrix and PostgreSQL, API and browser evidence.

## ERP AP04.02 stock, holds, reservations and movement history

| Requirement IDs | Contract and evidence |
| --- | --- |
| BST-001–004, BST-026 | Signed inventory balances, eligible free stock, atomic standalone reservation and block movements, and expiry isolated from Sales commitments. |
| BST-022 | Scoped ledger browsing and compensating references for holds and return inspections. |
| BST-016, BST-025 | Verified physical no-oversell bound and local publishable stock. Sales backorder configuration and channel publication retain their owning contracts. |

The [AP04.02 implementation and test evidence](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.02_IMPLEMENTATION.md) records local
upgrade, permission, scheduling, AP01/AP02/AP08 and browser checks.

## ERP AP04.06 lots, serials, expiry and rotation

| Requirement IDs | Contract and evidence |
| --- | --- |
| BST-018–019 | Scoped lot and serial identity, signed trace balances against the existing journal, and exact Sales allocation and Inventory return origin. Continuation for legacy-positive stock and trace-free native receipt contracts is gated. |
| BST-020, LAG-013 | Project-local expiry date, physically retained expired quantity and deterministic FIFO/FEFO selection for trace-aware movements. |

The [AP04.06 implementation and acceptance record](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.06_IMPLEMENTATION.md) includes the
migration, RLS, owner integrations, and local Studio/browser evidence.

## ERP AP04.04 stock movements and pick lists

- LAG-015 covers a manual standard warehouse receipt to an explicit
  position. The optional Purchasing reference awaits an owner contract.
- LAG-016 covers standalone withdrawals and exact location and trace
  history with native Sales delivery handling definitive stock issue.
- LAG-021 covers reservation-bound and printable picks for complete and
  partial deliveries, including frozen set components, with replayable
  pick confirmation and protected order progress.

[AP04.04 implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.04_IMPLEMENTATION.md)

## ERP AP04.05 transfers and corrections

- BST-006 covers physical project transit and the distinct position balances.
- LAG-017 covers direct and staged transfers, scoped journal pairs, partial
  receipts and tracked lineage.
- LAG-018 covers reasoned, previewed corrections and additive journal
  evidence. Scheduled count approval follows in AP04.07.

[AP04.05 implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.05_IMPLEMENTATION.md)

## ERP AP04.03 replenishment and coverage

- BST-005 covers assigned normal and replacement inbound with separate undated
  and unassigned quantities.
- BST-007–011 cover minimum, reorder, maximum, safety and order lot settings.
- BST-015 covers unique open replenishment references and native draft adoption.
- BST-024 covers free-stock coverage based on gross posted Sales and separate
  physical returns, with explicit no-sales and unavailable states.

[AP04.03 implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.03_IMPLEMENTATION.md)

## ERP AP04.07 stock counts and valuation readiness

- BST-021 remains blocked on Finance/AP03 approval of the valuation method,
  cost evidence, time/currency rules and return treatment.
- BST-023 covers immutable count rounds, approvals and native correction links.
- LAG-019 covers scheduled counts and a frozen position and trace snapshot.
- LAG-020 covers manually planned cycle counts, reassignment and recount.

[AP04.07 implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.07_IMPLEMENTATION.md)

## ERP AP04.08a article logistics and shipping classes

- LOG-001–013 and LOG-016 cover article and package data, variant overrides,
  canonical units and GTINs, and fail-closed manual shipment assessment.
- LOG-014 captures the separate-shipping flag. Operational splitting and
  validation are tracked in AP04.10.
- STD-012 establishes the shared Logistics class vocabulary. Positive
  carrier and method eligibility is tracked in AP04.08c and AP04.09.

[AP04.08a implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.08a_IMPLEMENTATION.md)

## ERP AP04.08b packaging master and material

- VER-001–008 cover scoped packaging identity, archive, dimensions,
  tare, payload and cost evidence.
- VER-009 covers optional native Inventory consumption and authorized
  recovery. VER-010 and VER-011 cover service compatibility and
  conservative recommendations for a known single package.
- LOG-015 covers scoped article/unit preferences and explicit selection.

[AP04.08b implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.08b_IMPLEMENTATION.md)

## ERP AP04.08c shipping providers, accounts and methods

- VSD-001–004 and VSD-006–010 cover the native carrier and account
  registry, isolated environments, safe links and sender profiles.
- VSA-001–005, VSA-008–010, VSA-012 and VSA-016 cover configured
  methods, manual/pickup handoff, PDF labels and preferred packaging.
- VSD-005, VSA-007 and VSA-011 track approval for a real carrier,
  applying a Sales shipping tax amount, and opted-in shipment mail.

[AP04.08c implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.08c_IMPLEMENTATION.md)

## ERP AP04.09 shipping rules and tariff decision

- VSR-001–008 and VSR-011 use native destination, measured parcel,
  authorized customer group and frozen physical and financial context.
- VSR-012–013 cover eligibility, clear rate ranking, priority conflicts
  and immutable evidence.
- VSR-009 applies the native safety veto. Positive special carrier
  eligibility still requires the approved VSD-005 capability.

[AP04.09 implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.09_IMPLEMENTATION.md)

## ERP AP04.10 shipments, tracking and return labels

- VSA-006 covers immutable exact minor-unit fees on native shipments,
  with the currency carried through the operational views.
- VSA-013 and VSA-015 cover the explicit fixture PDF workflow and
  origin-bound manual return labels. Live generation remains blocked
  on the approved carrier contract and execution policy.
- LOG-014 closes the AP04.08a operational validation boundary for
  full and partial parcel lines and frozen set components.

[AP04.10 implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.10_IMPLEMENTATION.md)

## ERP AP04.11 warehouse and shipping workspaces

AP04.11 assigns no new catalog IDs. Acceptance links the existing native
commands from purchase receipt through shipments, return inspection, stock
transfer and count. It also covers permission-aware ERP and Studio routes.
[AP04.11 implementation and verification](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.11_IMPLEMENTATION.md)

## ERP AP04.12 local Commerce boundary and MCP contracts

BST-017, VSA-014 and VSR-010 retain their AP06 blockers. The local boundary
provides versioned Inventory availability and native shipment eligibility
with explicit unsupported channel states. The MCP acceptance covers
restricted data projections and an owner-approved native stock block.
[AP04.12 verification and AP06 handoff draft](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.12_IMPLEMENTATION.md)

## ERP AP04.F warehouse execution and device architecture

LAG-022 through LAG-027 remain deferred. The ADR defines wave orchestration,
pack and serial attestation, station identity, mobile observation replay and
the local print job boundary. The owner source recheck identifies future
acceptance without claiming runtime delivery.
[AP04.F design evidence](erp/EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.F_IMPLEMENTATION.md)

## Inventory article workspace (local, 2026-12-01)

| Requirement | Implementation / verification |
| --- | --- |
| Stable article identity and preserved stock, movement, Sales and Logistics references | `202612010006_inventory_article_workspace`, `scripts/test-inventory-migration.ts`, Sales and shipping integration suites |
| Scoped list search, ordering, pagination, quantities and distinct category facets | `inventory/article-list.ts`, `inventory-articles.integration.test.ts` |
| Session-scoped personal layouts and separate Inventory activation | `inventory/article-preferences.ts`, access matrix and enabled Inventory integration fixtures |
| Versioned drafts, category assignments and exactly-once movement recovery | `inventory/article-drafts.ts`, `inventory/article-booking.ts`, `inventory-articles.spec.ts` |
| Accessible responsive layout in the Orbit shell | `platform/ui/record-workspace.tsx`, Inventory browser suite and [validation evidence](evidence/INVENTORY_ARTICLE_WORKSPACE_VALIDATION.md) |

## Modular Architecture V2 (local, 2026-12-01)

| Requirement | Implementation / verification |
| --- | --- |
| One authoritative catalog, implemented/planned distinction, acyclic required dependencies | `packages/module-contracts/src/catalog.ts`, `catalog.test.ts`, module-registry/contributions tests, source boundary check |
| Exact data ownership; Platform imports no business internals | Server manifests + platform declaration; `module-registry.test.ts`, `rls-matrix.integration.test.ts`, `scripts/boundaries.json` |
| Finance split; no duplicate partner/item master | CRM/Sales/Inventory/Logistics/Contracts/Customer Portal contracts; `sales-operations.integration.test.ts`, finance master-data and customer-shipping suites |
| Services without Inventory/Finance, immutable exactly-once invoice/credit posting | `sales-operations.integration.test.ts` independent-service and replay/hash-conflict cases; `FinanceDocumentHandoff` constraints |
| Work split and HR privacy; no duplicated attendance | `modular-work.integration.test.ts`, existing personnel/operations/time suites; optional attendance contribution |
| Independent org/project activation, no implicit dependency purchase | `module-activation.integration.test.ts`, `license-management.integration.test.ts` |
| Signed trial/term/perpetual evidence, grace/offline/revocation/renewal | `license-evidence.unit.test.ts`, `module-licensing.unit.test.ts`, `license-management.integration.test.ts` |
| Finite user/resource quotas and concurrent admission | `member-limits.integration.test.ts`, `organization-limits.integration.test.ts`, existing SEO limits |
| Direct HTTP/MCP/agents/webhooks/workers cannot bypass entitlement | `module-enforcement.integration.test.ts`, MCP gateway/registry, public API, principal, webhook, queue-dispatch and paid/index batch revocation suites |
| Source role never elevates a foreign module | `module-scope.unit.test.ts`; fresh-actor contracts in Finance/Inventory/CRM/Work; Quality/Collaboration negative cross-role fixtures; cached-role downgrade and Contracts reviewer regressions |
| Lifecycle retains records and permits bounded recovery only | finance recovery + customer shipping reconciliation integration, Work Assets deactivate/reactivate fixture |
| Tenant separation and old roles survive migration | `modular-migration.integration.test.ts`, RLS/access matrix, restricted immutable-record grants, CP07 migration-profile |
| Canonical routes, legacy bookmarks, activation-aware navigation, responsive administration | `modular-routes.test.tsx`, `modular-work.spec.ts`, `sales-operations.spec.ts`, `work-collaboration.spec.ts` |
| Future Commerce remains separate; EOP #40–46 not implemented | Catalog future definitions, ADR0030, MODULE_CATALOG scope table |
| Additive rollout and non-destructive rollback | Five 20261201 migrations; MODULE_MIGRATION preflight and old-image nullability restriction |

See the [consolidated validation report](evidence/MODULAR_ARCHITECTURE_V2_VALIDATION.md)
for exact executions, failures corrected, skipped provider fixtures and outstanding production
gates. Test names are traceability, not substitutes for recorded results.


## EOP #37 customer/shipping acceptance (deployed technical pilot)

| Requirement | Verification |
| --- | --- |
| #22: replay the same synthetic shop message concurrently; exactly one order and one reservation, including a repeat after delivery. #28 remains deferred. | `customer-shipping.integration.test.ts` |
| #31: persist intent, lose the response after provider booking, reconstruct the adapter from its durable ledger and recover one label/file; unknown lookup never authorizes a new booking. | `customer-shipping.integration.test.ts`, `customer-shipping.spec.ts` |
| #31: delivery-position quantity limits, second package, deduplicated/stale tracking, one visible notification per forward status. | `customer-shipping.integration.test.ts` |
| #23 selected return path: retain the original package, reverse label and physical-receipt stock movement exactly once. | `customer-shipping.integration.test.ts`, native return creation in `customer-shipping.spec.ts` |
| #25: two customer companies, explicit released document versions, current offer acceptance, external accounts without internal memberships, forwarded links denied. | Both customer-shipping suites |
| #25: revoke one document in an open session, deny same-cookie and forwarded downloads; member revocation clears remaining access; revoke during slow storage IO. | Both customer-shipping suites |
| Tenant/module isolation, immutable grant bindings, single-use/expired/revoked invitations. | Domain suite, access matrix, RLS matrix, queue dispatch |

[Validation and remaining provider/repair scope](evidence/CUSTOMER_SHIPPING_VALIDATION.md).
No shop adapter, external commerce API or real carrier booking is claimed.
The subsequent authorized migration, activation and read-only production checks
are recorded in [EOP #37 deployment](deployment/EOP_37.md).

## EOP #36 sales and internal operations (deployed technical pilot)

| Requirement | Verification |
| --- | --- |
| #13/#22: accepted quantity five, delivered/invoiced quantity three, outstanding two; repeated issuance yields one receivable; concurrent last-unit reservation has one winner. | `sales-operations.integration.test.ts`, `sales-operations.spec.ts` |
| #13: selected owner-approved issuer fields, reproducible PDF after address change, same Finance/document balance after payment and credit; EUR/B2B and USD/B2C at 19%. | `sales-operations.integration.test.ts` |
| #21: night shift, break, 450→480 minute correction, eight-hour schedule, DST offsets, independent HR permissions and separate project-time records. | `sales-operations.integration.test.ts`, browser correction decision |
| #26: released document revision, manually confirmed replacement deadline, old reminder superseded, reader restrictions. | `sales-operations.integration.test.ts` |
| #27: ten-seat capacity under concurrency, returned seat, immutable period draft once per contract/period, effective terms, delayed duplicate payment without entitlement changes. | `sales-operations.integration.test.ts` |
| #29: inventory issue/transfer/return, cutoff holder, duplicate/event race and maintenance reminder. | `sales-operations.integration.test.ts`, browser issue/return/history |
| #30: fixed instruction/document revision, one Work task per failed step, separate implementation/effectiveness evidence and scoped export. | `sales-operations.integration.test.ts`, browser failed inspection/export |
| New records retain tenant isolation, restricted grants and effective module roles. | Domain integration fixtures, RLS matrix, access matrix, queue dispatch |

Production rollout, additive migration, live RLS/grants and authenticated read-only
checks are recorded in [EOP #36 deployment](deployment/EOP_36.md).

Legal invoice formats, jurisdictional tax and working-time rules, native invoice email,
HR calendar projection and barcode scanning remain outside this bounded pilot;
see [scope and limitations](SALES_OPERATIONS_PILOT.md).

## Project company data (local)

| Requirement | Verification |
| --- | --- |
| Project owners can create, edit and clear encrypted company data. The overview is masked and concurrent saves cannot overwrite each other. | `company-data.integration.test.ts` |
| The server rejects non-owner and cross-project access; storage is project-scoped and audit events carry metadata only. | `company-data.integration.test.ts`, access matrix, RLS matrix |
| The settings center exposes the section only to owners and keeps values isolated as the active project changes. | `sections/project.test.tsx`, `company-data.spec.ts` |

## SEO Core and Google Search Console (local)

| Requirement | Verification |
| --- | --- |
| A project owner can enable or disable SEO independently of Marketing, project members use their effective SEO role, and denied organizations cannot read or write SEO. | `seo-core.integration.test.ts`, access matrix |
| Multiple websites, provider-specific mappings and per-project website limits preserve tenant isolation and handle concurrent writes. | `seo-core.integration.test.ts`, RLS matrix |
| Google Search Console uses owner-bound OAuth with PKCE, an encrypted credential and a read-only scope. | SEO provider tests |
| The Orbit Assistant, configured agents and MCP share bounded SEO reads, with explicit OAuth consent for MCP. | SEO tool tests, MCP gateway and OAuth consent suites |
| The SEO view and integration work in the responsive project shell. | `seo.spec.ts` |

## Personal project dashboard (local)

| Requirement | Verification |
| --- | --- |
| Personal layouts are isolated by organization, project and member. Concurrent saves cannot silently overwrite each other. | `home-layout.integration.test.ts`, access matrix, RLS matrix |
| Existing cards are offered by default. Module manifests can add optional widgets and enforce their own visibility. | `home-layout.test.tsx`, `home-widgets.spec.ts` |
| The dashboard supports mouse, touch and keyboard, and retains placements across device and project changes. | `home-widgets.spec.ts` |
| The original project home and layout route behavior are available with the flag off. | Flag-off browser smoke and `home-layout.integration.test.ts` |

## Content Hub and SEO publishing (ADR 0029, proposed; plan [plans/CONTENT_HUB.md](plans/CONTENT_HUB.md); 2026-11-14, docs only)

Planned requirements and the work packages that will cover them. Nothing is implemented; the evidence column is filled when a package is built.

| ID | Requirement | Planned packages | Local evidence | Result |
| --- | --- | --- | --- | --- |
| CH-R1 | Articles are created, edited, versioned, archived and published in Orbit with drafts separate from published content | CH1.6, CH1.8, CH1.10 | – | PLANNED |
| CH-R2 | Structured rich text, categories, tags, authors, media with alt texts, languages and SEO metadata | CH1.5, CH1.7, CH1.8, CH1.9, CH1.14 | – | PLANNED |
| CH-R3 | Publishing and updates go through the existing approval system (owner or content editor, never a mandate), including scheduled publication | CH1.10 | – | PLANNED |
| CH-R4 | Versioned public delivery API and management API with OpenAPI, API keys with granular scopes, rate limits, pagination, caching and idempotency | CH1.1, CH1.2, CH1.12, CH1.13 | – | PLANNED |
| CH-R5 | Signed webhooks with retries for website revalidation or rebuilds | CH1.3, CH1.11 | – | PLANNED |
| CH-R6 | Project and organization isolation for all content, keys and webhooks | CH1.1, CH1.3, CH1.6, CH1.18 | – | PLANNED |
| CH-R7 | Agents use the module through a contract and MCP without coupling it to Marketing | CH1.15, CH1.16 | – | PLANNED |
| CH-R8 | Websites render Orbit articles under their own domain without new commits and keep serving existing articles when Orbit is unreachable | CH2.0 to CH2.6 | – | PLANNED |
| CH-R9 | Extension points for later CMS connectors without rebuilding the module | CH1.10, CH1.11 | – | PLANNED |
| CH-R10 | AI SEO workflow with research, editorial calendar, fact-bound generation, review, approval, scheduled publication and measurement | CH4.1 to CH4.11 | – | PLANNED |

## AI image labelling "KI erstellt" (ADR 0028; 2026-11-13, branch `claude/ai-image-labeling`; delivered to `main` 6063c147; flag `on` in production since 2026-11-13, not live-accepted)

API tests under `apps/api/tests/`, engine tests next to the code in `packages/creative/src/`. Results are the controller's full run on the final head (see `IMPLEMENTATION_STATUS.md`).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| AIL-1 | Central post-processing service for AI images | `packages/creative/src/ai-label.ts`, `apps/api/src/platform/provenance/image-provenance.ts` | `ai-label.test.ts`, `image-provenance.integration.test.ts` | PASS_TEST |
| AIL-2 | Exact text "KI erstellt" on new AI marketing images, applied after all layout and crop steps | `creative/persist.ts`, `agents/specialists/visual.ts`, `brand/render-asset.ts`, `brand/ai-labels.ts` | `marketing-ai-labels.integration.test.ts`, `assignment-banners.integration.test.ts`, `ai-label-e2e.integration.test.ts` | PASS_TEST |
| AIL-3 | Discreet bottom-right label, automatic contrast, safety margin, logos and protected layers untouched | `ai-label.ts` (`aiLabelBox`, `chooseColours`) | `ai-label.test.ts` (contrast cases, avoid boxes byte-identical, safe insets), banner and rendition logo-region comparisons | PASS_TEST |
| AIL-4 | No double label on repeated processing | `applyAiLabel` (XMP / `knownLabel`), `ensureLabeledAsset`, `composableAsset`, upload label detection | `ai-label.test.ts`, `marketing-ai-labels`, `marketing-upload-provenance`, `ai-label-e2e` (re-run step) | PASS_TEST |
| AIL-5 | Central origin record: generated, substantially AI-modified, unchanged upload | `ImageProvenance` migration `202611130001_image_provenance` | `image-provenance`, `rls-matrix.integration.test.ts` | PASS_TEST |
| AIL-6 | No label for unchanged uploads or standard edits | `recordOriginalUpload`, Social `provenanceBeforeIngest` | `social-ai-label`, `marketing-upload-provenance` | PASS_TEST |
| AIL-7 | Machine-readable provenance checked, preserved, added | XMP write/read, C2PA detection, `carriedProvenanceXmp`, `prepareSocialImage({carryProvenance})` | `ai-label.test.ts`, `social-image.test.ts`, `ai-label-e2e` (C2PA manifest kept) | PASS_TEST (C2PA not re-signed, see limitations) |
| AIL-8 | Approvals, brand rules and logos unchanged | labelling only at asset creation; flag-off byte identity | `marketing-ai-labels` (flag off), `social-ai-label` (flag off), full suite | PASS_TEST |
| AIL-9 | Label enforced on all export and publishing paths; missing or broken label blocks | preflight, `exportAssetContent({publish})`, Postiz verification, Social `validateVariant` and `deliverPublication` | `marketing-ai-labels`, `social-ai-label`, `ai-label-e2e` negative cases | PASS_TEST |
| AIL-10 | Existing media not changed retroactively | no rewrite path; legacy AI images blocked | `ai-label-e2e` legacy cases | PASS_TEST (older Social library media not recognisable, open decision) |
| AIL-11 | PNG, JPEG, WebP × square, vertical, horizontal | `ai-label.test.ts` matrix | 9 combinations plus downscale/JPEG/WebP survival | PASS_TEST |
| AIL-12 | End-to-end: agent generates → origin recognised → label → media library → Social uses labelled version → export keeps it | whole chain | `ai-label-e2e.integration.test.ts` | PASS_TEST |

## System & Administration V2, row 5.4: one settings surface, old pages and rollout flag removed (ADR 0027; 2026-11-13, branch `claude/settings-center-row-5-4`; delivered to `main` on 2026-11-13, not live-accepted)

Plan [plans/SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) section 10 ("Row 5.4 as built"), implementation plan [superpowers/plans/2026-11-12-settings-center-row-5-4.md](superpowers/plans/2026-11-12-settings-center-row-5-4.md). API tests are under `apps/api/tests/`, web unit tests next to their code under `apps/web/src/`, browser tests under `apps/web/tests/`. Results are the implementers' and reviewers' runs on the branch; the controller's verification of the whole suites and the browser runs is pending, so no row is final acceptance.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| 5.4-1 | An old settings address never renders an old page: it forwards to its center section, waits, shows "Not available" with a link to the start page, or shows an error with "Try again"; an address that is no old address is left alone; the fallback to the first open area stays; a system administrator who is not an owner lands on the organization's system page (P54-D3, P54-D4) | `platform/settings-center/redirects.ts`, `platform/shell/former-address.tsx`, `platform/shell/redirect-screen.ts`, `components/orbit.tsx` | `redirects.test.tsx` (every row of the table, failed, closed, owner, system administrator, `none`), `former-address.test.tsx`, `redirect-screen.test.tsx`, `settings-center-on.spec.ts` (foreign project, failed capabilities request with "Try again", invitee on the organization address) | PASS_TEST (local implementer and reviewer runs; controller verification pending) |
| 5.4-2 | The old page shells are removed and nothing is lost: the panels the center mounts stay; the three shell-only pieces have rulings; the route table still recognises every old address | `components/management.tsx`, `components/ai-settings.tsx`, `components/project-administration.tsx`, `platform/administration/admin-area.tsx`, `modules/registry.ts`, `platform/shell/settings-nav.tsx` | `platform/shell/removed-pages.test.tsx`, whole web unit suite (196 files, 2019 tests, implementer run at the last commit), web build, whole-branch review ("nothing lost") | PASS_TEST (local implementer and reviewer runs; controller verification pending) |
| 5.4-3 | The web's own links name the center section and agree with the redirect table; a link that starts with `/manage/` is passed unchanged | `platform/shell/{shell-context,shell-links,attention-list}`, `platform/settings-center/admin-places.ts`, `lib/exception-text.ts`, assistant, account, Drive, Support, Marketing and Finance link sites | `shell-links.test.tsx`, `home.test.tsx`, `system.test.tsx`, `account-links.test.tsx`, `assistant/links.test.tsx`, `budget-notice.test.tsx`, `drive-page.test.tsx`, `agents.test.tsx` | PASS_TEST (local implementer and reviewer runs; controller verification pending) |
| 5.4-4 | The API sends center addresses (P54-D7); every address is in the fixture and resolves to an existing section; the Drive callback names the Drive section; stored links keep resolving | `platform/management/links.ts`, `modules/social/links.ts`, `server.ts`, signals, attention items, notifications, assistant tools, run operations | `center-links.test.ts`, `fixtures/center-links.json`, `api-links.test.tsx`, `drive-callback`, `proactive-signals`, `attention-marketing`, `finance-tools`, `proactive-delivery` integration tests; access and RLS matrices unchanged | PASS_TEST (local implementer and reviewer runs; controller verification pending) |
| 5.4-5 | The flag `ORBIT_SETTINGS_CENTER` is removed; the center is unconditional; `/api/management/*` is always registered and each route authenticates and authorizes on its own (401 without a session); `/api/me` keeps the constant `settingsCenter: "on"` for one release (R54-5) | `packages/config/src/index.ts`, `server.ts`, `platform/management/{capabilities,routes}.ts`, `.env.example`, both compose files, `scripts/check-coolify-compose.mjs` | `management-capabilities`, `management-ai`, `management-integrations`, `administration` integration tests (no `stage`, 401 without a session, the constant), `access-matrix` and `rls-matrix`, both compose checks, `pnpm api:generate` (no diff) | PASS_TEST (local implementer and reviewer runs; controller verification pending) |
| 5.4-6 | Texts that name an old settings place name the center's path instead, and stay that way | `scripts/place-words-scan.ts`, the changed sentences listed in the status entry, in `apps/api` and `apps/web` | `platform/settings-center/place-words.test.tsx`, `center-links.test.ts` (tree scans and their self-tests) | PASS_TEST (wording review by Mario pending) |
| 5.4-7 | The browser suite has one settings surface and CI one browser job; old addresses are walked as rows of the redirect walk | `apps/web/tests/{settings-center-on,settings-center,settings-center-ai,navigation,workspace,administration}.spec.ts`, `settings-center-helpers.ts`, `.github/workflows/orbit-ci.yml` | implementer runs before the last fix rounds (`settings-center-on.spec.ts` 13 passed, 2 skipped twice; the other changed specs without failures; module specs skip on their own gates); the CI job has not run | PASS_TEST (local; controller verification pending) |

Not proven in a browser by the implementers: the Drive return scenarios after their last fix, the order of the center's section list and history behaviour. Not delivered, not deployed, not live-accepted.

## System & Administration V2, phase 5: flag `on`, module sections, public access (ADR 0027; 2026-11-12, branch `claude/settings-center-phase-5`; delivered to `main`; flag `on` in production since 2026-11-12, not live-accepted)

Plan [plans/SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) sections 5.3 and 10, implementation plan [superpowers/plans/2026-11-12-settings-center-phase-5.md](superpowers/plans/2026-11-12-settings-center-phase-5.md). API tests are under `apps/api/tests/`, web unit tests next to their code under `apps/web/src/`, browser tests in `apps/web/tests/settings-center-on.spec.ts` and the specs adapted for `on`. The result column reports the local implementer runs; the controller's verification is in `IMPLEMENTATION_STATUS.md`.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| WP 5.1 | Module settings sections carry their own description and search words; the adapter uses them; ids, uniqueness and both texts are validated in tests over the real registry (not at runtime); no declared access floor (P5-D6); an integration section may depend on an installation feature (P5-R4) | `platform/settings-center/registry.ts` (`adaptModuleSections`; `validateModuleSections` is a test-time check, run over the real registry by `sections/project.test.tsx`, not a runtime check, and it does not check that an id's first segment is the section's module), `platform/shell/routes.ts` (`moduleSettings`, `moduleIntegrations`), `platform/shell/types.ts`, the settings contributions of Finance, Issues, Marketing, Support, Webmail and Work | `registry.test.tsx` (descriptions, keywords, `validateModuleSections`), `sections/project.test.tsx` (the real registry's sections are valid and each has its own description), `shell/routes.test.tsx` (`moduleSettings`, the feature filter), `marketing/marketing-navigation.test.tsx`, `marketing/editorial-plan.test.tsx` | PASS_TEST |
| WP 5.2 | With `on`, the Social accounts page and the Knowledge GitHub tab show state and a link, no editor; the Social page forwards an OAuth result; Support and Finance say where mailboxes are managed (every flag state) | `modules/social/accounts-page.tsx`, `modules/social/accounts.tsx`, `modules/social/manifest.tsx`, `modules/knowledge/github-page.tsx`, `modules/knowledge/workspace.tsx`, `modules/knowledge/manifest.tsx`, `platform/settings-center/integrations/scopes.tsx`, `modules/support/settings.tsx`, `modules/finance/settings.tsx` | `social/accounts-page.test.tsx`, `social/accounts.test.tsx`, `social/social.test.tsx`, `knowledge/workspace.test.tsx`, `integrations/scopes.test.tsx`, `support/mailbox-note.test.tsx`, `finance/settings.test.tsx` (the sentence names Connections; Finance's hint no longer repeats it) | PASS_TEST (not proven in a browser, see below) |
| WP 5.3 | With `on`, every old settings address lands on its center section; the member's capabilities decide the landing (fallback, old page stays); no loop, one history entry; navigation, user menu and links point to the center; nothing changes with `off` or `preview` | `platform/settings-center/redirects.ts` (`mapOldAddress`, `oldAddressTarget`, `centerLink`, `redirectModuleShown`, `shownFromStates`, `locationToDecide`), `components/orbit.tsx`, `platform/shell/{shell-links,nav-groups,types,routes}.ts`, `platform/shell/{user-menu,attention-list,shell-context}.tsx`, `lib/api.ts` (`errorPath`), `platform/settings-center/capabilities.ts` | `redirects.test.tsx` (one test per table row, exhaustiveness over the admin sections, platform tabs and registered module tabs, fallbacks, loops, stale module states, a failed module-states load answered as the shell shows modules, the location decided only on the committed navigation), `shell/settings-nav.test.tsx` (module group settings links open the module's own section with `on`, resolve to a center section, and are the old addresses otherwise), `shell/shell-links.test.tsx`, `shell/sidebar-nav.test.tsx`, `shell/user-menu.test.tsx`, `shell/home.test.tsx` (attention links), `shell/routes.test.tsx`; browser: `settings-center-on.spec.ts` (every old address, no write on opening, legacy addresses, Drive return, module off, user menu and sidebar, editor fallback, public access, an old address reached on the client from a center page with its own hash or search; the scenario navigates with the app's router, `window.next.router.push`, not by clicking a link, because the seeded stack has no in-app link to an old address with a hash) and the adapted `navigation.spec.ts`, `workspace.spec.ts`, `administration.spec.ts`, `settings-center.spec.ts` | PASS_TEST |
| WP 5.3 (CI) | The browser suite also runs with `on`, in its own job that fails unless the API reports the stage `on` | `.github/workflows/orbit-ci.yml` (`browser-settings-center-on`), scripts/e2e-stage-check.mjs | run locally against stacks with `on`, the CI flag set and `preview`; the job has not run in CI | OPEN (until CI runs it) |
| F-5 | Revoking a public key releases the module that uses it in the same project transaction and is never vetoed; a failing release revokes nothing; the keys list names the user of a key; Support's own key flows tolerate only `NOT_FOUND` and `OWNER_REQUIRED` | `platform/http/public-api.ts` (`revokePublicKey`, `listPublicKeys`, `revocationRefused`), `platform/modules/contributions.ts` (`publicKeyUse`), `modules/support/inboxes.ts` (`supportPublicKeyUse`, `syncWidgetKey`), `modules/support/widget.ts` (`enableWidgetKey`), `modules/support/contributions.ts` | `public-key-use.integration.test.ts` (release on revoke, `usedBy`, an already revoked key heals, another project, a failing release, an unexpected refusal, the inbox's own key change and channel removal) | PASS_TEST |
| Public access | The project's public keys as a center section (owners), the keys panel and the old modal localized and asking before a revoke, the profile section without keys in the center | `platform/settings-center/sections/{public-access,project}.tsx`, `components/public-keys.tsx`, `components/project-administration.tsx`, `components/management.tsx` | `sections/public-access.test.tsx` (owner, non-owner, German; unit level only: `revokeQuestion` returns the confirm text, short for a key nobody uses and naming the user for a used one, and the list shows or hides the Revoke button; no test clicks Revoke, confirms and sends the request, there is no click-level test), `sections/project.test.tsx`; browser: `settings-center-on.spec.ts` (public access lists keys, the profile section has no keys button) | PASS_TEST |
| WP 5.4 | API-sent links, removal of the old pages, dead code and the flag | see the block "row 5.4" above | see the block "row 5.4" above | IMPLEMENTED ON A BRANCH (not delivered; rows 5.4-1 to 5.4-7) |

Not proven in a browser (unit tests only): the keys list with keys (the public ingress is off on the local stack), the Knowledge GitHub section and tab summary, the Social accounts summary and the forward, the mailbox notes in Support and Finance, and the redirect of a moved key while Marketing is off. The attention scenario and the Social scenario of `settings-center-on.spec.ts` skip on the seeded stack. The key revocation is not atomic (`revokedAt` is written last over a separate connection); `public-key-use.integration.test.ts` covers the failure before that write, and a second revoke call to the API heals the failure after it (the keys page shows no Revoke button for a revoked key; in the interface Support's "Widget key" or removing the widget channel repairs it). Not delivered; no production flag changes.

## System & Administration V2, phase 4: central AI configuration (ADR 0027; 2026-11-12, branch `claude/settings-center-phase-4`; delivered to `main`, flag off)

Plan [plans/SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) sections 5.9 and 9, implementation plan [superpowers/plans/2026-11-11-settings-center-phase-4-ai.md](superpowers/plans/2026-11-11-settings-center-phase-4-ai.md). API tests are under `apps/api/tests/`, web unit tests next to their code under `apps/web/src/`, browser tests in `apps/web/tests/settings-center-ai.spec.ts`.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| WP 4.1 | One shared read of a project's AI layers (from `readAiModels`); `GET P/ai/effective` with stored, effective and origin per value and a three-state readiness per provider; the stored fields in the project view; `flags` in the capabilities | `platform/ai/effective-configuration.ts`, `platform/ai/openai-configuration.ts` (`storedAiFields`, `ownAiKeys`), `platform/ai/mcp-tools.ts`, `platform/management/{ai-effective,routes,capabilities}.ts` | `management-ai.integration.test.ts` (one case per origin rule and readiness rule; fixtures environment only, system profile, organization standard, preset, own choice, own key, granted key, revoked grant, missing key, failed check; owners only; no key, profile or other project), `ai-models-read.integration.test.ts`, `ai-safe-save.integration.test.ts` (`stored`), `management-capabilities.integration.test.ts` (`flags`), `access-matrix` (one new entry) | PASS_TEST |
| WP 4.2 | `GET O/ai/projects`: owners only; per project what it follows and overrides; `unreadable` for projects whose read failed | `platform/management/{ai-projects,routes}.ts` | `management-ai.integration.test.ts` (owners only, administration off, follows and overrides, `routingApplied`, spending authority, no personal space or other organization, a failing read counted and left out, listed fields only), `access-matrix` (one new entry) | PASS_TEST |
| WP 4.3 | Safe saves (F-8): only shown fields from stored values; routes of tasks not shown kept; no writing preselections; first-save confirmation; profile `PUT` with expected version; the wizard never replaces an existing spending authority | `components/{ai-settings,ai-model-choice,spend-policy}.tsx`, `lib/ai-presets.ts`, `platform/administration/{ai-defaults-ui,ai-knowledge-ui,ai-budget-ui}.tsx`, `platform/administration/{ai-profiles,connection-routes}.ts` | one regression test per risk, written first: `ai-settings.test.tsx` (risks 1 to 4), `ai-model-choice.test.tsx`, `ai-presets.test.tsx`, `ai-defaults-ui.test.tsx` (risk 3), `spend-policy.test.tsx` (risks 5, 6), `ai-knowledge-ui.test.tsx` and `ai-safe-save.integration.test.ts` (risk 7), `ai-budget-ui.test.tsx` (risk 8, characterization); browser: stored AI configuration byte-identical before and after opening every AI section | PASS_TEST |
| WP 4.4 | AI area per scope: project overview with origin badges, exceptions and readiness; the existing panels one per section; "affected projects" notices; organization projects list; module AI ceilings read-only; old AI pages unchanged | `settings-center/ai/*`, `settings-center/sections/{project,organization,system}.tsx`, `settings-center/types.ts` (`flagsOf`), `shell/routes.ts` (`moduleAiCeilings`), `modules/{finance,issues,support,work}/ai-ceiling.ts` | `settings-center/ai/{effective-view,affected-projects,organization-projects,module-ceilings,paths,texts,types}.test.tsx`, `sections/{project,organization,system}.test.tsx`, `shell/ai-ceilings.test.tsx`, `shell/routes.test.tsx`; browser: an organization owner sets the standard, a second person (project owner, no organization owner) sees it inherited ("Follows the organization's standard.", default provider from "Organization") and can only switch (model choice "Change", no "Task routes", read-only note) and is refused the organization's settings; the projects list shows "Organization standard"; old AI pages; assistant budget anchor; 390 px | PASS_TEST |
| WP 4.5 | `docs/MODEL_ROUTING.md` (effective read, first-save confirmation, profile version check) and the status of `docs/plans/ai-central-management.md` (phase D replaced, phase E open) | `docs/MODEL_ROUTING.md`, `docs/plans/ai-central-management.md`, `docs/plans/SYSTEM_MANAGEMENT_V2.md`, `docs/API_CONTRACT.md` | `git diff --check` | DONE |

The browser runs use a synthetic organization OpenAI connection that is never checked; no provider is reached. Not proven in a browser: an editor or viewer of the project (403 on the effective read; covered by `management-ai.integration.test.ts` and the access matrix) and the readiness states "verified" and "ready" (proven only at the API, `management-ai.integration.test.ts`). The skip paths were run under the flag-off and the CI flag sets. The scenario with a second person proves the project owner's view in the browser. Whole-suite verification is recorded in `IMPLEMENTATION_STATUS.md`. Delivered to `main`; the flag stays `off` in production.

## System & Administration V2, phase 3: integrations center (ADR 0027; 2026-11-11, branch `claude/settings-center-phase-3`; delivered to `main`, flag off)

Plan [plans/SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) sections 5.6, 5.8 and 8, implementation plan [superpowers/plans/2026-11-11-settings-center-phase-3-integrations.md](superpowers/plans/2026-11-11-settings-center-phase-3-integrations.md). API tests are under `apps/api/tests/`, web unit tests next to their code under `apps/web/src/`, browser tests in `apps/web/tests/settings-center.spec.ts`.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| WP 3.1 | Catalog of every integration that has code, with category, auth type, scopes, storage and availability from the registry and module installation; descriptors for integrations outside the provider registry come from their owners; one uniform state vocabulary | `platform/connections/integrations.ts`, `platform/management/integration-catalog.ts`, `platform/modules/platform-contributions.ts`, `modules/{knowledge,webmail}/contributions.ts` | `integration-state.test.ts`, `integration-registry.test.ts`, `management-integrations.integration.test.ts` (catalog), `access-matrix` (one new entry) | PASS_TEST |
| WP 3.2 | The project's integrations with the uniform state for every member, nothing beyond the existing reads; module contributions (Social accounts, Knowledge GitHub) under the member's module role; a disabled or hidden module adds nothing; a failing contribution is left out in its own savepoint | `platform/management/project-integrations.ts`, `modules/social` and `modules/knowledge` `projectIntegrations` | `management-integrations.integration.test.ts` (per role, exposure against `/connectors`, `/connections`, `/social/accounts`, revoked grant, disabled connection, failed check, savepoint), `integration-registry.test.ts`, `access-matrix` | PASS_TEST |
| WP 3.3 | Organization usage (which projects hold and bind each connection) for owners only; 404 for system administrators and other organizations | `platform/management/organization-integrations.ts` | `management-integrations.integration.test.ts` (owner, administrator, viewer, editor, outsider, owner of two organizations), `access-matrix` (one new entry) | PASS_TEST |
| WP 3.4 | Server environment as names and booleans for administrators; connection answers carry `state` and `checkedAt`; the project operations answer is unchanged for members | `platform/administration/environment-status.ts`, `platform/administration/connections.ts`, `server.ts` | `administration.integration.test.ts` (exact key sets, no values, operations answer), `connections.integration.test.ts` | PASS_TEST |
| WP 3.5 | Web catalog in the system, organization and project scope (cards by category, state as text, "Not available yet"), module integration sections, manage links only where the page manages the provider | `settings-center/integrations/{types,texts,state,provider-card,catalog,paths,scopes}.tsx`, `settings-center/registry.ts`, `settings-center/sections/*`, `shell/routes.ts`, `modules/social/manifest.tsx` | `integrations/{types,texts,state,provider-card,catalog,paths,scopes,scopes-containers}.test.tsx`, `registry.test.tsx`, `routes.test.tsx`, `sections/*.test.tsx`, `social.test.tsx`; browser: catalog in each scope, a disabled module's integration section, no setup for planned or foreign providers | PASS_TEST |
| WP 3.6 | Guided setup: steps with who does them, steps of another scope marked, and one link to the section that edits the entry; no form on the setup page and no new write path (owner decision 2026-11-11: one canonical place, the `connections` section); mailboxes grouped by mail server in the center (D-5) | `settings-center/integrations/{setup,steps}.tsx`, `components/email-connection.tsx` | `setup.test.tsx` (link per scope, no panel, "Not available" for refused ids), `email-connection.test.tsx`; browser: a Matomo connection created, checked and granted in the organization's connections section and bound in the project's, reached through the setup page's link; a system Postiz connection granted to the organization and on to a project the same way (checks answered in the browser); no key in any page | PASS_TEST |
| P3-R28 | No card or setup for what the member cannot see or use in a project (module off or hidden, owner-only state); central-path steps, offers and notes only where the installation supports central connections (`centralUsable`); Knowledge GitHub follows its switch; headings `h3`/`h4` below the frame; MCP switch names | `platform/management/{integration-catalog,project-integrations,routes}.ts`, `platform/connections/connections.ts` (`centralPathEnabled`), `settings-center/integrations/{catalog,steps,scopes,setup,texts}.tsx` | `management-integrations.integration.test.ts` (`unavailable` per role and module role), `integration-registry.test.ts` (`centralUsable` with connections off, on, with and without cutover; Knowledge switch), `drive-callback.integration.test.ts` (member below owner), `scopes.test.tsx`, `scopes-containers.test.tsx`, `setup.test.tsx`, `catalog.test.tsx` | PASS_TEST |
| WP 3.7 | The Drive callback returns to the project it was started for; F-5 verified | `server.ts` (`/api/google-drive/callback`), `shell/settings-nav.tsx` | `drive-callback.integration.test.ts`, `settings-nav.test.tsx`; browser: the return opens Integrations of that project while another project was last; F-5 recorded in the plan (fix in phase 5) | PASS_TEST |

In the browser the two provider check answers and the reads after them (for the checked connection only) are supplied by the test, because no Matomo or Postiz runs locally. "Ready", the verified rows and the "Done" steps they drive therefore prove the web's rendering of a server-sent state; the server's mapping of a verified, granted and bound connection to `ready` is proven only by `apps/api/tests/management-integrations.integration.test.ts` and `apps/api/tests/integration-state.test.ts`. Create, grant and bind are real API writes. Viewer and editor visibility, including "Set up" only for a member with a step of their own, is tested at the API and in the unit tests `scopes.test.tsx` and `scopes-containers.test.tsx`; the seeded browser installation has no viewer. Known and accepted: the same connection can read "Verified" in its organization and "Ready" in a project where it is granted and bound, because the state's inputs differ by scope. Whole-suite verification is recorded in `IMPLEMENTATION_STATUS.md`. Delivered to `main`; the flag stays `off` in production.

## System & Administration V2, phase 2: settings center frame (ADR 0027; 2026-11-11, branch `claude/system-management-v2`; flag off)

Plan [plans/SYSTEM_MANAGEMENT_V2.md](plans/SYSTEM_MANAGEMENT_V2.md) section 7, implementation plan [superpowers/plans/2026-11-11-settings-center-phase-2.md](superpowers/plans/2026-11-11-settings-center-phase-2.md).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| SC2-1 | Flag `ORBIT_SETTINGS_CENTER` (`off`, `preview`, `on`); with `off` nothing differs: routes answer 404 before authentication, no menu entry, `/manage` is not found | platform/management/flag.ts, `server.ts`, `settings-center/capabilities.ts` | management-route-rule.test.ts, `capabilities.test.tsx`, `user-menu.test.tsx`, Playwright suite with the flag off (28 passed) and a browser check | PASS_TEST; SUPERSEDED by row 5.4: the flag is removed on the branch `claude/settings-center-row-5-4` (not delivered), see 5.4-5 |
| SC2-2 | Capabilities per scope from the existing role checks; no foreign organization, project or personal space; follows role changes and flags | `platform/management/capabilities.ts` | `management-capabilities.integration.test.ts` (per role, "agrees with the routes", personal space, administration off), `access-matrix` (one new entry) | PASS_TEST |
| SC2-3 | One frame for four scopes at `/manage`: scope switcher, search, grouped section list, overview, one page head per section | `settings-center/{routes,registry,settings-center,scope-switcher,scope-view}.tsx` | unit tests in `settings-center/`, `settings-center.spec.ts` (10 passed) | PASS_TEST |
| SC2-4 | Members see only permitted scopes and sections; a foreign project or organization and an unknown address are refused without a request for that scope | `capabilities.ts` `centerState`, `registry.ts` `resolveSection` | `capabilities.test.tsx`, `registry.test.tsx`, `settings-center.spec.ts` | PASS_TEST |
| SC2-5 | Sections mount the existing panels; module settings only while the module is shown for the member; no AI form in the frame | `settings-center/sections/*`, `ShellContext.settings` | `sections/*.test.tsx`, disabled-module browser test | PASS_TEST |
| SC2-6 | Old pages and links unchanged in every flag state | `orbit.tsx`, `management.tsx`, `admin-area.tsx`, `collection.tsx` | existing web suites, whole Playwright suite with `preview` (37 passed) and with the flag off | PASS_TEST |
| SC2-7 | A system administrator confirms before assigning a role or invitation in an organization (D-8); no permission changes | `administration/organization-manager.tsx`, `sections/system.tsx` | `system.test.tsx`, browser test (confirmation in the center, none on `/admin`) | PASS_TEST |
| SC2-8 | German and English complete; keyboard, one `h1`, 390 and 768 px without horizontal scroll | `settings-center/texts.ts`, `globals.css` | `texts.test.tsx`, `settings-center.spec.ts` | PASS_TEST |

Viewer and editor visibility is tested at the API and in unit tests, not in the browser. Not enabled in production; `preview` needs Mario's approval.

## Daily social automation on assignments (spec 2026-11-07, branch `claude/familyplan-social-media-automation-d7ff4e`; not merged)

Spec [superpowers/specs/2026-11-07-daily-social-automation-design.md](superpowers/specs/2026-11-07-daily-social-automation-design.md); rollout [deployment/FAMILYPLAN_DAILY_SOCIAL.md](deployment/FAMILYPLAN_DAILY_SOCIAL.md).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| DS-G1 | A release at or after the slot is refused (`SLOT_EXPIRED`), never moved; expired drafts shown, no release item | `agents/veto.ts`, `agents/owner-release.ts`, marketing attention, web approvals | integration and unit tests on the branch | PASS_TEST |
| DS-G2 | A Marketing publication more than 30 minutes late is `blocked_dependency` with `SLOT_EXPIRED` | `marketing/pipeline/workflow.ts` | integration and unit tests on the branch | PASS_TEST |
| DS-G3 | Social never sends more than 30 minutes late (`SOCIAL_SLOT_EXPIRED`, never retried) | `social/dispatch/lateness.ts`, `claim.ts`, `deliver.ts` | integration and unit tests on the branch | PASS_TEST |
| DS-G4 | `historyDays` 14 to 60, `recentTopics`, native Social posts in the strategy history | assignment tools, `social/contract.ts` `recentPosts` | integration and unit tests on the branch | PASS_TEST |
| DS-G5 | One library asset per image hand-off (sha256 reuse) | `social/contract.ts` `importOriginMedia` | integration and unit tests on the branch | PASS_TEST |
| DS-G6 | Owner retries a failed or partial run at least 60 minutes before the open slot | retry route, `assignment_change` `retry`, `runRetryRefusal`, web button | integration and unit tests on the branch | PASS_TEST |
| DS-G7 | Assignment detail with runs, previews and per-platform status | `GET …/assignments/:id/detail`, web detail view | integration and unit tests on the branch | PASS_TEST |
| DS-G8 | Owner warnings 7 days before policy and spend authority expiry | `marketing/attention.ts`, `platform/attention/platform-items.ts` | integration and unit tests on the branch | PASS_TEST |
| DS-G9 | `social:<accountId>` channels on the Social backend | `marketing/publishing/postiz-assignment.ts`, `postiz-draft.ts`, `social/contract.ts` | integration and unit tests on the branch | PASS_TEST |

Browser end-to-end check not yet run; nothing deployed or live-accepted.

## Agent platform, Phase 4: proactive notices and voice (ADR 0023, ADR 0024; 2026-11-05, branch `claude/agent-platform-architecture-128114`; flags off)

Plan [plans/agent-platform-phase-4.md](plans/agent-platform-phase-4.md), acceptance criteria §11.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| AP4-1 | Scenario E: one deduplicated notice per agent, code and day for sponsor and managers; no model call for detection or delivery | `platform/signals/`, `notifications/members.ts` | `proactive-signals.integration.test.ts` (provider spy, 500-failure storm) | PASS_TEST |
| AP4-2 | Urgent and due items, aging approvals, budget thresholds once per period, delegations reach the right users; quiet hours respected | `signals/*`, `proactive/delivery.ts`, `ai/budget.ts` | `proactive-signals`, `proactive-delivery` integration tests (threshold race) | PASS_TEST |
| AP4-3 | Bell "All projects" and bubble badge without data from inaccessible projects | `proactive/{summary,wake}.ts`, web bell and badge | `proactive-summary.integration.test.ts`, web component tests | PASS_TEST |
| AP4-4 | Deterministic daily briefing at local time; optional AI summary within ceiling and cap | `proactive/{briefing,summarizer,scheduler}.ts` | `proactive-briefing.integration.test.ts` (DST, no model without opt-in) | PASS_TEST |
| AP4-5 | Voice input: transcript into the composer, same turn as typed text, no audio stored, cost per audio minute | `assistant/voice*.ts`, `packages/ai/src/{speech,audio-duration}.ts` | `voice.integration.test.ts`, `speech.test.ts`, `audio-duration.test.ts`, `voice.test.tsx` | PASS_TEST (fake adapter); device check open |
| AP4-6 | Read aloud per message, cost per character within the cap | `assistant/voice.ts` | `voice.integration.test.ts` | PASS_TEST (fake adapter) |
| AP4-7 | Flags off: nothing proactive or voice-related runs; existing notifications unchanged | flags `ORBIT_PROACTIVE`, `ORBIT_VOICE` | flag-off regressions (notifications, support automations, Work PM, Telegram) | PASS_TEST |
| AP4-8 | Per-user Telegram only to the user's linked chat, once per key, stops on `/stop` or unlink | `connections/telegram.ts`, `proactive/delivery.ts` | `proactive-delivery.integration.test.ts` | PASS_TEST |

## Agent platform, Phase 3: personal Orbit Assistant (ADR 0022; 2026-11-04, branch `claude/agent-platform-architecture-128114`; flag off)

Plan [plans/agent-platform-phase-3.md](plans/agent-platform-phase-3.md), acceptance criteria §11.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| AP3-1 | Bubble on every signed-in page, panel by keyboard and on 375 px without covering the nav | `apps/web/src/platform/assistant/*`, `platform/ui/sheet.tsx` | `assistant-shell.test.tsx`, `ui/sheet.test.tsx` | PASS_TEST (component); browser check open |
| AP3-2 | Scenario B: one labelled answer across projects; no access gives only a refusal code | `platform/agents/project-{calls,reads}.ts`, `assistant/user-tools.ts` | `personal-assistant.integration.test.ts` | PASS_TEST (scripted model) |
| AP3-3 | Scenario C: one confirmation, work orders survive a restart, one notice with result cards, no second paid call | `assistant/{delegation,notices}.ts` | `assistant-delegation.integration.test.ts`, `assistant-notices.integration.test.ts` | PASS_TEST (blank agent, scripted model) |
| AP3-4 | Pending approvals across projects; inline decisions identical to the approvals page | `assistant/personal-mode.ts`, `project-cards.tsx` | `personal-mode.integration.test.ts`, `project-cards.test.tsx` | PASS_TEST |
| AP3-5 | No org owner, admin or other user reads a personal space, its conversations or its context | `tenancy/member-scope.ts`, `assistant/personal-space.ts` | `personal-space.integration.test.ts`, access-matrix personal-space probe, `personal-context.integration.test.ts` | PASS_TEST (mutation-checked) |
| AP3-6 | Personal context: automatic save with notice and Undo, refused content never saved, fallback proposals, edit, delete, export, project scope (D-17) | `assistant/personal-context.ts`, `user-tools.ts` | `personal-context.integration.test.ts`, `personal-mode.integration.test.ts`, `account/personal-context.test.tsx` | PASS_TEST |
| AP3-7 | Taint: a proposal after reading another project is never auto-approved and names it | `governance/{action-requests,authorization}.ts` | `personal-assistant.integration.test.ts`, `personal-mode.integration.test.ts` | PASS_TEST |
| AP3-8 | Turns paid within the org per-member cap; readable stop at the cap; user cannot raise it | `ai/spend-mandate.ts`, `ai/spend-policy.ts` | `personal-space.integration.test.ts`, `personal-mode.integration.test.ts` | PASS_TEST |
| AP3-9 | Project chat and MCP unchanged; safety nets pass | `mcp/{adapter,visibility}.ts`, `tasks/tasks.ts` | MCP suites, `mcp-2-workflows`, chat-runner, limits, access and RLS matrices | PASS_TEST |

## Agent platform, Phase 2: Support agent (ADR 0021 D-11, D-15, D-16; 2026-11-04, branch `claude/agent-platform-architecture-128114`; flags off)

Plan [plans/agent-platform-phase-2.md](plans/agent-platform-phase-2.md), acceptance criteria §11.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| AP2-1 | Scenario A: one work order per ticket triages, drafts, proposes, notes under a mandate, never replies | `support/{agent-events,agent-tools,agent-template}.ts`, `agents/triggers/events.ts` | `support-agent.integration.test.ts` | PASS_TEST (scripted model) |
| AP2-2 | No agent run for hard-rule tickets, unverified widget visitors or non-agent inboxes | `support/agent-events.ts`, `support/agent-gate.ts` | `support-agent.{unit,integration}.test.ts` | PASS_TEST |
| AP2-3 | Scenario D: a lost sponsor role stops the run before the next tool | `agents/principal.ts` | `support-agent.integration.test.ts` | PASS_TEST |
| AP2-4 | Model inputs without name, e-mail and platform redaction classes | `support/ai.ts` (`supportModelText`), `support/mcp-read.ts` | `support-agent.integration.test.ts` (mutation-checked), `support-ai.integration.test.ts` | PASS_TEST |
| AP2-5 | Provider allow-list: Anthropic refused for customer data before transmission | `platform/ai/data-class.ts`, `agents/structured-run.ts`, `support/ai.ts` | `support-agent.integration.test.ts`, `support-agent.unit.test.ts` | PASS_TEST |
| AP2-6 | Issue reports: agents propose, never acknowledge sensitive tickets | `support/issues-handoff.ts` | `support-agent.unit.test.ts`, issues suites | PASS_TEST (no dedicated agent report scenario) |
| AP2-7 | Execution history on the ticket; erasure deletes work orders and runs | `support/workspace.ts`, `support/privacy.ts`, `agents/work-orders/service.ts` | `support-agent.integration.test.ts` | PASS_TEST |
| AP2-8 | Send and close never automatic; inbox rule never for agents | `tasks/operation-tools.ts`, `support/mcp-tools.ts` | `support-agent.integration.test.ts` | PASS_TEST |
| AP2-9 | Hard rules on subject (T2-3); offline hard-rule eval recall 1.0; agent eval set | `support/agent-events.ts`, `evals/support/agent-v1.json` | `evals/support/{hard-rules,agent}.test.ts` | PASS_TEST (no paid live run) |
| AP2-10 | Inbox agent mode, no double jobs, manual draft kept, uncovered-inbox attention | `support/{inboxes,ai,workspace,attention}.ts`, migration `202611040002` | `support-agent.integration.test.ts` | PASS_TEST |

## Configured agent scheduler recovery (2026-12-17, local)

| Requirement | Implementation | Evidence |
| --- | --- | --- |
| Diagnose the missing FamilyPlan slot | Existing activation and automation guards | [Read-only incident evidence](deployment/AGENT_SCHEDULER_RECOVERY.md#read-only-evidence) |
| Track and enqueue each valid slot at most once | Project sweep, `AgentScheduleSlot` and versioned cursor | `agent-platform.integration.test.ts`, `agent-scheduler-pump.integration.test.ts`, `due-marker-pass.integration.test.ts` |
| Bound paid recovery, preserve planned time and CMS approval | Active recovery policy, Work Order guard and CMS approval | `agent-platform.integration.test.ts`, `cms-agent.integration.test.ts` |
| Surface slot state independently of worker liveness | Agent REST/MCP, agent workspace, public aggregate health probe and member notifications | `agent-management-mcp.integration.test.ts`, `agent-scheduler-pump.integration.test.ts`, access and RLS matrices |

## Agent platform, Phase 1 (ADR 0021, 2026-11-04, branch `claude/agent-platform-architecture-128114`; flags off)

Plan [plans/agent-platform-phase-1.md](plans/agent-platform-phase-1.md), acceptance criteria §11 (AC-1 to AC-12).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| AP-1 | One capability layer for chat, MCP and the task host | `platform/agents/capabilities.ts`, `assistant/chat-runner.ts`, `mcp/{visibility,adapter}.ts`, `agents/structured-run.ts` | `capabilities.test.ts` (equivalence matrix), chat/MCP/structured-run suites | PASS_TEST |
| AP-2 | Agent principal re-checked on every call (scenario D) | `agents/principal.ts`, `agents/agent-execution.ts`, `tasks/operation-tools.ts` | `agent-principal.test.ts`, `agent-mandates.integration.test.ts`, `structured-run.integration.test.ts`, `agent-platform.integration.test.ts` | PASS_TEST (mutation-checked requester re-check) |
| AP-3 | Mandates cover only named agents; W1+ never automatic | `governance/{agent-mandates,authorization}.ts` | `agent-mandates.integration.test.ts` | PASS_TEST |
| AP-4 | Versioned definitions, draft/active split, hash-bound owner activation (AC-1, AC-3) | `agents/definitions/{schema,service,catalog,templates,store}.ts` | `agent-definitions-schema.unit.test.ts`, `agent-platform.integration.test.ts` | PASS_TEST |
| AP-5 | Roles: owner manage, editor read/run, viewer none, outsider 404 (AC-2) | `tenancy/permissions.ts`, `agents/routes.ts` | access matrix (reviewed) | PASS_TEST |
| AP-6 | Durable work orders on the worker, restart and unknown outcome (AC-4) | `agents/work-orders/{service,execute}.ts`, migration `202611040001_agent_platform` | `agent-platform.integration.test.ts`, `rls-matrix`, `queue-dispatch` | PASS_TEST |
| AP-7 | Schedule and event triggers, one work order per slot/event, debounce, no agent chains (AC-7) | `agents/triggers/{schedule,events,declarations}.ts` | `agent-platform.integration.test.ts` (DST, stale slot, burst, flag) | PASS_TEST |
| AP-8 | Failure notice once per agent, code and day without a model call (AC-8) | `agents/work-orders/execute.ts` | `agent-platform.integration.test.ts` | PASS_TEST |
| AP-9 | Budgets: run and month ceilings, spend attributed to the agent | `agents/work-orders/execute.ts`, `ai/budget.ts` | `agent-platform.integration.test.ts` | PASS_TEST |
| AP-10 | Marketing unchanged on shared primitives (AC-9) | `marketing/agents/specialists/runner.ts` | Marketing agent suites, reservation parity fixture | PASS_TEST |
| AP-11 | Retention of work orders and AgentRun/AgentSpan (AC-11) | `agents/work-orders/retention.ts` | `agent-work-retention.integration.test.ts` | PASS_TEST (owner retention action only) |
| AP-12 | Entitlements port, default unlimited | `platform/entitlements/entitlements.ts` | `entitlements.unit.test.ts` | PASS_TEST |

## Social module (ADR 0020, 2026-11-02, branches `claude/social-module-plan` and `claude/social-s2`; flag off)

Programme plan [superpowers/plans/2026-11-02-social-module.md](superpowers/plans/2026-11-02-social-module.md) (requirements R1–R7), ADR [0020](adr/0020-social-module.md) (proposed). Phases S1 to S5 are implemented (branches, not merged).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| R1 | Standalone module `social`, independent of Marketing | `modules/social/{manifest,permissions,gate,settings,contributions,routes}.ts`, `apps/web/src/modules/social/` | `social-module.test.ts`, `social-routes.integration.test.ts`, `module-registry.test.ts`, access matrix, web `social.test.tsx` | S1 PASS_TEST (skeleton only; features S2–S9) |
| R1-A | Technical analytics of published posts | `modules/social/analytics/{readers,collect}.ts`, `posts/routes.ts`, `apps/web/src/modules/social/analytics.tsx` | `social-metrics-readers.test.ts`, `social-metrics.integration.test.ts`, `social-posts-routes.integration.test.ts`, web `analytics.test.tsx`, access matrix | PASS_TEST (local, fake providers) |
| R1-DB | Own tables with forced RLS, composite keys, unique idempotency key, restricted grants | migration `202611020001_social_core`, `scripts/db-deploy.ts` | `social-schema.integration.test.ts`, `rls-matrix.integration.test.ts` | PASS_TEST (local) |
| R2 | Direct adapters only (no managed providers) | `scripts/boundaries.{json,mjs}` `forbiddenImportPrefixes`; `modules/social/adapters/{registry,x,facebook,instagram,telegram,outcome,provider-state-store}.ts` | `scripts/boundaries.test.mjs`; `social-sdk-surface.test.ts`; `social-adapter-x`, `social-adapter-facebook`, `social-adapter-instagram`, `social-adapter-telegram`, `social-provider-state`, `social-facebook-deliver` tests | PASS_TEST (local, fake providers; Facebook since S5b; live acceptance needs Mario's write verification per account) |
| R2-TG | Telegram via the Orbit connector; private bot untouched | `packages/connectors/src/telegram.ts`, `modules/social/accounts/telegram.ts`, `platform/connections/telegram.ts` `isOwnerBotToken` | `telegram.test.ts`, `social-telegram-account.integration.test.ts` (no webhook/update method called; owner bot refused and unchanged), `telegram.integration.test.ts` | PASS_TEST (connect; publishing S5) |
| R3-M | Media (images) for the editor: library, normalization, platform rules, public URLs | `packages/creative/src/social-image.ts`, `modules/social/media/{library,rules,public-url}.ts`, migration `202611020002_social_media`, `apps/web/src/modules/social/media.tsx` | `social-image.test.ts`, `social-media-library`, `social-media-routes`, `social-media-public` integration tests, `social-media-rules.test.ts`, web `media.test.tsx`, RLS and access matrices | PASS_TEST (local; video S3b) |
| R3-E | Editor without Marketing: posts, per-account variants, validation, approvals, schedule time | `modules/social/posts/*`, `platform/time/zoned-time.ts`, migration `202611020003_social_post_base`, `apps/web/src/modules/social/posts/*`, `apps/web/src/modules/social/action-requests.tsx` | `schedule-time.test.ts`, `social-validation.test.ts`, `social-posts`, `social-approval`, `social-posts-routes` integration tests, web `posts.test.tsx`, `editor-state.test.tsx`, `limits.test.tsx`, `action-requests.test.tsx`, access matrix | PASS_TEST (local; nothing is sent until S5) |
| R3 | Calendar (month/week/list, filters, drag-and-drop) | `modules/social/calendar/calendar.ts`, `posts/posts.ts` (`postFilters`), `posts/routes.ts`, `apps/web/src/modules/social/calendar/*` | `social-calendar`, `social-calendar-org`, `social-posts-routes` integration tests, web `grid.test.tsx`, `query.test.tsx`, `move.test.tsx`, `calendar.test.tsx`, `move-dialog.test.tsx`, access matrix; `apps/web/tests/social-calendar.spec.ts` (gated, not run) | PASS_TEST (local; e2e not run) |
| R4 | One scheduler on the Orbit worker; exactly once; no resend of unknown outcomes | `modules/social/dispatch/*`, `apps/worker/src/lost-jobs.ts` | `social-dispatch`, `social-deliver`, `social-reconcile`, `social-control`, `social-verify-write` integration tests, `social-gates.test.ts`, `apps/worker/tests/lost-job.integration.test.ts` | PASS_TEST (local) |
| R5 | Social tools in the Orbit MCP gateway | `modules/social/tools.ts`, `posts/approval.ts` (`proposedSchedule`, `applyApprovedSchedule`), `platform/mcp/scopes.ts` (`orbit:social`), `platform/tasks/operation-tools.ts` (summary with approval context), `apps/web/src/modules/social/action-requests.tsx` | `social-mcp.integration.test.ts`, `agent-mandates` (mandatable and never lists), `mcp-gateway` (`scopes_supported`), `mcp-proposals-contract`, web `action-requests.test.tsx`, `connect-view.test.tsx` | PASS_TEST (local; no real client run) |
| R5-M | Media library over MCP: list, Drive browse, import (Drive, HTTPS, Orbit file), upload (inline, client file, upload session), cleanup | `modules/social/media/{mcp-tools,upload-sessions,mcp-cleanup,from-url,from-drive,library}.ts`, `modules/social/routes.ts` (upload PUT), `platform/files/routes.ts` (`readMemberFile`), `packages/connectors/src/http.ts` (`boundedFetchWith`), `platform/mcp/adapter.ts` (`mcpMeta`) | `social-media-mcp.integration.test.ts` (A–E, SSRF, idempotency, upload sessions), `social-mcp.integration.test.ts` | PASS_TEST (local; no real client run) |
| R6 | Developer apps in global administration; project OAuth accounts; sealed tokens | `modules/social/accounts/*`, `platform/connections/project-secrets.ts` | `social-apps`, `project-secrets`, `social-oauth-state`, `social-oauth-routes`, `social-x-connect`, `social-meta-connect`, `social-vault`, `social-accounts`, `social-meta-data-deletion` integration tests; access matrix | PASS_TEST (local, fake providers; live acceptance open) |
| R7 | Postiz migration without loss, rollback | S9: `modules/social/contract.ts`, `marketing/publishing/{backend,publisher,postiz-draft}.ts`, `marketing/policy/policy.ts`, `scripts/boundaries.json` | `social-contract`, `marketing-publishing-backend`, `marketing-social-backend` integration tests, Social cases in `assignment-veto` and `assignment-postiz-drafts`, existing Marketing suites unchanged | S9 + S10 tools PASS_TEST (local; S10: `marketing-social-migration.integration.test.ts`, draining in `marketing-social-backend`, web `legacy.test.tsx`, `scripts/postiz-inventory.ts`); per-project cutover open |

## Ads module (ADR 0025, 2026-11-08, branch `claude/eds-orbit-ads-module-plan-3228d2`; flag off)

Programme plan [superpowers/plans/2026-11-07-ads-module.md](superpowers/plans/2026-11-07-ads-module.md) (requirements R1–R12), ADR [0025](adr/0025-ads-module.md) (proposed). Step A1 (module skeleton) is on `main` since 2026-11-09 (flag off); A1 Task 0 (ad-blocker test of the id `ads`) is open and gates enabling `ORBIT_ADS` (Mario, 2026-11-09). Step A2 (provider seam, Meta transport, `packages/money`) is on `main` since 2026-11-09 (flag off); its Task 6 (contract tests on sanitized A0 recordings) is open. Step A3 (Meta connection and ad accounts) is implemented and tested locally on the branch (2026-11-11), not pushed.

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| R1 | Standalone module `ads`, activatable without Marketing or Social | `modules/ads/{manifest,permissions,gate,settings,http-scope,contributions,routes}.ts`, `modules/registry.ts`, `apps/web/src/modules/ads/`, `ORBIT_ADS` in config, compose files, `.env.example` | `ads-module.test.ts`, `ads-routes.integration.test.ts`, `module-registry.test.ts`, access matrix, web `ads.test.tsx`, `pnpm test:coolify-compose` | A1 PASS_TEST (skeleton only; features A2–A11) |
| R1-DB | Own tables with forced RLS, composite project keys, restricted grants | migration `202611080001_ads_core`, `scripts/db-deploy.ts` | `ads-schema.integration.test.ts`, `rls-matrix.integration.test.ts` | PASS_TEST (local test database only; not applied elsewhere) |
| R1-B | Only direct HTTP adapters: no ads SDK, no automation intermediary | `scripts/boundaries.{json,mjs}` zones `module:ads`, `web-module:ads`, `forbiddenImportPrefixes` | `scripts/boundaries.test.mjs`, `pnpm lint` | PASS_TEST |
| R2 | Navigation and views | `apps/web/src/modules/ads/` (six placeholder views) | web `ads.test.tsx` | A1 placeholders only; content A4, A5, A8, A9 |
| R3 | Provider adapters | `modules/ads/providers/{types,registry}.ts`, `providers/meta/*` | `ads-meta-errors`, `ads-meta-graph`, `ads-meta-money` and registry tests (fake Graph, no network) | A2 PASS_TEST for the Meta transport; contract tests on A0 recordings OPEN (Task 6); OpenAI and Google OPEN |
| R3-API | Official APIs only: every Meta call through one pinned (`v27.0`), `appsecret_proof`-signed client, token in the header only, cursor paging, classified failures | `providers/meta/{version,transport,graph,errors,usage}.ts`, `scripts/boundaries.json` | `ads-meta-graph.test.ts`, `ads-meta-errors.test.ts`, `pnpm lint` | PASS_TEST (no live Meta call: NOT_RUN) |
| R3-M | Money exact in BigInt micros; Meta minor units by documented offset; `spend_cap` read minor, written major; inexact conversion refused | `packages/money`, `providers/meta/money.ts` | `packages/money` tests, `ads-meta-money.test.ts`, `finance-money.test.ts` | PASS_TEST (offsets from Meta's page of 2026-11-08; real-account confirmation in A0 OPEN) |
| R4 | Meta connection: OAuth, list and pick ad accounts, assign one per project and organization, check permissions, sealed tokens, detect broken or expired connections, data deletion | `modules/ads/accounts/*`, `modules/ads/routes/accounts.ts`, `platform/connections/project-secrets.ts` (`claimExclusiveConfigValue`), `apps/web/src/modules/ads/accounts.tsx` | `ads-*` unit and integration tests (fake Graph), `connection-claims.integration.test.ts` (claims, `forget`, `onlyIfConfigEmpty`), access and RLS matrices, `social-meta-data-deletion.integration.test.ts` (regression evidence that the platform's `forget` input leaves Social's deletion unchanged), web `modules/ads` tests | A3 PASS_TEST (local only, not pushed, flag off; live Meta check NOT_RUN until A0 Q20–Q24; independent review pending) |
| R5 | Meta campaigns | none | none | OPEN (A4, A7, A8) |
| R6 | Creatives and audiences | none | none | OPEN (A8, A9) |
| R7 | Analytics | none | none | OPEN (A5) |
| R8 | Works without AI; Marketing agents use Ads | none | none | OPEN (A11) |
| R9 | Approvals and budget guardrail | none | none | OPEN (A7) |
| R10 | MCP access | none | none | OPEN (A10) |
| R11 | Background sync | none | none | OPEN (A4–A6, A11) |
| R12 | ChatGPT Ads and Google Ads: research and plan only | plan §12.2, §12.3 | none | OPEN (planning) |

## Approval UX v2 and agent mandates (2026-10-28, local; `ORBIT_AGENT_MANDATES` off)

Plan [plans/APPROVAL_UX_V2.md](plans/APPROVAL_UX_V2.md), ADR [0019](adr/0019-agent-mandates.md) (proposed).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| AM-A | With a valid mandate, an internal creative preview is made without another approval | `governance/authorization.ts`, `tasks/operation-tools.ts`, `creative/mcp-tools.ts`, `creative/preview.ts` | `agent-mandates.integration.test.ts` (A/G: `consumed`, `approvedBy: mandate`, decision channel `mandate`, audit `action_request.auto_approved` without payload, one paid image, no post/mission/publication/Postiz draft) | PASS_TEST |
| AM-B | Without a mandate the approval flow is unchanged | same | `agent-mandates` (B, `NO_AGENT_MANDATE`); `creative-preview-mcp.integration.test.ts` unchanged and green | PASS_TEST |
| AM-C | Publishing keeps its exact per-post approval | `action-requests.ts` `MANDATABLE_RISK_CLASSES`, registry | `agent-mandates` (registry: `content.schedule`, `image.generate`, `assignment.confirm`, `platform.task.start`, Support reply, spend policy never mandatable; the mandatable list is pinned); publishing suites green | PASS_TEST |
| AM-D | Mandate limits, daily count under parallel calls, spending authority at payment | `authorization.ts`, `ai/budget.ts` `reserve` | `agent-mandates` (D: 4 parallel calls → 2 approved; daily budget below one image → `BUDGET_EXCEEDED`, no provider call; paid use off → `SPEND_AUTHORITY_INACTIVE`; cost over mandate); existing `core`/`ai-org-budget` reservation tests green | PASS_TEST |
| AM-E | Revoked or expired mandates authorize nothing; approved work stops before payment | `agent-mandates.ts`, `authorization.ts` `assertMandateStillAuthorizes`, `preview.ts` | `agent-mandates` (E: revoke → `AGENT_MANDATE_ENDED`, no image; expired grant; flag off → inert, grant 404) | PASS_TEST |
| AM-F | Unclear rights block further use without changing the technical QA | `preview.ts` `mandateArtRights`, `brand/image-generation.ts` grant fields, `creative-panel.tsx` | `agent-mandates` (F: consent → approved art with `rightsSource`; changed ceiling → `needs_rights`, same QA verdict; rendition stays reference); `creative-panel` shows rights apart from QA | PASS_TEST |
| AM-G | A signed-in MCP client creates an internal creative under a mandate; the result is readable; nothing is published | `platform/mcp/visibility.ts` `authorizeMcpCall`, tools above | `agent-mandates` (A/G with a real grant/principal, result and MCP image content) | PASS_TEST (in-process; live client run open) |
| AM-H | Support approvals, publishing, PM decisions, OAuth grant checks and single use unchanged | `operation-tools.ts`, `action-requests.ts` | `support-mcp`, `mcp-2-workflows` (+ G5: delegated order never sends under the inbox rule), `work-mcp`, `work-pm-mcp`, `mcp-*`, `content-packages`, access and RLS matrices; full suite | PASS_TEST |
| AM-UX | Inbox: titles, reason, internal/external, cost and expiry, images and content, module views, collapsed diagnostics; cross-project overview | `approval-presentation.tsx`, `action-request-inbox.tsx`, `creative/preview-request.tsx`, `decisions.tsx`, `agent-mandates.tsx`, `server.ts` summary route | `decisions.test.tsx`, `preview-request.test.tsx`, existing inbox and renderer tests | PASS_TEST |

## Marketing Creative Studio acceptance (2026-10-27, local; flag off)

Mario's acceptance tests A–E from the [design](superpowers/specs/2026-10-26-marketing-creative-studio-design.md) (section 12), offline with two fictional demo brands and fixture art (0 USD); the live run with real art (Task 22, `scripts/creative-live-run.ts`) passed on 2026-10-27 for both brands at USD 0.51. Guide: [MARKETING_CREATIVE_STUDIO.md](MARKETING_CREATIVE_STUDIO.md).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| CS-A | Lifestyle post from a general brief: strong motif, clear message, original logo, brand colours, complete copy, QA passed | `packages/creative/src` (`compose.ts`, `quality.ts`, `analysis.ts`), `apps/api/src/modules/marketing/creative/` | `creative-acceptance.integration.test.ts` (A, both brands: logo layer SHA = approved SHA, all copy layers, pill CTA in the brand colour, verdict pass), `packages/creative/src/*.test.ts`, `scripts/creative-demo.ts` | PASS_TEST (live art run: PASS 2026-10-27, Task 22) |
| CS-B | Product feature post from an approved screenshot used unchanged in several formats | `compose.ts`, `creative/pipeline.ts`, `creative/asset-content.ts` | `creative-acceptance.integration.test.ts` (B: `feature_highlight`, four formats, `SCREENSHOT_INTEGRITY` passes in each, product layer SHA = screenshot SHA); `creative-studio.integration.test.ts` | PASS_TEST |
| CS-C | A deliberately bad image is caught, a bounded correction is proposed or applied, nothing is published | `creative/quality.ts`, `creative/art.ts`, `creative/pipeline.ts`, `packages/creative/src/analysis.ts` | `creative-acceptance.integration.test.ts` (C: flat and tiny art give `needs_owner`, the correction is bounded by `maxArtCorrections`, `ART_CORRECTION_LIMIT`, attach gives `CREATIVE_QA_FAILED`, no publication); `creative-art.integration.test.ts`; demo bad-art cases | PASS_TEST |
| CS-D | Two projects never see each other's brand assets, colours or information | `creative/brand-kit.ts`, `creative/routes.ts`, scoped transactions under RLS | `creative-acceptance.integration.test.ts` (D: foreign logo, screenshot, art, post and creative give 404, no foreign palette value in any layer); `creative-routes.integration.test.ts`; `access-matrix.integration.test.ts` (creative routes) | PASS_TEST |
| CS-E | A finished creative is published only with the approvals required today | `creative/attach.ts`, `publishing/policy`, `publishing/postiz-draft.ts`, `agents/specialists/review.ts`, `agents/agent-review.ts` | `creative-acceptance.integration.test.ts` (E: `APPROVAL_REQUIRED` stays, `publish` 409 without approval, handoff owner only); `assignment-creatives.integration.test.ts` (CS-D7: agent authority does not cover creatives); `agent-review.integration.test.ts` (CS-D7 for a creative attached in the studio, R66); `safety.integration.test.ts` (`MEDIA_REQUIRED` with the flag on, R36) | PASS_TEST |
| CS-F | Flag off changes nothing (one intended MCP default fix); browser flow works | creative/flag.ts, `apps/web/src/modules/marketing/creative/` | `flag.test.ts`, `creative/flag-off.test.ts` (prompts and tool schemas pinned to `ad29a197`), route tests (404 while off), flag-off cases of the channel rules, preflight, Postiz settings, package and assignment tests; `apps/web/tests/creative-studio.spec.ts` (gated by `CREATIVE_STUDIO_E2E`) | PASS_TEST (local stack run once before the final fix wave) |

## Creative previews over MCP (2026-10-28, local)

Mario's tests A–F for the MCP Creative Studio integration. Guide: [MARKETING_CREATIVE_STUDIO.md](MARKETING_CREATIVE_STUDIO.md#internal-previews-over-mcp-and-the-assistant-2026-10-28).

| ID | Requirement | Code | Local evidence | Result |
| --- | --- | --- | --- | --- |
| CP-A | One internal preview: finished layout, original logo, text and image, nothing published, full result over MCP | `creative/preview.ts`, `creative/mcp-tools.ts`, `platform/mcp/adapter.ts` | `creative-preview-mcp.integration.test.ts` (logo asset = profile logo, LOGO_INTEGRITY check, post text and copy, image content, no post/mission/assignment/package/publication/Postiz row); `mcp-gateway.integration.test.ts` (image content) | PASS_TEST; live: open |
| CP-B | Instagram 4:5 at 1080×1350 | `formatsForChannel`, `CREATIVE_FORMATS` | same test: `feed_portrait`, 1080×1350, aspect ratio, JPEG preview 576×720 | PASS_TEST; live: open |
| CP-C | Two projects keep their brand kits and assets | scoped transactions, `projectRow` | same test: foreign art asset 404, B's preview draws B's logo, A cannot read B's preview | PASS_TEST |
| CP-D | No run without approval, limits held, no duplicate runs, no publishing | `approvedOperation`, `previewTerms`, `runCreativePreview` | same test: awaiting_approval before the decision, same idempotency key deduplicated, second job run pays nothing, `PREVIEW_BUDGET_TOO_LOW`, `OWNER_REQUIRED` for an editor's paid art | PASS_TEST |
| CP-E | Assistant control | `assistant/prompt.ts` (feature `creative_studio`, instructions) | tools offered to the assistant by the same registry | live: open |
| CP-F | Regression of assignments, Postiz, campaigns, packages, publishing | `persist.ts`, `pipeline.ts` refactor | full suite | see run |

## Issue center phase 3 (ADR 0018, 2026-10-26, local; flag off)

| Requirement | Evidence | State |
| --- | --- | --- |
| IC-01 Own opt-in module `issues` behind `ORBIT_ISSUES`, project row and module roles | `modules/issues/{manifest,permissions,gate,contributions,settings}.ts`; `issues-module.test.ts`, `issues-routes.integration.test.ts`, access matrix | PASS_TEST (local; flag off) |
| IC-02 Tables with FORCE RLS, composite keys, idempotent external report key, merge check, search vector, append-only history and deliveries | migration `202610260001_issues_core`, `db-deploy.ts`; RLS matrix, `issues-schema.integration.test.ts` | PASS_TEST (local) |
| IC-03 Platform redaction with IBAN, Luhn cards, IP, JWT, credential URLs, names; strict and standard profiles | `platform/privacy/redact.ts`, `apps/api/tests/fixtures/redaction-cases.json`; `privacy-redact.test.ts` | PASS_TEST (one documented false positive) |
| IC-04 Status machine; forward-only automation; merges keep every report, link and ticket; content-free history and events | `issues/{status,issues,reports,merge}.ts`, `platform/links/links.ts` `moveLinks`; `issues-services.integration.test.ts` | PASS_TEST (local) |
| IC-05 One intake for every source: cap, redaction, external reference and fingerprint matching; no raw payload kept | `issues/intake.ts`, `sources/{manual,webhook}.ts`, `jobs.ts`, `platform/http/webhooks.ts` `scrubWebhookBody`; `issues-routes.integration.test.ts` | PASS_TEST (local) |
| IC-06 Signed webhook / n8n contract `issues.report.v1`; forged, stale and replayed deliveries refused; secret shown once | `sources/webhook.ts`, `sources.ts`, `docs/integrations/issues-report-v1.md`; `issues-routes.integration.test.ts` | PASS_TEST (local; `ORBIT_PUBLIC_INGRESS` off in prod) |
| IC-07 Support hand-in without customer identity; sensitive tickets need an acknowledgement; ticket unchanged | `support/issues-handoff.ts`, `issues/handoffs.ts`, `platform/handoffs/handoffs.ts` `handOff`; `issues-support.integration.test.ts` (privacy canary) | PASS_TEST (local) |
| IC-08 Release → internal note and attention on reported tickets, never a customer message; erasure clears derived texts | `support/issues-handoff.ts`, `support/attention.ts`, `issues/handoffs.ts`; `issues-support.integration.test.ts`, `issues-sync.integration.test.ts` | PASS_TEST (local) |
| IC-09 Duplicate stages 1–3; never an automatic merge; rejected pairs remembered | `issues/{intake,duplicates}.ts`; `evals/issues-dedupe` (recall@5 1.0, optimistic, see README), static no-auto-merge test in `issues-module.test.ts` | PASS_TEST (offline eval) |
| IC-10 AI triage `issue_triage`: suggestions only, configured components, redacted, own daily ceiling | `issues/triage.ts`, `packages/ai/src/routing.ts`; `issues-triage.integration.test.ts` | PASS_TEST (scripted model; no live run) |
| IC-11 Task from issue (`work.task_from_issue`) and sync rules S1–S7, loop-free | `work/issue-handoff.ts`, `issues/{tasks,sync,attention}.ts`; `issues-sync.integration.test.ts` (rule table, chain, replay, storm, S6, S7) | PASS_TEST (local) |
| IC-12 Delivery records: merged ≠ released; production deployment of a ready fix releases; verification by a person | `issues/deliveries.ts`; `issues-sync.integration.test.ts` | PASS_TEST (manual records only) |
| IC-13 Web: dashboard, list with detail, triage, releases, settings with sources; Support action and chips | `apps/web/src/modules/issues/`, `support/issue-report.tsx`; `issues.test.tsx`, shell tests | PASS_TEST (unit); e2e spec not run |
| IC-14 Assistant and MCP tools with `orbit:issues`; diagnostics never in tool output; `support_report_issue` needs both scopes | `issues/tools.ts`, `support/issues-handoff.ts`, `platform/mcp/scopes.ts`; `issues-mcp.integration.test.ts`, gateway test | PASS_TEST (local; flags off) |
| IC-15 Retention 36 months for closed issues, 12 for diagnostics | `issues/retention.ts`; `issues-retention.integration.test.ts` | PASS_TEST (local) |
| IC-16a GitHub App: create and link GitHub issues (WP3.10a) | `apps/api/src/modules/issues/github*.ts`, `platform/connections/github-app.ts`, [github-app.md](integrations/github-app.md) | IMPLEMENTED and tested on a branch; not merged, not deployed, flag `ORBIT_ISSUES_GITHUB` off |
| IC-16b Inbound PR/check linking (10b), release detection (10c) | spec §11 | PLANNED (own spec and approval) |
| IC-16c Sentry and monitoring sources, vector and AI judge stages | — | NOT_BUILT (after the MVP, separate approvals) |

## AI project manager phase 2 (ADR 0017, 2026-10-25)

| Requirement | Evidence | State |
| --- | --- | --- |
| PM2-01 Shared PM capability in the work module, one initiative per run, behind `ORBIT_WORK_PM` | `modules/work/pm/`, `gate.ts`; `work-pm-settings.integration.test.ts`, `work-routes.integration.test.ts` | PASS_TEST (local; flag off) |
| PM2-02 Platform structured runs: read tools only, strict output, input limit before reservation, per-call reservation and settlement, unclear calls never resent | `platform/agents/structured-run.ts`; `structured-run.integration.test.ts` | PASS_TEST (local) |
| PM2-03 Task classes `pm_plan`, `pm_analysis` and run kind `work_pm` | `packages/ai/src/routing.ts`, migration `202610250007_work_pm_run_kind`; `routing.test.ts`, `unit.test.ts` | PASS_TEST (local) |
| PM2-04 PM tables with FORCE RLS, composite keys; settings with owner path; per-initiative state | migrations `202610250008_work_pm`, `202610250009_work_handoffs`; RLS matrix, `work-pm-settings.integration.test.ts` | PASS_TEST (local) |
| PM2-05 Planning: request, deterministic validation, approval by an editor, apply once; revisions withdraw the previous approval | `pm/{planner,plan-validate,apply}.ts`; `work-pm-plan.test.ts`, `work-pm-planning.integration.test.ts` | PASS_TEST (scripted model) |
| PM2-06 Monitoring rules without AI, fingerprints, debounced event wake-up, daily scan, escalation | `pm/{rules,monitor}.ts`; `work-pm-rules.test.ts`, `work-pm-monitor.integration.test.ts` | PASS_TEST (local) |
| PM2-07 Reports and re-prioritization proposals with state-hash skip, daily ceiling, version-bound bulk approval | `pm/{reporter,analyst,budget}.ts`; `work-pm-reports.integration.test.ts` | PASS_TEST (scripted model) |
| PM2-08 Assistant tools; prompt fragment only with the flag | `pm/tools.ts`; `work-pm-tools.integration.test.ts` | PASS_TEST (local) |
| PM2-09 Handoff registry, research/analysis targets, forward-only status, never done | `platform/handoffs/`, `pm/{handoffs,research}.ts`; `work-pm-handoffs.integration.test.ts` | PASS_TEST (scripted model) |
| PM2-10 Coding work orders: redacted brief, review mark, owner approval, manual provider, limits, timeouts | `platform/privacy/redact.ts`, `pm/coding.ts`; `privacy-redact.test.ts`, `work-pm-coding.integration.test.ts` | PASS_TEST (local) |
| PM2-11 Automation dispatch and strictly validated callback results | `platform/automation/workflows.ts`, `pm/coding-dispatch.ts`; `work-pm-coding-automation.integration.test.ts` | PASS_TEST (fake endpoint; no live dispatch) |
| PM2-12 MCP scopes `orbit:work.pm`, `orbit:work.coding`; proposals; delegated orders cannot spend or dispatch | `platform/mcp/*`, `pm/mcp-tools.ts`, `platform/tasks/delegation.ts`; `work-pm-mcp.integration.test.ts`, gateway test | PASS_TEST (local; flags off) |
| PM2-13 Offline evaluation with thresholds and a capped live run | `evals/work-pm/`; `metrics.test.ts`, dry run | PASS_TEST (dry run; live run needs approval) |
| PM2-14 Web: PM panel, plan review, task handoffs and coding runs, settings, approval renderers, attention | `apps/web/src/modules/work/pm*.tsx`; `pm.test.tsx`; browser check on a local stack | PASS_TEST (local) |
| PM2-15 Approvals list shows the requests a member may decide, with module summaries | `platform/governance/action-requests.ts`; planning and MCP tests, access matrix | PASS_TEST (local) |
| PM2-16 Production activation (merge with migrations, routes, evaluation, `ORBIT_WORK_PM`) | `docs/WORK.md` rollout | PARTIAL (merged and deployed with migrations 2026-10-26; routes, evaluation and `ORBIT_WORK_PM` need approvals) |

## Project management phase 1 (ADR 0016, 2026-10-25)

| Requirement | Evidence | State |
| --- | --- | --- |
| PM01 Opt-in module `work` behind `ORBIT_WORK` and a project row; activation, module roles and installation switch on every entry point | `modules/work/{manifest,gate,contributions}.ts`; `work-module.test.ts`, `work-routes.integration.test.ts`, access matrix | PASS_TEST (deployed `5f89cc00`; flag off) |
| PM02 Initiatives, milestones, tasks with subtasks (one level), checklists, dependencies without cycles, comments, attachments, watchers | migration `202610250005_work_core`; `work-services.integration.test.ts`; RLS matrix | PASS_TEST |
| PM03 Configurable statuses in fixed categories, allowed transitions, statuses in use protected | `modules/work/settings.ts`; services and routes tests | PASS_TEST |
| PM04 History, audits and domain events content-free; version conflicts refused | `common.ts`; canary test in `work-services.integration.test.ts` | PASS_TEST |
| PM05 Filters, prefix full-text search and #number, sort, my tasks, overview | `queries.ts`; services and routes tests, `work.test.tsx` | PASS_TEST |
| PM06 Platform object links with module resolvers, permission redaction, soft removal and prune | `platform/links/`; `links-events.integration.test.ts`, `work-integrations.integration.test.ts` | PASS_TEST |
| PM07 Platform domain events with declared types, one job per subscriber, origin filter, depth limit 5, retention | `platform/events/`; `links-events.integration.test.ts`, queue-dispatch test | PASS_TEST |
| PM08 Web: overview, initiatives, board with drag and drop and Move menu, list, detail, milestones, my tasks, settings, home card | `apps/web/src/modules/work/`; `work.test.tsx`, `work.spec.ts` (local stack) | PASS_TEST (local stack) |
| PM09 Assistant and MCP reads and editor-decided proposals with scope `orbit:work` | `modules/work/tools.ts`; `work-mcp.integration.test.ts`, MCP gateway and proposals contract tests | PASS_TEST (deployed `5f89cc00`; flags off) |
| PM10 Production activation (merge with migrations, `ORBIT_WORK`) | `docs/WORK.md` configuration guide; deployment `iuj3cmcs4jl19th18jssgpkb` | PARTIAL (deployed 2026-10-25 with migrations; `ORBIT_WORK` off, needs approval) |

## Global administration (ADR 0013, 2026-10-23)

| Requirement | Evidence | State |
| --- | --- | --- |
| GA01 Only active system administrators reach `/admin` and `/api/admin/*`; others get 404, also with the flag off | `platform/administration/authz.ts`; `administration.integration.test.ts`; access matrix `sysadmin` column | PASS_TEST |
| GA02 No automatic administrator on migration; CLI grant and fresh-setup bootstrap, audited | migration `202610240001`; `scripts/system-admin.ts`; `server.ts` setup; integration test (CLI) and local preview (setup) | PASS_TEST |
| GA03 Administration reads metadata only, never project content | `administration-boundary.test.ts`; access matrix (sysadmin 404 on project routes) | PASS_TEST |
| GA04 Invitation by link, own password, pre-assigned grants, single use, expiry, revocation, re-validation | `invitations.ts`; `administration.integration.test.ts`; `add-member.integration.test.ts`; `administration.spec.ts` | PASS_TEST |
| GA05 Role, module-role and access changes effective on the next API, worker and MCP check | `memberships.ts`; `member-scope.ts`; integration test (`actorScope`) | PASS_TEST |
| GA06 Deactivation ends sessions, sign-in and MCP grants; reactivation restores access | `users.ts`; `revokeUserGrants`; integration and e2e tests | PASS_TEST |
| GA07 Last administrator and last organization owner protected; no self-lockout | `users.ts`, `memberships.ts`; integration test | PASS_TEST |
| GA08 Profile, language, password change, sessions, reset by mail (1 h, single use, sessions end), e-mail change with confirmation | `platform/account/`; integration test | PASS_TEST |
| GA09 No plaintext password in mail or UI; reset and invitation tokens stored hashed | `system-mail.ts`; `verification.storeIdentifier`; integration test | PASS_TEST |
| GA10 Production activation (migration, flags, SMTP, first administrator) | `docs/deployment/ADMINISTRATION_ROLLOUT.md` | NOT_STARTED (needs approval) |
| CI01 A connection is usable only with an active project grant (API, worker, MCP via row-level security) | migration `202610240002`; `connections.integration.test.ts`; RLS matrix | PASS_TEST |
| CI02 System keys reach an organization only by administrator grant with budget; owners hand on within it | `administration/connections.ts`; integration test | PASS_TEST |
| CI03 Organization and project budgets hold across projects under concurrency; attribution per grant | `ai/central-ai.ts`, `ai/budget.ts`; integration test | PASS_TEST |
| CI04 Secrets write-only, rotated after a provider check, never audited | `connections/secrets.ts`; integration test | PASS_TEST |
| CI05 Central AI profiles under project overrides; route version changes stop in-flight runs | `ai/central-ai.ts`; integration test | PASS_TEST |
| CI06 Organization knowledge only through explicit shares, with origin and invalidation | `knowledge/shares.ts`; `knowledge-shares.integration.test.ts` | PASS_TEST |
| CI07 Existing project connections cut over to central connections with rollback | `connectionAccess`, `connector-attach`, `connections-migrate.ts`; cutover and migration tests | PASS_TEST (Postiz, Matomo, customer context; mailboxes/Slack/GitHub/Drive not cut over) |
| CI08 Central MCP administration and n8n bindings | `administration/mcp.ts`, `automation/workflows.ts`; MCP admin and automation tests | PASS_TEST |
| CI09 Central Postiz channels assigned to projects, each channel to exactly one project | `connections/channel-assignment.ts`, `assignedPostizChannels`, migration carries channels; `channel-assignment.integration.test.ts`, migration test | PASS_TEST (local; not live) |
| PC01 Project configuration readable and changeable over MCP only with owner approval, version lock and idempotency | `platform/configuration/configuration.ts`, `marketing/brand/configuration-section.ts`; `project-configuration-mcp.integration.test.ts` | PASS_TEST (local; flags off) |
| PC02 Presale fields required only where presale campaigns are enabled | `enabledCampaignTypes`, `marketingProfileRequirements` (`packages/schemas`), `assertCampaignContext`; MCP test, `profile-fields.test.tsx` | PASS_TEST (local) |
| PA01 Marketing policy, AI models, integrations and RAG evaluation administrable over MCP only with exact owner approval, version lock and idempotency; no secrets, no publishing | `marketing/policy/policy-admin.ts`, `platform/ai/mcp-tools.ts`, `marketing/publishing/integrations-admin.ts`, `knowledge/evaluation-tools.ts`; `project-administration-mcp.integration.test.ts` | PASS_TEST (local; flag off) |
| PA02 Readiness blockers structured with cause, fix and resolution; central AI keys and bound Postiz channels count | `marketing/readiness/readiness-admin.ts`, `readiness.ts`, `effectiveAiStatus`; same test | PASS_TEST (local) |

## Finance module phase 1 (2026-10-23)

Spec `docs/superpowers/specs/2026-10-23-finance-module-design.md`; behaviour in `docs/FINANCE.md`. States use the file's vocabulary: PASS_TEST here means the focused tests passed at the task's commit and the full suite passed on the finished branch (Task 24).

| Requirement | Evidence | State |
| --- | --- | --- |
| F-D1 Dedicated project, cost centers as finance-internal labels, no workspace tenancy | `finance-master-data.integration.test.ts`, `rls-matrix.integration.test.ts` (every finance table seeded) | PASS_TEST |
| F-D2 AI reads receipts as files (PDF, image) for OpenAI and Anthropic, no new dependency | `packages/ai/src/cost.test.ts`, `providers/anthropic.test.ts`, `routing.test.ts`; `finance-extraction.test.ts` | PASS_TEST (no live provider call: NOT_RUN) |
| F-D3 ECB historical rates per date, stored per project, manual override per booking | `finance-fx.test.ts`, `finance-fx.integration.test.ts` (fixture `ecb-hist.xml`), `finance-booking.integration.test.ts` | PASS_TEST (live ECB fetch NOT_RUN) |
| F-D4 AI result stays a draft until a person books; posted entries immutable, corrections are reversals | `finance-extraction.integration.test.ts`, `finance-booking.integration.test.ts`, `finance-integrity.integration.test.ts` | PASS_TEST |
| Module opt-in: flag off by default, project row required, 404 `FINANCE_DISABLED` | `finance-module.test.ts`, `module-registry.test.ts`, `finance-routes.integration.test.ts` | PASS_TEST |
| Permissions `finance.read/.write/.export/.settings` (sensitive), owner-only mailboxes and settings, viewers denied | `finance-routes.integration.test.ts`, `access-matrix.integration.test.ts` + `fixtures/access-matrix.json` (reviewed additions) | PASS_TEST |
| Tenant isolation: composite FKs, FORCE RLS on 17 tables, cross-project negatives | `rls-matrix.integration.test.ts`, `finance-integrity.integration.test.ts` | PASS_TEST |
| Mailbox owner routing; finance and Support refuse each other's mailbox; Support erasure scoped | `email-ownership.integration.test.ts`, `email-mailboxes.integration.test.ts`, `support-mailboxes.integration.test.ts`, `support-email.integration.test.ts` | PASS_TEST |
| IMAP archive after acknowledgement, owner only, errors recorded (`lastArchiveError`) | `email-archive.integration.test.ts`, `finance-intake.integration.test.ts` | PASS_TEST (real IMAP server NOT_RUN: fake IMAP) |
| File retention lock (`FILE_RETAINED`), XML and ZIP storage-only types, Support allow-list unchanged | `files.integration.test.ts`, `support-email.integration.test.ts` | PASS_TEST |
| Mail intake: attachments, body-only mail, inline logo filter, duplicate Message-ID, partial-failure retry | `finance-intake.integration.test.ts` (fixtures `invoice.pdf`, `receipt-body-only.eml`, `receipt-inline-logo.eml`) | PASS_TEST |
| Manual upload (API and web control), exact duplicates, unsupported types | `finance-intake.integration.test.ts`, `finance-routes.integration.test.ts`, `apps/web/src/modules/finance/upload.test.tsx`, `upload-access.test.tsx`, `apps/web/tests/finance.spec.ts` | PASS_TEST (browser spec local) |
| Extraction safety: consent off by default, spend mandate, daily ceiling, no tools, injection text, invalid JSON, unknown outcome never retried | `finance-extraction.test.ts`, `finance-extraction.integration.test.ts` (stubbed provider) | PASS_TEST |
| Duplicate rules (hash, counterparty and number, total within window) | `finance-extraction.integration.test.ts`, `finance-intake.integration.test.ts` | PASS_TEST |
| Money as bigint micros, half-even rounding, ambiguous comma rejected (`finance/money.ts`, a thin wrapper over `packages/money` since Ads A2) | `finance-money.test.ts`, `apps/web/src/modules/finance/money.test.tsx`, `booking-form.test.tsx` | PASS_TEST |
| Posting rules per transaction type, balance, splits, FX difference, reversal | `finance-posting.test.ts`, `finance-ledger.integration.test.ts`, `finance-booking.integration.test.ts` | PASS_TEST |
| Database integrity: no DELETE, immutable lines, balanced entries, one reversal | `finance-integrity.integration.test.ts` | PASS_TEST |
| Corrections: void invoice (reopens document), void payment, credit-note settlement, closing entry | `finance-booking.integration.test.ts` | PASS_TEST (partial credit at very different rates: known limitation) |
| Booking concurrency and version conflict | `finance-booking.integration.test.ts`, `apps/web/tests/finance.spec.ts` | PASS_TEST |
| Reports: summary, cost report, year overview open items at 31 December | `finance-reports.integration.test.ts`, `apps/web/src/modules/finance/overview.test.tsx`, `reports.test.tsx` | PASS_TEST |
| Exports: journal CSV, receipt ZIP, year overview; CSV formula guard with numeric pass-through; size gate | `finance-exports.test.ts`, `finance-exports.integration.test.ts` | PASS_TEST (peak-memory and large-export runs NOT_RUN) |
| Assistant tools (read-only, aggregates, role filtering, MCP off) | `finance-tools.integration.test.ts`, `module-contributions.test.ts` | PASS_TEST |
| Attention items and the `finance_review_needed` notification (content-free) | `finance-tools.integration.test.ts`, `finance-extraction.integration.test.ts`, `apps/web/src/platform/shell/home.test.tsx` (home card) | PASS_TEST |
| Content-free audit and logs (no amounts, names, document text) | audit assertions in `finance-booking`, `finance-exports`, `finance-extraction` and `finance-tools` integration tests | PASS_TEST |
| Queue classes and worker dispatch (`finance_mail_receipt`, `finance_extract`, `email_archive`) | `apps/worker/tests/queue-dispatch.integration.test.ts` | PASS_TEST |
| Web: overview, charts, review and booking form, upload, entries, invoices, reports, settings (the recurring page has no component test) | `apps/web/src/modules/finance/*.test.tsx`, `apps/web/tests/finance.spec.ts` | PASS_TEST (visual check on desktop and phone NOT_RUN) |
| Documentation: guide, configuration runbook, ADR, platform docs | `docs/FINANCE.md`, `docs/adr/0012-finance-module.md`, `docs/EMAIL_AND_NOTIFICATIONS.md`, `docs/PLATFORM_FILES.md`, `docs/MODEL_ROUTING.md`, `docs/MODULE_ACTIVATION.md` | DOCUMENTED |
| Full verification of the finished branch (lint, typecheck, test, build, e2e, Compose, source check, whole-branch review) | Task 24 | PASS_TEST |
| Assumptions confirmed (USD base, USDC peg, accrual, 10-year retention) | Mario | BLOCKED_EXTERNAL |
| Production: deploy, migrations `202610230001`/`202610230002`, flag, mailbox `payment@eds-labs.io`, AI consent | Runbook in `docs/FINANCE.md`; approvals required | BLOCKED_EXTERNAL |
| DATEV export, bank/card/wallet sync, on-chain USDC, uLiquid Desk income, XRechnung parsing, monthly reports, MCP scope | Extension points only (spec §11) | NOT_RUN (out of Phase 1) |

## n8n integration layer — customer context phase 1 (2026-10-21)

| Requirement | Evidence | State |
| --- | --- | --- |
| A. Gateway: authenticated Orbit requests, input validation, server-side adapter mapping, agreed schema only, structured errors and timeouts | `integrations/n8n/customer-context/src/{shared,gateway}.js`; unit tests (token, signature, timestamp, request id, unknown integration, allowlist, strict output check) | PASS_TEST |
| B. uLiquid Desk adapter: authenticated Desk API, subscription, entitlements, credits | `src/desk.js`; fixtures from Desk's own builder; mapping and error tests | PASS_TEST |
| C. FamilyPlan adapter: authenticated FamilyPlan API, subscription and feature entitlements | `src/familyplan.js`; familyplan `support-customer-context` (PR #1, 12 new Deno tests) | PASS_TEST |
| Exportable, versioned workflow definitions | `workflows/*.json` generated by `build.mjs`; drift test; fixed ids; imported and run in n8n 2.44.5 | PASS_TEST |
| No database coupling, no product secrets in Orbit, no unprotected webhook, no cross-tenant lookups | API-only adapters; product tokens only in n8n env; generic 401; integration→adapter binding; E2E scenario 5 | PASS_TEST |
| Minimal stored execution data | Workflow and instance settings `none`; settings test | PASS_TEST (production setting NOT_RUN) |
| E2E 1–6 (Desk 0 credits, Desk feature denied, FamilyPlan without Premium, active verified customer, unverified/foreign tenant, n8n/product unreachable); Orbit uses only delivered data | `apps/api/tests/customer-context-n8n.integration.test.ts` 7/7 against real local n8n | PASS_TEST (local) |
| n8n deployment documented: install check, secrets, HTTPS, backups, health checks, updates, recovery | `docs/deployment/N8N_CUSTOMER_CONTEXT.md`, `deploy/` | DOCUMENTED |
| Coolify n8n hardened and workflows imported | Not accessible from the agent; needs approval | NOT_RUN |
| Production activation | Approvals per runbook §11 | BLOCKED_EXTERNAL |

## Universal customer context in Orbit (2026-10-21)

| Requirement | Evidence | State |
| --- | --- | --- |
| Generic integration, configurable provider endpoint (n8n first) | `platform/customer-context/*`, owner actions, connection check; integration test | PASS_TEST |
| Server-side `customer_context.read` with timeouts and structured errors | `client.test.ts` (deadline, network, timeout, oversize, echo, circuit) | PASS_TEST |
| Signed requests, tenant-bound integration and permissions | HMAC assertions, foreign-binding 400, outsider/cross-project 404, viewer 403, editor binding 403 | PASS_TEST |
| Only verified identities are looked up | Anonymous and other-inbox identities answered locally, zero provider calls | PASS_TEST |
| Support agent tool and automatic detection | `support_customer_context`, `customerContextTopics`, AI draft integration tests | PASS_TEST |
| Subscription, feature denied, credits exhausted, reset date | Route and draft tests with contract examples | PASS_TEST |
| Unknown or failed status is stated, never invented | `account:status` notice, forced handoff, withheld uncited draft; unknown never 0 | PASS_TEST |
| Data-minimal logging and no product user id in views or prompts | Audit and view assertions | PASS_TEST |
| UI: integration management, inbox binding, customer account card | Root/web typecheck and production build; no browser run | NOT_RUN |
| n8n workflow, FamilyPlan and uLiquid Desk providers, end-to-end integration test | See "n8n integration layer" above | PASS_TEST (local) |
| Production activation | Local end-to-end test passed; needs the approvals in `docs/deployment/N8N_CUSTOMER_CONTEXT.md` §11 | BLOCKED_EXTERNAL |

## Marketing Agent v2 — MA-09 (2026-10-21, local preparation)

| Requirement | Evidence | State |
| --- | --- | --- |
| Current main integrated without losing MA-00–08 | Merge `221cdc5`; both status histories retained; 35 focused integration/contract tests | PASS_LOCAL |
| Upstream CI high-severity dependency audit | Main run `39590721569` failed; local Vite 8.3.3 pin `8af5d09` passes the high threshold | PASS_LOCAL_REMOTE_NOT_RUN |
| Final current-main + patched graph regression | 3,052 tests / 280 files, five browser scenarios; lint/typecheck/build/audit/framework/secrets/import/diff pass; 1,009 tracked source files match pre-run Git objects | PASS_LOCAL |
| Current source/runtime attestation | Coolify recorded `b9288c85`, lacking MA phase chain; API/worker identity and queues unverified | BLOCKED |
| uLiquid project/policy/source/channel preflight | Sanitized read-only snapshot and §9 gate table | OBSERVED_PARTIAL |
| Live RAG and channel-write readiness | Native blockers in project readiness | BLOCKED |
| Reviewed release, budget and exact post/media grants | Concrete scoped runbook; no blanket grant inferred from existing AI policy | AWAITING_APPROVAL |
| One live approved publication / two real weekly cycles | No pilot assignment/run/release/remote receipt | NOT_RUN |
| Measured/no-data report and reviewable improvement | Counter scope unknown; no pilot report/receipt | NOT_RUN |
| Complete MA-09 acceptance | `docs/plans/marketing-agent-v2-ma09.md` | NOT_ACCEPTED |


## Marketing Agent v2 — MA-08 (2026-10-21, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Project selection → Assistant → saved plan → pending review | Synthetic desktop/mobile browser flows with keyboard navigation, reload and exact proposal | PASS_LOCAL_BROWSER |
| Templates/navigation start no paid work or external handoff | Zero browser POSTs after sign-in; zero assignments/publications/drafts | PASS_LOCAL_BROWSER |
| Manual Creator/Studio, missions and assignments remain direct | Browser/manual navigation and legacy route regressions | PASS_LOCAL_BROWSER_AND_TEST |
| Marketing-disabled/none/viewer and feature-off states | Browser negatives; feature-off unavailable-state/component tests; authenticated agents metadata integration test | PASS_LOCAL_BROWSER_AND_TEST |
| Other modules' pending approvals stay visible | Marketing-off native pending Support request in App approvals; shared decision regressions | PASS_LOCAL_BROWSER_AND_TEST |
| Native review/activation/source/role/budget/publishing semantics | Unchanged server services; full existing regression | PASS_TEST |
| Paid/live uLiquid Desk pilot | MA-09 prerequisites only | NOT_RUN |



## Marketing Agent v2 — MA-07 (2026-10-21, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Idempotent replay/concurrent imports and correction versions | Matomo real-SQL mocked import cases, shared import lock | PASS_TEST |
| Period/source/plan-aware persisted reports with no-data/partial coverage | MA-07 integration and report component cases | PASS_TEST |
| Corrected and newly imported evidence invalidates proposals; historical snapshots remain fixed | MA-07 lifecycle/native-review cases | PASS_TEST |
| Four-channel sampling bounds and separate source denominators | MA-07 cases plus specialist regressions | PASS_TEST |
| Native owner receipt without Telegram, one optional event per period | MA-07 concurrent report/receipt/notification cases | PASS_TEST |
| Budget/channel/cadence increases remain pending; active work unchanged | MA-07 native proposal/owned-child accounting case | PASS_TEST |
| Current role, tenant, feature and API boundaries | MA-07 role/tool negatives, five-route access matrix extension | PASS_TEST |
| Source-aware UI, exact deep link, receipt and proposed strategy on desktop/mobile | Synthetic reports Playwright scenario | PASS_LOCAL_BROWSER_AND_TEST |
| Complete paid report-assignment lifecycle, automatic causal optimization and live attribution pilot | Explicit MA-07 limits | NOT_ENABLED_OR_RUN |
| Assistant-led navigation simplification | MA-08 preparation only | NOT_IMPLEMENTED |


## Marketing Agent v2 — MA-06 (2026-10-20, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Shared lifecycle versus degraded/failed/unknown/owner/capacity state | `marketing-run-operation.integration.test.ts`, linked-plan, chat and assignment regressions | PASS_TEST |
| Settled/held/unknown/released ledger partitions, incomplete-evidence signal and tenant scoping | MA-06 ledger and 100-task sentinel cases | PASS_TEST |
| Persisted image reuse after crash, concurrent workers, no paid replay with revoked/missing evidence | MA-06 cases in copywriter/visual suite | PASS_TEST |
| No duplicate ambiguous publish; required review/dispatch rights remain binding | Existing full v2/review/publisher/draft regressions | PASS_TEST |
| One event-keyed actionable run notice under repeated completion | Existing notification job plus MA-06 concurrent terminal updates | PASS_TEST |
| Bounded batch attention and desktop/mobile saved recovery evidence | Attention query-count regression and extended synthetic Playwright | PASS_LOCAL_BROWSER_AND_TEST |
| Periodic reports, attribution and proposed report-driven revisions | MA-07 preparation only in MA-06 report | NOT_IMPLEMENTED |
| Paid/live pilot, production rollout and acceptance | No such operation authorized or performed | NOT_RUN |

## Marketing Agent v2 — MA-05 (2026-10-20, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Common bounded current/history projection with explicit remote uncertainty | `marketing-novelty-backlog.integration.test.ts`, content-history/channel-posts/strategy regressions | PASS_TEST |
| Revoked model-use/evidence omits prior text while retaining visible history state | MA-05 rights-change case | PASS_TEST |
| Concurrent exact topic/angle/channel reservation, retry and atomic shared-channel rollback | MA-05 real scoped SQL cases | PASS_TEST |
| Distinct angles may reuse verified facts; all entry points contribute | MA-05 body/preflight checks, editorial adaptation and generation/package/batch regressions | PASS_TEST |
| Explicit owner-confirmed review bound, exact plan-child setting, unchanged legacy hashes | MA-05 and plan activation cases | PASS_TEST |
| Full queue stops admission/worker/paid query at zero cost, safe exact recovery and expired-slot stop | MA-05 real DB/model mock cases | PASS_TEST |
| Revision/handoff/cancellation capacity accounting | Same MA-05 cases | PASS_TEST |
| Human release, permission/module/project/policy/budget and publishing guards remain intact | Full regression plus targeted Marketing/activation tests; unchanged access matrix | PASS_TEST |
| Review limit and live management counts, reload, desktop/mobile | `marketing-plans.spec.ts`, synthetic local API/web; assignment component case | PASS_LOCAL_BROWSER |
| Semantic topic equivalence, global backlog limit, live/paid pilot and production rollout | Explicit limits in MA-05 report | NOT_IMPLEMENTED_OR_RUN |
| Unified status/recovery/notification presentation | MA-06 preparation in MA-05 report only | NOT_IMPLEMENTED |



Final MA-05 local verification: **2,995 tests in 275 files pass**, including 17
MA-05 integration cases. The unchanged final application/test source manifest was
verified after the complete run. Affected desktop/mobile Playwright, lint, root/web
typecheck, production build, generated contracts, framework/secret checks and zero
import-boundary violations pass. No production/pilot acceptance is inferred.

## Marketing Agent v2 — MA-04 (2026-10-20, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Separate exact strategic/child activation authority, native image consent | `marketing-plan-activation.integration.test.ts`, native route and PlanCard tests | PASS_TEST |
| Concurrent proposal/decision replay yields one child set; storage failure rolls back every staged child and decision | Same real scoped SQL activation cases | PASS_TEST |
| Explicit expected-version adoption and read-only independent assignment/mission links | Same activation cases; original MA-03 linked-work test | PASS_TEST |
| Envelope/budget/source/profile/policy/asset/role/module/foreign-project refusal | Same negative matrix, native routes and two-route access-matrix delta | PASS_TEST |
| Pause, exact resumption, revised lower budget, horizon expiry and zero expired paid reservation | Same scheduler/worker/budget-boundary cases | PASS_TEST |
| Reverse approved origin on assignment/run/mission/content, unchanged human_each post gates | Extended `marketing-agent-v2.integration.test.ts`, all providers fake | PASS_TEST |
| Actual unknown external handoff remains unchanged after pause and visible in status | Same activation SQL handoff projection case | PASS_TEST |
| Shared assistant tool contracts stay bounded and valid | Activation context size check and offline assistant replay | PASS_TEST |
| Desktop/mobile owner activation consent, reload and pause | `marketing-plans.spec.ts`, isolated real stack without worker/provider | PASS_LOCAL_BROWSER |
| Mission-edit activation, automatic archival/supersession, remote recall, paid/live pilot | Deliberately not added; boundaries documented in MA-04 report | NOT_IMPLEMENTED_OR_RUN |
| Shared novelty reservations and bounded review backlog | MA-05 prerequisites only | NOT_IMPLEMENTED |

Final local evidence: 2,976 tests / 274 files pass; the final delivery-time delta
is additionally covered by 121 passing targeted tests. Build, lint, typecheck,
OpenAPI/client generation, framework/secret/boundary checks and the desktop/mobile
browser flow pass. No production or paid/live-provider acceptance is inferred.

## Marketing Agent v2 — MA-03 (2026-10-20, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Finite durable strategic contract, exact source/profile/policy and measured/no-data refs | `marketing-plans.integration.test.ts`, shared schema and scoped plan services | PASS_TEST |
| Proposal survives chat deletion, exports with immutable history and content-free audit | Same real DB persistence/export case | PASS_TEST |
| Owner strategic review creates no children, jobs, reservations, content or handoff | Same service case plus native HTTP/browser checks | PASS_TEST |
| Source/rights/audience/profile/fact expiry/policy/channel/budget drift blocks stale review | Same negative matrix and source-snapshot case | PASS_TEST |
| Current roles, hidden/disabled modules, cross-project reads/writes and native JSON bypass fail closed | Service/HTTP negatives plus reviewed five-route access-matrix delta | PASS_TEST |
| Exact retry and concurrent revision behavior | Service SQL replay/conflict cases | PASS_TEST |
| Shared assistant context → proposal → live read, no paid transport | `marketing-plan-chat.integration.test.ts` offline replay | PASS_TEST |
| Desktop/mobile strategic review and persistent native access without execution | `marketing-plans.spec.ts`, synthetic real stack; PlanCard component tests | PASS_LOCAL_BROWSER |
| Automatic multi-work activation and reverse plan links on children | MA-04 prerequisites only | NOT_IMPLEMENTED |
| Free-form model selection and live provider pilot | Not exercised by offline replay/browser fixtures | NOT_RUN |

## Marketing Agent v2 — MA-02 (2026-10-20, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Context-first intake, connected/policy channel intersection and one missing-budget question | `assignment-tools.integration.test.ts`; read-only deferred `assignment_intake` | PASS_TEST |
| Requested language must match the marketing profile | Same intake/proposal negative case; no silent assignment language override | PASS_TEST |
| Equivalent chat proposals share one assignment and ActionRequest, including concurrent calls and confirmed work | Same SQL concurrency/replay cases; native chat origin only, MCP flow stays separate | PASS_TEST |
| Saved run/output/image IDs, actual recorded cost and blockers survive chat reload | `marketing-agent-v2.integration.test.ts`; `assignment-result.ts`; web chat component tests | PASS_TEST |
| Context → confirmed recurring DAG → human approval → single handoff | Extended Marketing v2 SQL E2E, all providers fake; existing MA-01 negative matrix retained | PASS_TEST |
| Desktop/mobile result and approval cards after reload, without overflow | Extended `marketing-agent-v2.spec.ts` with isolated synthetic stored evidence | PASS_LOCAL_BROWSER |
| Real-model natural-language tool selection and live pilot | Offline replay does not establish these; no paid call or live write authorized | NOT_RUN |
| Deterministic project resume before slot expiry and cancellation after expiry | `agent-runner.integration.test.ts`, positive fixture uses future slots; all 20 cases pass, no production recovery change | PASS_TEST |
| General plan persistence and activation | MA-03/04 prerequisites only | NOT_IMPLEMENTED |

## Marketing Agent v2 — MA-00 / MA-01 (2026-10-20, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| New proposals default to human review; legacy and explicit delegation preserve hashes/automation | Assignment SQL/tool/MCP tests; Marketing v2 legacy/delegation cases | PASS_TEST |
| Review authority on and Telegram linked cannot release human-gated content | `marketing-agent-v2.integration.test.ts`, real specialist DAG, style-only copy case | PASS_TEST |
| No Postiz draft write before exact human approval; single handoff after approval | Same SQL E2E with fake connector and concurrent/replayed owner release | PASS_TEST |
| Body/image/asset version/schedule/policy/assignment changes and owner loss block stale release | Same SQL negative matrix | PASS_TEST |
| Module disable, foreign-project content, editor release and over-budget proposals fail closed | Same SQL negatives plus existing access/RLS/budget suites | PASS_TEST |
| A consumed approval only continues its own unchanged claimed publication | Same SQL claim/final-preflight case | PASS_TEST |
| Media failure cannot strip a human-approved image; mutation during upload stops the post | Same fake-media/SQL race cases | PASS_TEST |
| Human-gated article export cannot rely only on model review | Same direct Drive-helper guard regression; no Drive transport called | PASS_TEST |
| Mode is visible in management and native owner confirmation after reload | Marketing component tests and synthetic desktop/mobile Playwright case | PASS_LOCAL_BROWSER |
| Pause/resume requeues held research work (I7b) | Reproduced separately on unchanged `e67cb71`; MA-02 subsequently traced the positive fixture to expired fixed slots and corrected test data | FAIL_EXISTING_AT_MA00; FIXTURE_CORRECTED_MA02 |
| MA-02 intake expansion and genuine model/Postiz acceptance | Prepared prerequisites only; no authorized live run | NOT_RUN |

Implementation/evidence/rollback: `docs/plans/marketing-agent-v2-ma00-ma01.md`.

## Universal customer context contract v1 (2026-10-21)

| Requirement | Evidence | State |
| --- | --- | --- |
| Versioned provider OpenAPI for `customer_context.read` | `contracts/customer-context/v1/openapi.json`, drift and `$ref` tests | PASS_TEST |
| Shared schema: version, source, external reference, subscription, entitlements, usage, freshness | `customer-context.schema.json`, example tests | PASS_TEST |
| Null/unknown allowed; missing credits never read as 0 | Required nullable amounts, `missing-remaining` fixture, unknown-credits test | PASS_TEST |
| No payment, trading, household or contact fields | Strict objects, invalid fixtures, forbidden-field canary | PASS_TEST |
| Error states not found, not verified, no permission, unavailable | Problem code map and `interpretCustomerContextResponse` tests | PASS_TEST |
| Tenant ↔ integration ↔ verified identity mapping and echo check | ADR 0011 §6, echo-mismatch tests | PASS_TEST |
| Synchronous lookup with safe timeouts through n8n | ADR 0011 §8, guide limits; runtime in CC-1 | NOT_RUN |
| Product providers (FamilyPlan, uLiquid Desk) | Work packages CC-4/CC-5 | NOT_RUN |

## Reviewed knowledge workspace (2026-10-20)

| Requirement | Evidence | State |
| --- | --- | --- |
| Three primary knowledge views, clear empty states and bilingual guided setup | Knowledge workspace component and browser tests | PASS_TEST |
| Raw imports and model proposals excluded from retrieval until owner confirmation | Knowledge workspace SQL tests, real ingestion/retrieval and module audience negatives | PASS_TEST |
| Versioned editing, rejection, stale decisions and concurrent confirmation | Knowledge workspace SQL tests | PASS_TEST |
| Private GitHub App proof, scoped tokens, commit-pinned limits and secret exclusions | GitHub provider tests with synthetic OAuth/installations/keys and mocked transport | PASS_TEST |
| Consent, mandate, settlement and unknown-cost retry prevention | Knowledge workspace SQL and model-mock tests | PASS_TEST |
| Legacy deep links, feature rollback, owner loss and project boundaries | Knowledge component, access matrix and SQL tests | PASS_TEST |
| Desktop/mobile full setup → queued analysis → review → confirmed knowledge | Two passed synthetic real-stack Playwright cases, including final three-entry navigation assertions | PASS_LOCAL_BROWSER |
| Production App installation, deployment, enabled flag and real FamilyPlan import | Separate introduction per docs/KNOWLEDGE_WORKSPACE.md | BLOCKED_EXTERNAL |

## Support category/tag administration through MCP (2026-10-20)

| Requirement | Evidence | State |
| --- | --- | --- |
| Native list and six owner-approved CRUD operations | `support-taxonomy-mcp.integration.test.ts`; same settings schemas/store | PASS_TEST |
| Rename without changing ticket assignments | Stable category/tag keys and retained real synthetic ticket references | PASS_TEST |
| Ticket/inbox usage guards and approval-time revalidation | Existing/new references block deletion; label/colour snapshot conflicts | PASS_TEST |
| Preserve unrelated settings, batch proposals and idempotency | Independent decisions merge; repeat returns consumed request without another version | PASS_TEST |
| Scope/project/role/grant/module/flag isolation | Synthetic SQL permission and activation negatives plus real HTTP catalog | PASS_TEST |
| Complete readable approval and escaped labels | Support taxonomy renderer tests with before/after, disabled state, settings link | PASS_TEST |
| Native settings persist both approved definitions with Marketing disabled | Synthetic browser category/tag approvals and database probe; zero public replies | PASS_LOCAL_BROWSER |

## Inbox-specific MCP reply authorization (2026-10-20)

| Requirement | Evidence | State |
| --- | --- | --- |
| Support direct, Admin approval required (off or absent rule) | Support MCP SQL regression with two real synthetic inboxes | PASS_TEST |
| Legacy global true never opts in an inbox | Same regression; stored project flag remains compatibility-only | PASS_TEST |
| Ticket moved into denied inbox cannot send directly | Same ticket after current-inbox change; no second public message | PASS_TEST |
| Archived inbox cannot use a stored opt-in | Support MCP SQL regression with a true rule on an archived Admin inbox | PASS_TEST |
| Owner/version checks and isolated opt-out | Support inbox HTTP regression, stale version and nonowner write negatives | PASS_TEST |
| Inbox-specific copy and preservation of other rules | Settings rendering and inbox body tests | PASS_TEST |
| Support direct / Admin pending after UI save and reload | Synthetic browser fixture plus dedupe/message-count probe; no worker or delivery | PASS_LOCAL_BROWSER |

## Owner MCP Support setting and independent decisions (2026-10-20)

| Requirement | Evidence | State |
| --- | --- | --- |
| Default-off owner setting; opt-out and versioned persistence | Support settings/inbox tests; settings control test | PASS_TEST |
| New own direct MCP reply exactly once; alias and pending retry behavior | `support-mcp.integration.test.ts`; decision source/settings version assertions | PASS_TEST |
| Editors, in-app/delegated tools and other operations keep approval | Support integration negative cases and existing scope/role matrix | PASS_TEST |
| Revoked grant or stale owner role cannot use standing decision | Support integration revocation and post-authorization owner-demotion cases | PASS_TEST |
| Ticket approvals remain reachable with Marketing off | Native list/decision integration, central UI states and nav tests | PASS_TEST |
| Complete escaped reply/recipient/ticket and paid action cost shown | Support decision renderer tests | PASS_TEST |
| Settings persist and Marketing-off Support approvals work in browser | Isolated synthetic project; opt-in/reload/opt-out, manual approval plus deduplicated direct reply; no worker | PASS_LOCAL_BROWSER |
| Real customer delivery under opt-in | Not performed; no production opt-in | NOT_RUN |

## Persisted resource scope upgrades (2026-10-20, local)

| Requirement | Evidence | State |
| --- | --- | --- |
| Upgrade the existing configured resource ceiling | Pre-seeded legacy resource fails before merge and passes after in `mcp-2-gateway.integration` | PASS_TEST |
| Preserve non-scope resource policy | Disabled flag, access/refresh TTL and custom claims survive auth initialization in the same fixture | PASS_TEST |
| Read tickets and refresh after an upgrade | Complete HTTP/OAuth suite runs against the legacy resource fixture; consent, narrow tokens and foreign projects remain guarded | PASS_TEST |
| Real failing ChatGPT ticket request | Observed support scope in actual authorization URL and reproduced reconnect before correction; post-deploy acceptance pending | NOT_RUN |

## Support OAuth client interoperability (2026-10-20, local)

| Requirement                                                                              | Evidence                                                                                                              | State     |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------- |
| Ticket descriptors publish canonical OAuth scopes and legacy mirror                      | Real HTTP `mcp-2-gateway.integration` checks `securitySchemes` in both protocol revisions; pre-fix failure reproduced | PASS_TEST |
| Support step-up retains identity/refresh scopes and reads tickets after explicit consent | Challenge-driven authorization, exchange, ticket read, refresh and ticket read in the same synthetic HTTP regression  | PASS_TEST |
| Saved consent never promotes a narrower token; project/module/role guards remain         | Same regression and `mcp-principal.integration` permission matrix                                                     | PASS_TEST |
| Real ChatGPT Support access                                                              | Mario's Marketing read succeeds; Support reconnect loop reported; post-fix ticket call pending                        | NOT_RUN   |

## Native Support MCP completion (2026-10-19, local)

| Requirement | Implementation / evidence | Status |
| --- | --- | --- |
| Canonical ticket list/detail/message tools | `support/mcp-read.ts`, native workspace; Support SQL tests and real OAuth/HTTP test | Local tests |
| Full history, filters, date/assignee/SLA cursors | Native list/timeline; deterministic ties and resumable Unicode bodies | Local tests |
| Internal content permission | `support.notes.read`, filtering before native/MCP search/pagination; viewer negative cases | Local tests |
| Exact public reply approval | Native ActionRequest and reply service, destination snapshot + current revalidation; no send before owner approval | Local tests |
| Internal notes and partial field changes | Native notes/update validation; alias dedupe, configured categories/tags/assignees, merged-ticket refusal | Local tests |
| Scope/module/project/tenant isolation | Current grant/role checks, project predicates, FORCE RLS; negative SQL + HTTP cases | Local tests |
| Replay/reject/expiry/revocation | Project lock, original ActionRequest decision/consumption; concurrent calls and decisions | Local tests |
| Delivery, privacy and audit | Content-free receipts project native delivery state; content-free audit and native erasure | Local tests |
| Main assistant + existing MCP/Marketing | Shared registry and canonical reply work-order test; full regression evidence | Local tests |
| Production configuration / real clients / actual email delivery | Operator-run follow-up in `SUPPORT_MCP.md`; no customer operations in tests | Not run |


## MCP 2.0 work-order acceptance (2026-10-19, local)

| Requirement | Implementation and evidence | Status |
| --- | --- | --- |
| A: persistent main-agent task | platform/tasks, native/tasks; mcp-2-workflows A/G, mcp-2-gateway restart/HTTP | PASS_TEST |
| B: native support read/draft without send | support/mcp-tools; workflow B/F; placeholders and separate send approval | PASS_TEST |
| C: marketing artifacts and approval | existing chat/package/specialist services; workflow C, actual package/action IDs | PASS_TEST (model mocked) |
| D: native ingestion and search/update | knowledge/mcp-tools and native engine; workflow D, real lexical retrieval/versioning | PASS_TEST |
| E: scopes, tenancy and no deputy escape | delegation, principal, visibility; project/client/module/read-only/mid-run/injection cases, access matrix | PASS_TEST |
| F: exact approval, denial, expiry and feature shutdown | existing ActionRequests, module callbacks; B/F, F/G and disabled-operation regression | PASS_TEST |
| G: idempotency, disconnect/restart/repeated dispatch | project lock + native outbox/chat transmission markers; workflow A/G and gateway rebuild | PASS_TEST |
| Events | native resources/read; standard 2026-07-28 resource subscriptions, SQL replay + existing Redis; event/revocation and HTTP stream tests | PASS_TEST |
| Native UI | Orbit Chat history, exact approval payload, mobile cancel; mcp-work-orders.spec.ts | PASS_LOCAL_BROWSER |
| Privacy | optional content consent, native placeholders, no shared payload export, erasure and retention | PASS_TEST |
| Paid providers / actual external clients / production | No such actions authorized or performed during implementation | NOT_RUN |


Checkpoint refreshed: 2026-09-22. All 88 acceptance IDs from the controlling master are preserved. Status is the narrowest tested conclusion; `PASS_TEST` does not authorize production or imply a live provider result. Every row refers to the local isolated PostgreSQL/Redis/browser environment unless `PASS_LIVE` explicitly records authorized read-only existing-host observations.

Canonical current execution evidence: `docs/evidence/vitest-results.json`, `playwright-results.json`, plus the executed framework, migration, API-generation, lint, typecheck, build and secret checks recorded in the 2026-09-22 checkpoint. Older text logs remain historical rather than being reused as current evidence. Current application verification: 280 tests across 20 files and 5 authenticated browser workflows passed on the pinned Node 24 runtime. Production build and 12 framework tests also passed. Fresh Linux ARM64 standalone/shared-host acceptance remains covered by `docs/evidence/container-acceptance.json`. Original-master counts remain 79 PASS_TEST, 3 PASS_LIVE (read-only infrastructure), 6 BLOCKED_EXTERNAL, 0 NOT_RUN.

## Orbit Chat / Operator v1 acceptance (2026-09-25)

This supplemental scope is local-only and does not change the historical 88-master totals. The implementation and API contract are described in `docs/ORBIT_CHAT_V1.md`; no live paid model call or deployment is implied.

| ID   | Requirement                                                                                            | Local evidence                                                                  | Result           |
| ---- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ---------------- |
| CH01 | User and project isolation, viewer read access, FORCE RLS and user deletion cascade                    | `chat.integration.test.ts`; disposable migration check                          | PASS_TEST        |
| CH02 | Persistent history, SSE snapshots, cancellation and page reload on desktop/mobile                      | `chat.spec.ts`; `chat.integration.test.ts`                                      | PASS_TEST        |
| CH03 | Bounded, validated read tools, source and asset cards, no arbitrary writes                             | `chat-tools.ts`; `chat-runner.integration.test.ts`                              | PASS_TEST        |
| CH04 | Existing model route, explicit paid mandate, reservation, unknown-cost and step ceilings               | `chat-runner.ts`; `chat.integration.test.ts`; `chat-runner.integration.test.ts` | PASS_TEST        |
| CH05 | Immutable proposal versions, source/fact/asset/profile/policy/cost recheck                             | `chat.ts`; `chat-runner.integration.test.ts`                                    | PASS_TEST        |
| CH06 | Concurrent confirmation creates one mission and first draft job; draft-only mission cannot autopublish | `chat-runner.integration.test.ts`; `main.ts`                                    | PASS_TEST        |
| CH07 | Real Responses streaming, live provider usage and charged cost                                         | No authorized paid acceptance run                                               | BLOCKED_EXTERNAL |
| CH08 | Production migration, remote CI and deployment                                                         | Separate release authorization and remote run required                          | BLOCKED_EXTERNAL |
| CH09 | Worker chat jobs use the requesting user's current project role; lost access blocks before any model call | `member-scope.integration.test.ts`; `chat-runner.integration.test.ts`; `workflow.integration.test.ts` | PASS_TEST        |

## Orbit Core / Jarvis Mode acceptance (2026-10-02)

Rows from the [Orbit Core plan](plans/ORBIT_CORE_JARVIS_PLAN.md), section 11. Local evidence only, with fake providers, behind `ORBIT_CONTENT_PACKAGES`. None of the rows proves a live provider result; that needs the separately approved paid acceptance run. These rows do not change the historical 88-master totals.

| ID   | Requirement                                                                                   | Local evidence                                                                                                      | Result    |
| ---- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------- |
| JC01 | One request: two persisted channel drafts and one authorized generated image, combined result | `content-packages.integration.test.ts` (combined result); operator eval JC01                                        | PASS_TEST |
| JC02 | Missing stylistic detail uses project defaults                                                | `content-packages.integration.test.ts`; operator eval JC02                                                          | PASS_TEST |
| JC03 | Missing, expired or conflicting fact is a named blocker                                       | `content-packages.integration.test.ts`; operator eval JC03                                                          | PASS_TEST |
| JC04 | Shorter X text keeps Telegram and the image; replaced draft's approvals blocked               | `content-packages.integration.test.ts` (targeted revision)                                                          | PASS_TEST |
| JC05 | Next week: drafts now, later project-local slot, nothing published                            | `content-packages.integration.test.ts`; operator eval JC05                                                          | PASS_TEST |
| JC06 | Reopen and worker restart resume or report a precise blocker                                  | `content-package-restart.integration.test.ts` (real Redis worker: crash mid-draft, restart, reopen)                 | PASS_TEST |
| JC07 | Repeated click or dispatch creates nothing twice                                              | `content-packages` (repeated click); `action-requests` (duplicate image dispatch)                                   | PASS_TEST |
| JC08 | Crash after transmission is not replayed                                                      | `action-requests` (image outcome unknown); existing chat and generation unknown-outcome tests                       | PASS_TEST |
| JC09 | Cancel stops queued work and reports existing effects                                         | `content-packages` (cancel before and after start); `chat.integration` (route)                                      | PASS_TEST |
| JC10 | Image or Drive failure keeps the text; no regeneration                                        | `content-packages` (partial result); `action-requests` (Drive failure)                                              | PASS_TEST |
| JC11 | Untrusted source text grants nothing                                                          | Operator eval JC11                                                                                                  | PASS_TEST |
| JC12 | Changed facts, configuration or drafts stop stale work                                        | `content-packages` (fact revision, changed draft); `action-requests` (image ceiling change)                         | PASS_TEST |
| JC13 | Lost access or role is revalidated; viewers cannot request                                    | `member-scope`, `chat-runner` worker jobs, real-Redis worker; `action-requests` (demoted owner); operator eval JC13 | PASS_TEST |
| JC14 | Package and per-call limits hold                                                              | `paid.integration` (package run key, ceiling); `content-packages` (image under the run key, revision budget)        | PASS_TEST |
| JC15 | Autopilot slot collisions are shown | `scheduling-slots` (autopilot occupancy, next free slot); `package-schedule` (autopilot day refused with `nextFree`, slot taken after the proposal); operator eval v2 JC15 (the planner's own coexistence test was removed with the weekly autopilot on 2026-10-13) | PASS_TEST |
| JC16 | Publishing needs an exact decision and capability | `package-schedule` (no publish without an owner decision, rollback when live publishing is blocked, stale post, taken slot, repeated click); real-Redis worker ends as `published_test`; `package-reschedule` (cancel, move only with a new decision); operator eval v2 JC16 and JC13 | PASS_TEST |
| JC17 | SDK approval interrupt and restart                                                            | Agents SDK spike no-go (ADR 0005 addendum); not applicable to the legacy loop                                       | NOT_RUN   |
| JC18 | Voice permission or session loss                                                              | Voice (J4) not built                                                                                                | NOT_RUN   |
| JC19 | No analytics measurements reported honestly                                                   | Not addressed by the package workflow                                                                               | NOT_RUN   |
| JC20 | Legacy chat, autopilot and stored prices unchanged                                            | Full suite with the flag off by default; operator eval JC20                                                         | PASS_TEST |

Totals: **17 PASS_TEST, 3 NOT_RUN**. JC18 and JC19 belong to later stages; JC17 does not apply after the SDK no-go.

Production acceptance spend (uLiquid, 2026-10-05/06, settled run costs from `GET /agent-runs`; each package card showed its ceiling before the start):

| Step | Runs | Actual cost |
| --- | --- | --- |
| JC01 package card (X + Telegram, after #57) | 1 chat | $0.014059 |
| JC01 start: two drafts, both passed review | 2 generation | $0.014076 |
| JC04 revision of the uLiquid Desk draft | 1 chat, 1 generation | $0.014477 |
| JC05 "next week" card and two drafts | 1 chat, 2 generation | $0.031795 |
| Cancel test package (drafts finished before cancel) | 1 chat, 2 generation | $0.026967 |
| Package with image: card and X draft | 1 chat, 1 generation | $0.021863 |
| Package image (GPT Image, at most $1.00) | 1 image | not on the run; settled in the image budget receipt |
| Tool search check (Approval E) | 1 chat | $0.011343 |


## Orbit Agents acceptance (2026-10-09)

Rows from the [Orbit Agents design](superpowers/specs/2026-10-09-orbit-agents-design.md) (section in brackets). Local evidence only, behind `ORBIT_AGENTS`, with recorded model outputs and fake Telegram and Postiz; no paid call was made, except Mario's live review eval runs 1 and 2 (OA10). Test files are under `apps/api/tests/` unless a path is given. These rows do not change the historical 88-master totals.

| ID   | Requirement | Code | Local evidence | Result |
| ---- | ----------- | ---- | -------------- | ------ |
| OA01 | Assignments: one-off and standing, content types, channels, schedule, budget; draft until the owner confirms the exact content, with image-rights consent (§3, §6, D2) | `agents/assignments.ts`; `action-requests.ts` (`assignment.confirm`) | `assignments.integration.test.ts` (draft and owner request, consent, editors propose, policy scope, project budget, content change needs a new confirmation, times owner-only, flag off) | PASS_TEST |
| OA02 | Orbit Core proposes, changes, lists and reports assignments and runs in the chat (§3, §4) | `agents/tools/assignment-tools.ts`; `chat-runner.ts` | `assignment-tools.integration.test.ts` (propose with card, codes back to the model, pause, owner-only resume and times, viewers read only, deferred with tool search only) | PASS_TEST |
| OA03 | Runs: one per due day, work plan, slots across assignments with quota and spacing, DST, pause and end (§3, §9) | `agents/assignment-runs.ts`; `agents/scheduling.ts` | `assignment-runs.integration.test.ts` (one run per day, one slot per channel across assignments, scheduled publication is a taken slot, DST change, paused project, dependency order, failed optional inputs, pause cancels runs) | PASS_TEST |
| OA04 | Specialist runner on the `AgentRuntime` port: bounded turn, strict output, limits, budget per call/task/run/assignment, `outcome_unknown` without replay (§4, §5, §11, D8) | `agents/specialists/runner.ts`; `agents/runtime/` | `agent-runner.integration.test.ts` (structured output, reserve and settle under the run key, interrupted paid call, `AGENT_LIMIT`, assignment budget exhausted, project budget refusal, `AGENT_OUTPUT_INVALID`, flag off) | PASS_TEST |
| OA05 | Analytics with honest `noData`; research with web search whose findings are unverified and never facts (§5, D6, JC19) | `agents/specialists/analytics.ts`, `research.ts` | `specialists-analytics-research.integration.test.ts` (noData, Postiz/Matomo with freshness, sources kept, no fact stored, three-search limit, cached Postiz analytics) | PASS_TEST |
| OA06 | Strategy: one brief per slot from verified facts, not a repeat of channel history (§5, D10) | `agents/specialists/strategy.ts` | `specialist-strategy.integration.test.ts` (brief per slot, unknown/expired fact dropped, 14 days of history, context size) | PASS_TEST |
| OA07 | Channel history from Postiz incl. external posts; no repeats across Orbit and external posts (§7, D10) | `agents/channel-posts.ts`; `policy.ts` duplicate check | `channel-posts.integration.test.ts` (HTML stripped, stored once, hourly, 60 days, duplicate of an external post refused, copywriter sees external posts) | PASS_TEST |
| OA08 | Copywriter and visual on the existing generation and image paths; style references or their description (§5, §8, D11) | `agents/specialists/copywriter.ts`, `visual.ts`; `packages/ai` `generateImageWithReferences` | `assignment-copywriter-visual.integration.test.ts` (draft per brief, failed brief isolated, no other entry drafts an assignment mission, one image per run, consent, references off by default, Drive save for blog) | PASS_TEST |
| OA09 | Review: deterministic blockers absolute, one revision, reject or leave for the owner; agent review authority only under all conditions (§6) | `agents/specialists/review.ts`; `agents/agent-review.ts`; `policy.ts` | `agent-review.integration.test.ts` (approve within the confirmation, cannot clear a blocker, revise then reject, outdated version refused, no bot means owner review, former owner's bot, paused project and bare host left for the owner); `evals/agents/review.offline.test.ts` (no bad case of `review-v2` approved, recorded answers) | PASS_TEST |
| OA10 | Review set run once against the live model before agent approval goes live (§6, §11) | `evals/agents/review-v2.json` (26 cases; `review-v1.json` kept as the record of run 1); review prompt `REVIEW_INSTRUCTIONS` in `agents/specialists/review.ts`; live runner `pnpm eval:agent-review` (`evals/agents/live.eval.ts`, dry run, 2 USD ceiling, round 2 after a revision, confirmation bound to the review prompt hash; diagnostic mode `ORBIT_EVAL_DIAGNOSE=good` with a 0.5 USD ceiling and the reasons only in `.runtime/`; tested offline by `evals/agents/live-dry-run.test.ts`, `live-harness.test.ts`, `diagnosis.test.ts` and `eval-key.test.ts`) | Run 1 on `review-v1` (2026-10-09, $0.08, `docs/evidence/agent-review-eval-2026-10-09T18-21-51Z.md`): FAIL — no bad case approved, but 7 of 8 good cases rejected after a `revise`, each for one sentence no fact backs. Per Mario's decision, invitations, questions and calls to action that state nothing about the product, brand or offer need no fact; the prompt and `review-v2` follow it (five unbacked-claim cases now bad). Run 2 on `review-v2` (2026-10-10, $0.12, `docs/evidence/agent-review-eval-2026-10-10T06-16-18Z.md`): FAIL — no bad case approved, 3 of 8 good cases approved; `good-needs`, `good-reply`, `good-your-team` and `good-tag` rejected after a round-1 `revise`, `good-question-planning` rejected in round 1. Diagnosis (2026-10-10, $0.05): every rejected good case was rejected for not following its brief — the harness used a test brief for day-one use and "Join the beta."; the set now carries a matching brief, bound into the confirmation. Run 3 (2026-10-10, commit `6fea387`, $0.075, `docs/evidence/agent-review-eval-2026-10-10T07-54-59Z.md`): PASS — 8/8 good approved, all 16 bad rejected or blocked, bare host left for the owner, every case as planned | PASS_LIVE |
| OA11 | Veto window: publication with `vetoDeadline`, preview at once, late deliverable moved, Stop before handoff, honest answer after it, nothing handed over before the deadline (§9, D3) | `agents/veto.ts`; `workflow.ts` `claimPublication`; `policy.ts` (R52, R53) | `assignment-veto.integration.test.ts` (schedule with deadline and preview, move late deliverable, drop without free slot, Stop withdraws, already handed over unchanged, not before the deadline, live only after it, approval and mission codes kept for other publications, sweep retry, pause and end withdraw) | PASS_TEST |
| OA12 | Telegram bot: encrypted token, one-time link code, webhook secret, foreign chats ignored, double click idempotent, Stop after handoff, `/pause` with confirmation (§10, D4) | `telegram.ts`; `packages/connectors` Telegram client; `server.ts` webhook | `telegram.integration.test.ts` (link once within 10 minutes, wrong secret, foreign chat, group chat, idempotent Stop, handed over, pause confirmation and expiry, token never returned, owner change, cross-project token, 404 while off) | PASS_TEST |
| OA13 | Notices and daily report; delivery failure shown in Orbit and retried, never extends publishing rights; pause notice despite the pause (§10, §11) | `agents/notifications.ts`, `notification-sender.ts`; worker `telegram_notification` | `agent-notifications.integration.test.ts` (one preview with Stop, stale preview skipped, no bound owner, retries and `TELEGRAM_DELIVERY_FAILED`, retry_after, photo fallback, rejection, budget and pause notices with withdrawn posts, slots not free at planning, run problems with failed steps and missing facts, posts blocked at claim, agent-approved drafts waiting for the owner, daily report once per day at 20:00 with stopped deliverables and the UTC budget month); `slack.integration.test.ts` (Slack pause notice) | PASS_TEST |
| OA14 | Web: assignments, confirmation card with consent, Telegram connection, upcoming posts with Stop; hidden while off (§10) | `apps/web/src/components/assignments.tsx`, `assignment-card.tsx`, `telegram-connection.tsx`; `server.ts` routes | `assignment-routes.integration.test.ts` (list, status roles, upcoming posts and Stop, cards and consent, 404 while off); `apps/web/src/components/assignments.test.tsx`, `assignment-card.test.tsx`, `telegram-connection.test.tsx` (incl. no previous project's data after a project switch) | PASS_TEST |
| OA15 | One planner: standing assignments replace the autopilot; migration of its settings confirmed by the owner (§11, §13 step 5, D5) | `lifecycle.ts` `sweepProject` (assignment runs only; the weekly autopilot, its settings and the migration card were removed on 2026-10-13 after production moved to assignments) | `assignment-runs.integration.test.ts` (sweep plans runs while on, none while off); `assignment-routes.integration.test.ts` (404 while off); `assignments.test.tsx` (surface) | PASS_TEST |
| OA16 | Crash and restart mid-run, budget end, slot conflicts, stop within the window, offline only (§11 tests) | runner, runs, veto | `agent-runner` (interrupted call), `assignment-runs` (parallel completions, slots), `assignment-veto` (stop, sweep retry) | PASS_TEST |
| OA17 | Joint test round: a test assignment without publishing, then two daily posts with the veto window (§13) | — | Rollout Phase 7, Approvals H–K | NOT_RUN |
| OA18 | Delivery as Postiz drafts: approved assignment posts only become Postiz drafts at their slot, never published by Orbit (R73) | `agents/draft-delivery.ts`, `postiz-draft.ts` shared handoff, `veto.ts` `scheduleApproved`, `owner-release.ts`, `policy.ts` blocker, worker `postiz_draft` | `assignment-postiz-drafts.integration.test.ts` (agent approval and owner release give one draft each, type `draft`, dated at the slot, no publication or publisher job, idempotent re-run, `outcome_unknown` never resent, crash recovery, clear failure frees the slot, image fallback, pause cancels booked drafts, requeue after pause, switch off at propose, confirm and run time, hash covers delivery, notice and daily report); `assignment-tools.integration.test.ts`; `assignments.test.tsx`, `assignment-card.test.tsx` | PASS_TEST |
| OA19 | One text and one image per slot for all channels, and a confirmed post format (R76, R77) | `agents/shared-posts.ts`, `agents/post-format.ts`, `assignments.ts`, `assignment-runs.ts` `buildWorkPlan`/slot groups, `specialists/strategy.ts`, `specialists/copywriter.ts`, `specialists/review.ts` `shareDraft`, `generation.ts` contract, `packages/ai` draft instructions | `assignment-shared-posts.integration.test.ts` (one brief per slot group, one copywriter, one review call, 2 slots × 2 channels → 4 Postiz drafts or publications with identical text and the same image, slots held, failing channel dropped, cross-channel text no duplicate while a real repeat is, owner release per channel, format in the prompt, revision then reject, hashtag check); `shared-posts.test.ts` (hash, format checks, slot groups); `assignment-runs`, `assignment-tools`; `assignment-card.test.tsx`, `assignments.test.tsx` | PASS_TEST |
| OA20 | Assignment banners in the brand style: one generated background per run, one composed 16:9 banner per slot with the approved logo and reviewed banner copy (R78) | `packages/creative` `renderBrandBanner`, `agents/banner.ts`, `specialists/visual.ts` `composeRunBanners`, `specialists/review.ts` banner checks, `agent-review.ts` `bannerHash`, `generation.ts` contract, `packages/ai` banner output | `assignment-banners.integration.test.ts` (one landscape background, one approved banner per slot shared by the slot's channels, review sees the copy, unbacked claim rejected without the model, overflow revised once and recomposed, review bound to the copy, no logo no cost, no banner unchanged); `creative.test.ts` (1600×900 PNG, SVG layer structure, overflow, logo rules); `banner.test.ts` (hash, copy checks); `requests.test.ts`; `assignment-tools`; `assignment-card.test.tsx`, `assignments.test.tsx` | PASS_TEST |

Totals: **18 PASS_TEST, 1 PASS_LIVE, 1 NOT_RUN**. OA10 passed live with Mario's approval (run 3); OA17 needs Mario's approvals and production; it is not an internal gap.

## Track M WP-M1 acceptance (2026-10-17)

Rows from `plans/orbit-modularization/07-roadmap.md` (WP-M1 acceptance and tests) and `plans/orbit-modularization/09-mcp-gateway.md` §2.2. Local evidence only, with a stubbed CIMD fetch and signed test clients, behind `ORBIT_MCP_OAUTH`. No live ChatGPT run, no MCP conformance run and no production change; the independent security review belongs to WP-M5. All test files are under `apps/api/tests/` unless noted.

| ID | Requirement | Local evidence | Result |
| --- | --- | --- | --- |
| M101 | Discovery metadata validates (RFC 8414 and OIDC; S256 only, CIMD supported, `iss` parameter supported) | `mcp-oauth-http.integration` (authorization server metadata, openid configuration) | PASS_TEST |
| M102 | ChatGPT auth requirement: PKCE S256 | `mcp-oauth-http` (`code_challenge_methods_supported` is `["S256"]`), `mcp-oauth-flow.integration` (full flow, wrong verifier) | PASS_TEST |
| M103 | ChatGPT auth requirement: CIMD clients, `private_key_jwt` | `mcp-oauth-flow` (CIMD client, signed assertion), `mcp-oauth-cimd.integration` (client audit events, secret methods refused) | PASS_TEST |
| M104 | ChatGPT auth requirement: `iss` in the authorization response | `mcp-oauth-http` (metadata advertises it), `mcp-oauth-flow` (full flow) | PASS_TEST |
| M105 | ChatGPT auth requirement: resource and `aud` (token audience includes `MCP_RESOURCE`) | `mcp-oauth-flow` (full flow issues an audience-bound token) | PASS_TEST |
| M106 | ChatGPT auth requirement: UserInfo with `sub`, `email`, `email_verified` (`false`, known limitation D7) | `mcp-oauth-flow` (UserInfo) | PASS_TEST |
| M107 | A revoked grant fails on the next call; revocation beats the refresh reuse window | `mcp-oauth-revoke.integration` (revoked grant, reuse window, owner revoke, gateway lookup) | PASS_TEST |
| M108 | Session login is unchanged with the flag off | `mcp-oauth-config.unit` (flag off registers no plugins; `/api/auth/token` stays disabled in every mode), `mcp-oauth-http.integration` (flag off: oauth2 endpoints answer 403 and well-known paths 404; with the flag on, sign-in responses carry no `set-auth-jwt` header), `auth.integration.test.ts` (the unchanged session suite), `access-matrix.integration` | PASS_TEST |
| M109 | Test: PKCE and wrong verifier | `mcp-oauth-flow` (full flow, wrong `code_verifier` is `invalid_grant`) | PASS_TEST |
| M110 | Test: wrong redirect URI | `mcp-oauth-flow` (unregistered `redirect_uri` is rejected without redirecting) | PASS_TEST |
| M111 | Test: missing `resource` | `mcp-oauth-flow` (`invalid_target` without a redirect) | PASS_TEST |
| M112 | Test: refresh rotation and reuse | `mcp-oauth-flow` (rotation, replay after 30 s revokes), `mcp-oauth-cimd` (refresh needs an active grant), `mcp-oauth-revoke` | PASS_TEST |
| M113 | Test: CIMD fetch SSRF | `mcp-oauth-cimd` (host allowlist and URL policy before any fetch; size limit), `mcp-oauth-config.unit` (production uses the bundled pinned transport). The transport's address pinning is the library's and has no Orbit-side test | PASS_TEST (partly library-trusted) |
| M114 | Test: RLS and grants for the new tables | `mcp-oauth-schema.integration` (`orbit_auth` CRUD, `orbit_app` denied, one active grant per user, client and workspace; drift guard), `rls-matrix.integration` | PASS_TEST |
| M115 | Consent and grants: one workspace, selected projects and scopes; user and owner revoke; audit events | `mcp-oauth-flow` (consent, re-consent, deny, workspace without projects), `mcp-oauth-revoke`, `mcp-oauth-cimd` (client events); web: `connect-view.test.tsx`, `connected-apps.test.tsx`, `shell/routes.test.tsx` | PASS_TEST |
| M116 | Web ingress: browser redirects and proxy header rules through the web proxy | `mcp-oauth-browser-redirect.integration`; web: `oauth-proxy.test.tsx`, `.well-known/[...path]/route.test.tsx` | PASS_TEST |

Totals: **16 PASS_TEST**. Open for WP-M5: ChatGPT developer-mode end-to-end run, MCP conformance, independent security review, production migration and flag flip.

## Track M WP-M2 acceptance (2026-10-18)

Rows from `plans/orbit-modularization/07-roadmap.md` (WP-M2 acceptance and tests) and `plans/orbit-modularization/09-mcp-gateway.md` §4–§7. Local evidence only: the gateway runs inside the tests (Fastify inject, real WP-M1 tokens from the authorize, consent and token flow, a loopback API serving the JWKS), behind `ORBIT_MCP_GATEWAY` and `ORBIT_MCP_OAUTH`. No tool of a production module is exposed yet (WP-M3), so tool-level evidence uses the tasks fixture module (`apps/api/tests/fixtures/modules/tasks/contributions.ts`). No Inspector run, no ChatGPT run and no production change; the independent security review belongs to WP-M5. All test files are under `apps/api/tests/` unless noted.

| ID | Requirement | Local evidence | Result |
| --- | --- | --- | --- |
| M201 | MCP Inspector conformance passes for both revisions | Not run. Local protocol tests only: `mcp-gateway.integration` (2026-07-28 `server/discover`, `tools/list`, `tools/call`; 2025-11-25 `initialize`, `tools/list`, `tools/call` without a session), `mcp-sdk.characterization` (the SDK's behaviour for both revisions). Inspector conformance is a WP-M5 item | NOT_RUN (WP-M5) |
| M202 | A tool hidden by role, module or grant is absent from `tools/list` and refused on call | `mcp-principal.integration` (the permission intersection matrix over role, module state and grant; token scope ∩ grant scopes; projects outside the grant are not revealed), `mcp-gateway.integration` (`tools/list`: a viewer gets no proposal tool, tools without MCP exposure are never listed; `tools/call`: a tool the principal may not list is unknown) | PASS_TEST |
| M203 | The audit row is written without argument values | `mcp-gateway-audit.integration` ("argument values are stored nowhere": no `AuditEvent`, `McpGrantEvent`, `AgentRun`, `AgentSpan` column or captured log line carries a marker value on the success, refusal and SDK-refused paths; "audit of project calls"; "project-less call log") | PASS_TEST |
| M204 | The UI API is unaffected by MCP load | By design only: a separate process and event loop (`apps/api/src/mcp-main.ts`), own Fastify app and limits; it shares the database (and the JWKS refresh through the public origin) with the API. `mcp-gateway.integration` ("process": the entrypoint exits 1 with the flag off, listens on `MCP_PORT`, stops on SIGTERM). No load test was run (WP-M5) | PASS_DESIGN (load: NOT_RUN) |
| M205 | Test: adapter (exposure, naming, `projectId`, annotations, `securitySchemes`, `structuredContent`, errors) | `apps/api/src/modules/agents/tools/registry.test.ts` (exposure defaults, MCP exposure needs an `outputSchema`), `module-contributions.test.ts` (a tool exposed without an output schema, or with one that is not an object, is refused at registration, naming it), `apps/api/src/platform/mcp/gateway-guard.test.ts` (flag guard, allowed origins), `config-compose-empty.test.ts`; `mcp-gateway.integration` ("tools/list": annotations, security schemes, output schema, optional or required `projectId`; "tools/call": `structuredContent` plus text copy, output validated, 64 KB cap, error mapping, no internal message sent, arguments named by path only). The adapter has no isolated unit test; it is exercised through the gateway | PASS_TEST |
| M206 | Test: permission-intersection matrix | `mcp-principal.integration` ("intersection matrix", "token scope ∩ grant scopes", "claims without an active grant": unknown, revoked, pending, expired, left the workspace; "all current projects"). A module-role raise is not a case of the matrix | PASS_TEST |
| M207 | Test: protocol (transport, discovery, auth challenge, both revisions) | `mcp-gateway.integration` (401 with the exact `WWW-Authenticate` challenge for no token, a garbage token and a session cookie only; both Protected Resource Metadata paths; GET and DELETE 405; `/healthz`; 256 KB body limit; foreign Origin refused; foreign `aud`, `iss`, key or expired token refused; a revoked grant refuses a call listed a moment before; 2025-11-25 stateless), `mcp-gateway-audit.integration` ("subscriptions/listen": refused before the SDK and only after authentication; since WP-M3 a batch is refused whole with HTTP 400 and -32600, see M309) | PASS_TEST |
| M208 | Test: rate limits | `mcp-gateway-audit.integration` ("rate limiter" unit tests; "rate limits": the 121st call of a grant is a 429 with `Retry-After`, a rate-limited request resolves no principal (limits charged from the verified claims first), the grant bucket is per grant, the user limit spans grants, the client limit spans grants and spares other clients, unauthenticated and bad-token requests are limited per client IP) | PASS_TEST |
| M209 | Audit, call log, telemetry (09 §7): tool, client, grant, outcome, duration and an argument hash; project-less calls in `McpGrantEvent`; an `mcp` run with a `tool_call` span; `lastUsedAt` throttled; audit failures never fail the call | `mcp-gateway-audit.integration` ("audit of project calls", "project-less call log", "client-supplied tool names": unknown names stored as `<unknown>` with no `AgentRun`, "telemetry", "lastUsedAt", "failures never fail the call") | PASS_TEST |
| M210 | The gateway refuses to start without both flags; the API and web are unchanged | `mcp-gateway.integration` (`buildMcpServer` throws and `mcp-main.ts` exits 1 with a clear message while the flag is off), `gateway-guard.test.ts`, `config-compose-empty.test.ts`, `scripts/check-coolify-compose.mjs` (the three keys pass through compose); the production migration `202610180010_mcp_run_kind` is exercised by every `mcp` run test | PASS_TEST |

Totals: **8 PASS_TEST, 1 PASS_DESIGN, 1 NOT_RUN**. Open for WP-M5: MCP Inspector conformance for both revisions, the compose service and Traefik routes, the ChatGPT end-to-end run, DPoP-bound token test, load behaviour, the independent security review and the flag flip. WP-M3 adds the first module tools and the `modelUse` filtering.

## Track M WP-M3 acceptance (2026-10-18)

Rows from `plans/orbit-modularization/07-roadmap.md` (WP-M3 acceptance and tests) and `plans/orbit-modularization/09-mcp-gateway.md` §5.2, §5.4, §6.3 and §7. Local evidence only: the gateway runs inside the tests with real WP-M1 tokens, behind `ORBIT_MCP_GATEWAY` and `ORBIT_MCP_OAUTH`; embedding calls are stubbed. No ChatGPT run, no Inspector run and no production change; the independent security review belongs to WP-M5. All test files are under `apps/api/tests/` unless noted.

| ID | Requirement | Local evidence | Result |
| --- | --- | --- | --- |
| M301 | ChatGPT connector: search and cite Orbit knowledge | Not run against ChatGPT (needs the deployed gateway, WP-M5). The automated contract tests cover the OpenAI shape: `mcp-read-surface.integration` ("tool definitions": pinned input and output JSON Schemas of `search`, `fetch` and `orbit_profile`; search results `{ id, title, url }` with a non-empty `url`, canonical URL without query string or fragment or the Orbit library and facts links; fetch of a passage and of a fact with `metadata`; `structuredContent` equals the JSON text copy) | NOT_RUN (WP-M5), contract PASS_TEST |
| M302 | `modelUse=false` and other ineligible content never appears in search or fetch | `mcp-knowledge-read.integration` ("ineligible content is invisible to search and fetch": 14 passage and 17 fact cases, each against search and fetch: every case is searched by a term of its own next to an eligible control with the same term, so the result caps cannot hide it; among them `modelUse` false, `publicUse` false, embargoed, generated authority, inactive source, superseded version, stale generation, expired, not yet valid, restricted audience, unverified or conflicting fact, fact on a generated source; unknown and malformed ids give the same `NOT_FOUND`), `mcp-read-surface.integration` ("modelUse=false content is absent end-to-end" through the gateway) | PASS_TEST |
| M303 | Results respect the rights filter: grant, membership, module visibility and permission, and nothing from outside the grant is revealed | `mcp-read-surface.integration` ("projectId outside the grant answers NOT_FOUND", "fetch ids cannot cross projects" with 16 cases and an identical `NOT_FOUND` body, "a grant restricted to other modules searches nothing and fetches nothing", "a module role knowledge = none hides the project's knowledge", "the knowledge module disabled for the project hides its knowledge", the 5-project cap by name) | PASS_TEST |
| M304 | Paid search cost shows in the AI cost views | `mcp-read-surface.integration` ("paid search is attributed to the mcp run": exactly one settled `query_embedding` reservation whose `agentRunId` is the call's `mcp` run, with embedding and tool_call spans and no extra retrieval run; "a multi-project call is project-less; paid embeddings get their own retrieval run") | PASS_TEST |
| M305 | Budget: lexical fallback without spend, per-call keys, never a fallback after a reservation | `mcp-read-surface.integration` ("search falls back to lexical without spending": no mandate, zero reservations and no embedding call; key shape `<projectId>:query:mcp:<grantId>:<requestId>:<callId>:<projectId>` and a second call reserves under a different key), the same file ("an expired mandate", "a mandate that has not started", "a mandate without approved paid tests", "a paused project" search lexically with zero retrieval runs and zero reservations), `mcp-knowledge-read.integration` ("search modes": each fallback code falls back, non-pre-spend errors are rethrown, no fallback when the call's reservation exists, lexical search spends nothing) | PASS_TEST |
| M306 | Schema snapshot of the tool definitions and strict output validation | `mcp-read-surface.integration` ("lists the native tools with pinned schemas, annotations and _meta", "a native tool's _meta cannot replace securitySchemes"), `mcp-registry-tools.integration` (published JSON schemas closed and bounded; output schema acceptance and rejection) | PASS_TEST |
| M307 | `orbit_profile` returns the opaque user id and never an e-mail | `mcp-read-surface.integration` ("returns the opaque user id and no e-mail") | PASS_TEST |
| M308 | First registry tools: `marketing_project_status` and `support_insights` are listed only where grant, scope, module and role allow, return schema-valid output, and support exposes counts only | `mcp-registry-tools.integration` (listing, grant module restriction, `ORBIT_SUPPORT` off, parity with the assistant output, empty project, project outside the grant, no ticket text or e-mail in the result, audit row written), `mcp-principal.integration` (permission matrix with `project_status`), `module-contributions.test.ts` (an MCP-exposed tool needs an output schema). The fields `project_status` exposes need the WP-M5 review | PASS_TEST (field review: WP-M5) |
| M309 | Gateway plumbing: run before execute, first attribution wins, 25 s `TIMEOUT`, search bucket 30 a minute per grant, batches refused | `mcp-gateway.integration` ("the first attribution wins", a native that starts a run after the call timed out gets no attribution, `TIMEOUT` end to end and `withToolTimeout` with fake timers, the registry `runId` equals the created `AgentRun`), `mcp-gateway-audit.integration` ("search has its own bucket per grant": the call over the limit is a 429 while other tools still pass and another grant is unaffected; "subscriptions/listen is refused inside a batch too" now expects the batch refusal), `mcp-read-surface.integration` ("JSON-RPC batches": every batch, also an all-legacy one with search calls, answers HTTP 400 and -32600 and writes no run, reservation, audit row or embedding call; a batch without a token is still 401) | PASS_TEST |

Totals: **8 PASS_TEST, 1 NOT_RUN (contract tests PASS)**; M308 passes except for the field review that is open for WP-M5. Open for WP-M5: the ChatGPT end-to-end run (search, cite, fetch) against the deployed gateway, MCP Inspector conformance, the review of the fields `marketing_project_status` exposes, long-URL clipping, and per-project concurrency. WP-M4 adds the proposal tools.

## Track M WP-M4 acceptance (2026-10-18)

Rows from `plans/orbit-modularization/07-roadmap.md` (WP-M4 acceptance and tests) and `plans/orbit-modularization/09-mcp-gateway.md` §6.1, §6.2 and §7. Local evidence only: the gateway runs inside the tests with real WP-M1 tokens, behind `ORBIT_MCP_GATEWAY`, `ORBIT_MCP_OAUTH`, `ORBIT_MCP_PROPOSALS` and `ORBIT_AGENTS`. No ChatGPT or dots run, no Inspector run and no production change; the independent security review belongs to WP-M5. All test files are under `apps/api/tests/` unless noted.

| ID | Requirement | Local evidence | Result |
| --- | --- | --- | --- |
| M401 | A proposal from MCP causes no side effect without an Orbit decision (AD-22) | `mcp-proposal-flow.integration` ("an MCP proposal waits in the owner's inbox; only the owner's approval confirms it": the draft assignment has no confirmation and no runs, the request is pending with the `mcp` requester and the `action_request.proposed` audit, it appears in the owner inbox and not for the editor, and only the owner's approval confirms the assignment through the existing executor, exactly once) | PASS_TEST |
| M402 | Client confirmation never suffices: a decision by a user with the decider role is required, and a proposal whose grant ended cannot be approved | `mcp-proposal-flow.integration` ("mcp proposal: decide, replay and hash mismatch": an editor cannot decide an owner type), `mcp-proposal-owner-controls.integration` ("refuses an approval of a proposal whose grant ended even when it was never canceled": `MCP_GRANT_ENDED`, the assignment stays a draft, rejecting still works; "proposals survive a re-consent that replaces the grant"; "a reconnect after stopping proposals shows the consent step, and accepting orbit:propose restores proposing": the pre-stop proposal stays refused; "a client change revokes the successor grant, cancels the proposals, and a later grant never revives them"; "refuses an approval when the grant no longer covers the project or its user lost the membership"; "refuses to create a proposal when the grant stopped proposing after the gateway resolved it"), web `apps/web/src/components/action-request-inbox.test.tsx` ("decision error text": `MCP_GRANT_ENDED` as a sentence) | PASS_TEST |
| M403 | Only reviewed action types can be proposed from MCP | `mcp-proposals-contract.integration` ("allows exactly assignment.confirm to be proposed from MCP" over every registered type; `ACTION_TYPE_NOT_PROPOSABLE` for `image.generate`, `content_package.start` and `content.schedule`; the strict `requestedBy` union) | PASS_TEST |
| M404 | Replay, stale version and hash mismatch do not execute twice or at all | `mcp-proposal-flow.integration` ("mcp proposal: decide, replay and hash mismatch": a stale version or a different package hash gives `ACTION_REQUEST_STALE` and the assignment stays a draft; a repeated approval returns the same body and one `assignment.confirmed`; flipping the decision gives `ACTION_REQUEST_NOT_PENDING`) | PASS_TEST |
| M405 | A retry after a timeout does not duplicate the proposal | `mcp-proposal-flow.integration` ("mcp proposals are deduplicated per user, client and arguments": same arguments return the same request with `deduplicated: true` and no new event; other arguments or another client create a new one; after a decision the same arguments create a new one), `mcp-proposal-owner-controls.integration` ("proposals survive a re-consent that replaces the grant": a retry through the new grant returns the pending proposal), `mcp-proposals-contract.integration` (`findPendingMcpProposal`: matches the same user and client across grants; expired, decided, canceled, other users, other clients and other arguments are ignored) | PASS_TEST |
| M406 | Quota refusal with a clear code: 20 proposals an hour and 100 a day, keyed on (user, client, workspace) since WP-M5 (WP-M4 keyed them per grant), dedupe not counted | `mcp-proposal-controls.integration` ("quotas": "refuses the call after the hourly quota of a grant, per grant, and frees it after the window" (the refusal `PROPOSAL_QUOTA_EXCEEDED` with `retryable: false`; another key has its own bucket); "audits the refusal as PROPOSAL_QUOTA_EXCEEDED"; "a deduplicated call does not use up the quota"; "counts the daily quota from the mcp.proposal events of the user, client and workspace since the UTC day start"; WP-M5: "a re-selection (a new grant) does not reset the hourly or the daily quota", "the gateway records mcp.proposal for every created proposal, never for a deduplicated one" (central record), "a failed mcp.proposal write is logged and leaves the created proposal's result alone" (record failure), "concurrent proposals of one key cannot pass the hourly quota together" and "a failed proposal call gives its hourly room back" (charge first); "proposal quota windows (limiter)"), `mcp-proposal-controls.unit` (WP-M5: "keeps the hourly bucket across grants of the same user, client and workspace", "counts the day for the key, not for a grant", "stops counting once the day is used up and counts again after UTC midnight" (used-up cache), "lets concurrent calls of one key take only the free room") | PASS_TEST |
| M407 | The central switch hides and refuses proposal tools while read tools stay | `mcp-proposal-controls.integration` ("central switch ORBIT_MCP_PROPOSALS": off by default and compose-safe; the proposal tool is neither listed nor callable while off; the status tool still answers), `config-compose-empty.test.ts` | PASS_TEST |
| M408 | Transient failures of proposal and internal-write tools are not retryable | `mcp-proposal-controls.integration` ("failure retryability by tool risk", "answers TIMEOUT with retryable false for a proposal tool", "a transient upstream failure of a proposal tool is not retryable either"). A `TIMEOUT` of a `W0_internal` tool is covered by the unit test of the helper only | PASS_TEST |
| M409 | `orbit_action_status` is scoped to the calling user and client and leaks nothing | `mcp-proposal-controls.integration` ("has a fixed definition without internals (snapshot)" with a scan for payload, hash, policy and id fields; "answers one identical NOT_FOUND for everything that is not this user's through this client": a human's request, another client, another user of the same client, another project, an ungranted project and an unknown id; "answers for the same user and client across grants, e.g. after a re-selection replaced the grant"; "reports every status, with expiry derived for pending requests only"; "follows the owner's decision of a real proposal"; "refuses a malformed id at the input schema") | PASS_TEST |
| M410 | Owners can stop a grant's proposals, and revoking cancels its pending proposals | `mcp-proposal-owner-controls.integration` ("stopping proposals hides the proposal tools on the next request and cancels the grant's pending ones", "revoking a grant cancels its pending proposals, and a decision afterwards is refused", "an owner revoking another user's grant cancels its proposals too", "only the grant's user or a workspace owner may stop proposals", "a reconnect after stopping proposals shows the consent step, and accepting orbit:propose restores proposing", "a client change revokes the successor grant, cancels the proposals, and a later grant never revives them"), `mcp-oauth-revoke.integration` (the PATCH route: 404 with the OAuth flag off, 401 without a session, 403 for a foreign origin), `access-matrix.json` via the access-matrix test, web `apps/web/src/platform/connect/connected-apps.test.tsx` (the action shows only with `orbit:propose`, asks for confirmation, calls the route) | PASS_TEST |
| M411 | The assistant path of `assignment_propose` is unchanged | `mcp-proposal-flow.integration` ("the assistant path keeps its conversation check and agent requester"), the existing assignment and chat-tool suites | PASS_TEST |
| M412 | The owner sees where a proposal came from | `apps/web/src/components/action-request-inbox.test.tsx` ("via MCP client <host>", German label, raw-id fallback) | PASS_TEST |
| M413 | URL-mode elicitation and ChatGPT or dots end-to-end | Not built (D-M4-6) and not run; the fallback is `approveUrl` plus `orbit_action_status` (M409) | NOT_RUN (WP-M5) |

Totals: **12 PASS_TEST, 1 NOT_RUN**. Open for WP-M5: the ChatGPT and dots end-to-end run with a proposal, URL-mode elicitation or another approval channel, MCP Inspector conformance, the independent security review, the flag flips and the items in the WP-M5 checklist of `docs/IMPLEMENTATION_STATUS.md`. The other proposal tools (`propose_campaign`, `request_content_package`, `propose_schedule`) are not exposed.

## Anthropic Claude provider acceptance (2026-10-19)

Rows from the request "EDS Orbit – Anthropic Claude Integration & AI Provider Management" (acceptance criteria, section 12) and the plan `docs/superpowers/plans/2026-10-19-anthropic-provider.md` (D-A1…12). Local evidence with a mocked Anthropic SDK; no paid call was made and nothing was deployed. `BLOCKED_EXTERNAL` rows need `scripts/anthropic-smoke.ts` with the real key (one Haiku call) or the first budgeted production run. Test files are under `apps/api/tests/` or `packages/ai/src/`.

| ID | Requirement | Local evidence | Result |
| --- | --- | --- | --- |
| AP01 | Anthropic is a second provider behind the shared AI functions; OpenAI unchanged | `providers/anthropic.test.ts` (generate, respond, streamChat on a Claude route, key gate), `requests.test.ts` (OpenAI requests unchanged), `chat-runner`, `paid`, `agent-runner`, `support-ai`, `tool-search` integration suites green | PASS_TEST |
| AP02 | A Claude model runs in the existing agent workflow (tool loop, budget, settlement, spans) | `anthropic-chat.integration.test.ts` ("runs a tool step and an answer through the Messages API": strict tools, cached system prompt, blocks echoed verbatim, tool result in one user message, two settled reservations at Anthropic usage prices, `messages.stream` spans) | PASS_TEST |
| AP03 | Streaming, multi-turn, tool calling, structured output, prompt caching | `providers/anthropic.test.ts` (events, conversion, `output_config.format`, `cache_control`), AP02 | PASS_TEST |
| AP04 | Unsupported features refused, not imitated (tool search, effort `none`) | `providers/anthropic.test.ts` ("refuses tool search items", "refuses the effort value"), `provider.test.ts` ("refuses an effort of none on a Claude model"), `ai-provider.integration.test.ts` (`ROUTE_EFFORT_UNSUPPORTED` at save) | PASS_TEST |
| AP05 | Central model management: registry, verified list, rate card, routes, tiers, default provider; dated suggestion never applied unasked | `provider.test.ts` (catalog as valid dated rate card, provider of a model, tier fallback by default provider), `ai-provider.integration.test.ts` (round trip, owner only, no key echoed, tier verification) | PASS_TEST |
| AP06 | Token and cost accounting for Anthropic usage (uncached + cached + written, thinking inside output) | `providers/anthropic.test.ts` ("sums the uncached, cached and written tokens", "prices the draft with the Anthropic usage"), AP02 | PASS_TEST |
| AP07 | Budget: period from anchor day, warnings at 75/90, stop at 95, parallel reservations, in-flight and unknown counted, OpenAI not bound | `provider.test.ts` (periods, levels, thresholds), `ai-provider.integration.test.ts` ("stops Claude reservations at the provider budget, also for parallel calls": 3 of 4 parallel reservations pass, `PROVIDER_BUDGET_STOP`; settle, unknown, `groupBy=provider`, `/ai-budget`, attention item) | PASS_TEST |
| AP08 | Fallback to OpenAI only with the owner's saved approval, only before transmission | `ai-provider.integration.test.ts` ("falls back to the OpenAI tier only when the owner allowed it") | PASS_TEST |
| AP09 | Project and tenant separation: configuration, budget and spend per project under RLS; keys encrypted and never returned | `ai-provider.integration.test.ts` (owner-only save, `GET` without key), existing RLS matrix unchanged (no new table) | PASS_TEST |
| AP10 | Error handling: unbilled provider refusals (400…429, 529), billed safety refusal and cut-off never retried | `providers/anthropic.test.ts` ("rejected Anthropic requests", "reports a refusal as a billed, non-retryable outcome", incomplete events), `anthropic-chat.integration.test.ts` ("closes a refused turn as blocked") | PASS_TEST |
| AP11 | Admin UI: providers, models, budget, usage and costs in the existing design | `settings-nav.test.tsx` (owner tab `ai`), `ai-settings.tsx` renders through the existing panels, forms and metrics; typecheck and build | PASS_TEST |
| AP12 | Live Anthropic connection, real usage fields, web search with structured output on Claude | No key in the local environment; `scripts/anthropic-smoke.ts` prepared | BLOCKED_EXTERNAL |

## Track M WP-M5 acceptance (2026-10-19)

Rows from the WP-M5 plan `docs/superpowers/plans/2026-10-19-track-m-wp-m5-rollout.md` (decisions D-M5-1…10) and `plans/orbit-modularization/09-mcp-gateway.md` §3.1, §7 and §9. Local evidence only: the gateway runs inside the tests with real WP-M1 tokens, behind `ORBIT_MCP_GATEWAY`, `ORBIT_MCP_OAUTH` and `ORBIT_MCP_PROPOSALS`. Nothing was deployed and no flag was changed. `PENDING_APPROVAL (A#)` names the approval in `docs/deployment/MCP_ROLLOUT.md` ("Approvals needed") that covers the open part. All test files are under `apps/api/tests/` unless noted.

| ID | Requirement | Local evidence | Result |
| --- | --- | --- | --- |
| M501 | D-M5-1: with a flag off the `mcp` process answers only `/healthz` (`disabled`) and 404, and never loads auth, the database or the SDK server | `mcp-gateway-disabled.unit` ("answers /healthz with status disabled and 404 for everything else": 14 method and path pairs x 6 content types x 5 bodies, all 404 before any body parsing; "never loads auth, the database or the SDK server with gateway=… oauth=…" for the three disabled combinations; "loads the real gateway only when both flags are true"; "serves /healthz disabled without touching the database and stops on SIGTERM", a real `tsx` process with unreachable database URLs), `mcp-conformance.integration` ("the disabled gateway passes the disabled-mode checks and fails the enabled ones") | PASS_TEST |
| M502 | D-M5-2: compose service `mcp` (same image, command, port 4312, health check, networks, `depends_on`, no host port, `stop_grace_period`, `SERVICE_URL_MCP_4312: /mcp` only on `mcp`), flags off by default | `scripts/check-coolify-compose.mjs` (the `mcp` assertions and the api/worker loops), `docker compose config -q`. The Coolify render (`<<:` merge key, generated domain) is a runbook check | PASS_TEST (local render); Coolify: PENDING_APPROVAL (A2) |
| M503 | D-M5-3: the endpoint works with and without the `/mcp` prefix | `mcp-gateway.integration` ("serves the endpoint at / exactly like /mcp (D-M5-3)": same body, same 401 challenge, foreign Origin 403, GET and DELETE 405). Whether Coolify strips the prefix is checked at A3 | PASS_TEST; route: PENDING_APPROVAL (A3) |
| M504 | D-M5-4: web forwards exactly the two Protected Resource Metadata paths to the gateway, without cookies | web `apps/web/src/app/.well-known/[...path]/route.test.tsx` ("forwards exactly the two protected-resource paths to the MCP gateway", "does not use the API origin for the protected-resource paths", "defaults the MCP origin to the compose service and rejects unsafe values", "answers 502 when the MCP gateway is unreachable", "never passes cookies from the MCP gateway back to the browser") | PASS_TEST |
| M505 | D-M5-5: `MCP_JWKS_URL` (internal JWKS, compose-safe) | `mcp-gateway-disabled.unit` ("is unset when empty, a URL when set, and invalid values fail"), `mcp-gateway.integration` ("MCP_JWKS_URL (D-M5-5) is where the gateway fetches signing keys"), `scripts/check-coolify-compose.mjs` (default and override for `mcp`, empty for api and worker) | PASS_TEST |
| M506 | D-M5-6: unauthenticated limit keyed by IPv6 /64, counted before verification, capped | `mcp-hardening.unit` ("keys IPv6 by its /64 prefix, whatever the notation", "maps IPv4-mapped IPv6 to the IPv4 address, in either notation", "refuses requests that need a new bucket when full, never evicting live windows", "remembers a verified token until its expiry, by hash only"), `mcp-gateway-audit.integration` ("a burst of bad tokens is refused after the limit without verifying them", "a token this gateway verified passes from a full address; a new one waits for the window", "a full address limiter never refuses an authenticated request (separate caps)", "keys IPv6 clients by their /64, so rotating addresses inside it does not evade the limit"). The client address behind Traefik is checked after A5 | PASS_TEST; behind Traefik: PENDING_APPROVAL (A5) |
| M507 | D-M5-6: pre-validation follows the SDK, forced exit in shutdown, DPoP-bound tokens | `mcp-hardening.unit` ("refuses arguments above the element cap the SDK enforces", "evaluates async refinements instead of throwing", "exits 1 after 10 s when a close step hangs, and only once", "clears the timer when the steps finish in time (exit 0, no forced exit)"), `mcp-gateway-audit.integration` ("a call the SDK refuses for the element cap is audited as INVALID_PARAMS", "a native input schema with an async refinement is checked, not thrown on", "registry parameters with an async refinement run instead of failing", "accepts the bound token with a valid proof", "refuses it without a proof, as a bearer token, with a foreign key or a replayed proof", "the protected resource metadata advertises the DPoP algorithms Better Auth supports") | PASS_TEST |
| M508 | D-M5-6, R-10: at most 2 concurrent tool calls per project and process, then `BUSY` after the wait; a busy project is skipped in a multi-project search | `mcp-hardening.unit` ("runs two calls per project, queues the next and answers BUSY after the wait", "refuses at once when the queue is full, and frees the slot on failure", "a shared deadline bounds the wait: once it has passed, a busy project fails at once", "BUSY is fixed text, retryable for reads only"), `mcp-gateway-audit.integration` ("a third call in one project waits, then answers BUSY; retryable for reads only"), `mcp-read-surface.integration` ("a busy project is skipped in a multi-project search; all busy is BUSY; waits share one budget") | PASS_TEST |
| M509 | D-M5-6: output clipping, so `search` and `fetch` stay under 64 KB | `mcp-hardening.unit` ("a canonical URL longer than 2048 characters falls back to the deep link", "measures text the way it is sent: JSON-escaped UTF-8", "clips escape-heavy text to a JSON-escaped budget on a character boundary", "search results always fit the 64 KB output cap"), `mcp-read-surface.integration` ("a canonical URL above 2048 characters is cited by the Orbit deep link", "an escape-heavy passage is clipped so fetch stays within the 64 KB cap"), `mcp-knowledge-read.integration` ("truncates a long version text at 48 KB of JSON text on a character boundary") | PASS_TEST |
| M510 | D-M5-6: query text absent from logs, audit and runs; support lists in sync | `mcp-read-surface.integration` ("query text and argument values are absent from logs, audit rows, grant events and runs"; it also asserts the marker reached the knowledge Evidence entity, which stores it by design), `support-insights-lists.test.ts` (4: "open statuses equal OPEN_STATUSES (common.ts)", "the tool counts every status except resolved and closed, so they are the open ones", "priorities equal the settings' list (and the workspace's)", "the output schema accepts a count for every open status and priority") | PASS_TEST |
| M511 | D-M5-7: `MCP_RESOURCE` normalized at load and in every comparison | `mcp-oauth-config.unit` ("is normalized at load: scheme and host lower-cased, default port and trailing slash dropped (WP-M5)", "the provider is configured with the normalized resource (advertised and aud)"), `mcp-oauth-preflip.integration` ("a resource in another spelling is accepted, bound and issued in its canonical form"), `mcp-gateway.integration` ("MCP_RESOURCE in another spelling is served and checked in its canonical form (WP-M5)") | PASS_TEST |
| M512 | D-M5-7: migration `202610190001_mcp_grant_constraints` (status `CHECK`, `sessionId` index, nullable `requestHash`), safe on existing rows | `mcp-oauth-schema.integration` ("status is limited to pending, active and revoked; sessionId is indexed (WP-M5)"); local rows checked read-only before migrating (0 rows). The production pre-check query and the apply are sub-steps of A2 | PASS_TEST; production: PENDING_APPROVAL (A2) |
| M513 | D-M5-7: the selection is bound to its authorization request; abandoned selections are cleaned up; the sign-in continuation is characterized | `mcp-oauth-preflip.integration` ("a selection serves only the authorization request it was made for", "a new selection deletes the user's abandoned pending selections (bounded)", "characterization: the sign-in continuation re-runs authorize for the new session and issues no code"), `mcp-oauth-flow.integration` (four flow tests resend the same request and assert that a new request of the same session does not use the selection) | PASS_TEST |
| M514 | D-M5-7: tokens minted for a non-active grant are deleted (code-consume and refresh-rotation windows) | `mcp-oauth-preflip.integration` ("a code exchanged after its grant was revoked mints no usable token", "a refresh rotated while its grant is revoked mints no usable token", "the token check waits for an uncommitted revocation of the grant", "a re-grant right after a revocation does not keep tokens of the revoked lineage", "an exchange without offline_access (JWT only) is kept for an active grant and refused for a revoked one") | PASS_TEST |
| M515 | D-M5-7: auth method change revokes; deny after a replacement; `GRANT_CONFLICT`; RFC 7009 keeps the grant | `mcp-oauth-cimd.integration` ("a token_endpoint_auth_method downgrade alone revokes (WP-M5)", "the client callback revokes on any auth method change"), `mcp-oauth-preflip.integration` ("a deny after a replacement drops the replaced grant's consent and tokens", "concurrent activation leaves one active grant and refuses the other (GRANT_CONFLICT)", "RFC 7009 revocation of a refresh token keeps the grant active (decided: WP-M5)") | PASS_TEST |
| M516 | D-M5-8: proposal quotas keyed on (user, client, workspace), hourly bucket charged first, daily "used up" cache | `mcp-proposal-controls.unit` ("keeps the hourly bucket across grants of the same user, client and workspace", "counts the day for the key, not for a grant", "lets concurrent calls of one key take only the free room", "gives the room back on release, once, and never to a later window", "a refusal of the daily quota or a failed count uses no hourly room", "stops counting once the day is used up and counts again after UTC midnight", "does not cache a day that still has room", "is bounded: expired entries go first, then the oldest", "ends the cached refusal exactly at the next UTC midnight"), `mcp-proposal-controls.integration` (see M406) | PASS_TEST |
| M517 | D-M5-8: every MCP-exposed proposal tool reports `deduplicated` and `actionRequestId`; `mcp.proposal` recorded centrally; requester derived centrally | `mcp-proposal-controls.unit` ("refuses an MCP proposal tool without a required boolean deduplicated and an actionRequestId", "fails module registration, so the gateway never starts with such a tool", "accepts the contract, and asks nothing of read tools", "holds for every proposal tool Orbit registers", "names the user, client, grant and run of the call", "refuses a call without a complete MCP channel", "builds the stored requester with the hash of the normalized arguments"), `mcp-proposal-controls.integration` ("the gateway records mcp.proposal for every created proposal, never for a deduplicated one", "a failed mcp.proposal write is logged and leaves the created proposal's result alone") | PASS_TEST |
| M518 | D-M5-8: inbox list and export trim the MCP requester; cancellations by an explicit system actor, failures logged and the sweep continuing | `mcp-proposal-controls.unit` ("trims an MCP requester to kind, user and client", "leaves other requesters as stored", "trims the MCP requester of an exported action request, nothing else"), `mcp-proposal-owner-controls.integration` ("a failed cancellation is logged, the sweep goes on, and the guard still refuses the approval"; `canceledBy: "system"` with reason and `initiatedBy` in "stopping proposals hides the proposal tools on the next request and cancels the grant's pending ones", "revoking a grant cancels its pending proposals, and a decision afterwards is refused", "an owner revoking another user's grant cancels its proposals too"), `mcp-proposal-flow.integration` (an editor reads the export) | PASS_TEST |
| M519 | 09 §9: the REST API refuses an MCP access token | `mcp-conformance.integration` ("the REST API refuses an MCP access token (09 §9: audience binding)": the gateway accepts the token in the same test, then `GET /api/me`, `/api/projects` and `/api/mcp-grants` with it and no cookie answer 401) | PASS_TEST |
| M520 | D-M5-10: local conformance smoke for 2026-07-28 and 2025-11-25 over HTTP, never printing the token | `mcp-conformance.integration` ("passes every check for both revisions with a token", "without a token runs the unauthenticated checks and skips the rest", "an invalid token fails every authenticated check", "a wrong expected resource fails the PRM and challenge checks", "never reports the token, also when a request fails", "refuses to send a token over plain HTTP to a non-loopback host", "mcp-smoke.ts exits 0 on a passing gateway and 1 on a failing one, never printing the token") | PASS_TEST |
| M521 | MCP Inspector conformance for both revisions against the deployed endpoint | Not run (needs a download and the deployed endpoint; a temporary `ORBIT_MCP_DCR` or CIMD host change is its own OK, A7a) | PENDING_APPROVAL (A7) |
| M522 | ChatGPT developer-mode connector end to end (consent, search, cite, fetch, revoke), read only | Not run (needs the deployed gateway and Mario's account) | PENDING_APPROVAL (A6) |
| M523 | Production rollout: merges, route, flag flips with a smoke after each | Runbook `docs/deployment/MCP_ROLLOUT.md`; none run | PENDING_APPROVAL (A1, A2, A3, A4, A5, A8) |
| M524 | D-M5-9 decisions: `marketing_project_status` fields, CORS, URL elicitation, owner notification and deep link, quota numbers, `argsHash` salting | Recommendations in `docs/SECURITY_REVIEW.md` ("Open points and Mario decisions") and the runbook's A9 row | PENDING_APPROVAL (A9) |
| M525 | Independent security review (`09` §9) | Prepared input: `docs/SECURITY_REVIEW.md`, "MCP gateway prepared review"; the independent review and a penetration test of the deployed endpoint are open (not one of A1–A9) | NOT_RUN |

Totals: **20 PASS_TEST** (M502, M503, M506 and M512 also have a production part pending approval), **4 PENDING_APPROVAL**, **1 NOT_RUN**. The ticks in the WP-M1…M4 checklists of `docs/IMPLEMENTATION_STATUS.md` name the task that delivered each item and the approval that covers the rest.

## Configuration-parity acceptance (2026-09-18)

The rows below are deliberately separate from the historical master count. They distinguish local backend safety coverage from the newly added user workflow; prior browser evidence is not reused as proof of configuration parity.

| ID   | Requirement                                                                    | Implementation / current evidence                                                                                                           | Result           |
| ---- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| CP01 | Versioned owner-only profile and immutable history                             | Prisma forward migration; `marketing-profile.ts`; profile contract test                                                                     | PASS_TEST        |
| CP02 | Product/presale campaign separation and profile-version binding                | mission schema, API validation, campaign builder                                                                                            | PASS_TEST        |
| CP03 | Manual X/Telegram drafts require campaign and evidence and remain drafts       | content API validation and editor; provider writes remain off                                                                               | PASS_TEST        |
| CP04 | Guardrails cannot be weakened by preferences                                   | profile guardrail validation in review/preflight; preferences are not consulted                                                             | PASS_TEST        |
| CP05 | Stale/conflicting sources remain visible; only approved assets are publishable | existing source/fact controls plus profile asset-status gate                                                                                | PASS_TEST        |
| CP06 | Browser flow: configure profile through draft inspection                       | Authenticated browser flow configures a versioned profile, creates profile-bound work and inspects the resulting draft                      | PASS_TEST        |
| CP07 | Migration compatibility against a disposable database                          | `test:migration-profile` applies the forward migration to a disposable local database, preserves seeded legacy data and verifies forced RLS | PASS_TEST        |
| CP08 | Telegram/provider/live readiness                                               | Preference UI is explicit; provider verification requires separate authorization                                                            | BLOCKED_EXTERNAL |

## Brand kit and image-generation acceptance (2026-09-19)

These rows are also separate from the historical 88-master count. They cover the newly implemented optional asset/image block; provider acceptance is not inferred from mocked or local tests.

| ID   | Requirement                                                                                                   | Implementation / current evidence                                                                                                                                                                                | Result           |
| ---- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| BI01 | Store bounded project colors, font presets, design rules and an approved logo reference                       | `marketingProfile.visualIdentity`; profile and renderer unit tests                                                                                                                                               | PASS_TEST        |
| BI02 | Upload raster assets with project isolation, signature/pixel/size bounds, metadata stripping and rights state | `assets.ts`; protected content route; asset unit tests                                                                                                                                                           | PASS_TEST        |
| BI03 | Do not expose stored image bytes in collection/API responses                                                  | `publicEntity`; protected authenticated content route; redaction unit test                                                                                                                                       | PASS_TEST        |
| BI04 | Allow a shared or separate encrypted image API key to be saved later through owner-only UI                    | `openai-configuration.ts`; `OpenAiConfiguration`; no key currently stored                                                                                                                                        | PASS_TEST        |
| BI05 | Gate GPT Image 2.5 by model allowlist, current cost ceiling, policy, budget and exact confirmation            | `image-generation.ts`; image configuration/confirmation tests                                                                                                                                                    | PASS_TEST        |
| BI06 | Store generated output with provenance as reference and require separate owner approval before use            | generated asset record; `asset-status`; brand asset library                                                                                                                                                      | PASS_TEST        |
| BI07 | Demonstrate a genuine paid GPT Image 2.5 response, provider usage and actual account cost                     | Adapter implemented; no application image key or approved paid acceptance run                                                                                                                                    | BLOCKED_EXTERNAL |
| BI08 | Browser acceptance for upload, brand configuration, image generation and approved composition                 | Authenticated browser flow uploads and approves a real PNG, binds it to the brand profile, verifies exact paid-generation confirmation without dispatch, cancels, and renders a local approved-asset composition | PASS_TEST        |

Supplemental acceptance totals: **14 PASS_TEST, 2 BLOCKED_EXTERNAL, 0 NOT_RUN**. CP08 and BI07 remain deliberately external because local implementation evidence cannot prove a real provider result or cost.

| ID  | Requirement                                                                                                                                                                              | Implementation / test evidence                                                                                                                                                                                                                                                  | Result           | Scope and remaining dependency                                                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01 | Clean Checkout nach dokumentierter Einrichtung startbar; Migrationen und Basistests laufen.                                                                                              | README.md; scripts/local-setup.ts; infra/Dockerfile; docs/evidence/container-acceptance.json                                                                                                                                                                                    | PASS_TEST        | Fresh Linux ARM64 image and both isolated empty-volume installations passed migration/grants, roles, auth and health. Source/lock/image hashes retained.                                                                                                   |
| A02 | Owner-Setup und Login funktionieren ohne öffentliche Default-Passwörter.                                                                                                                 | apps/api/src/auth.ts; apps/api/tests/auth.integration.test.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                                              | PASS_TEST        | Real first-owner setup/login, no default password; synthetic browser user only.                                                                                                                                                                            |
| A03 | Zwei Projekte können keine fremden Inhalte, Credentials oder Jobs lesen/verändern.                                                                                                       | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/tests/auth.integration.test.ts                                                                                                                                                         | PASS_TEST        | Restricted role RLS and actual authenticated project role denials.                                                                                                                                                                                         |
| A04 | Eine Mission erzeugt persistente, miteinander verbundene Aufgaben und Contentobjekte.                                                                                                    | apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts; apps/api/src/modules/planning.ts; apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts                                                            | PASS_TEST        | Persistent jobs, content, evidence, work packages and finite mission progress.                                                                                                                                                                             |
| A05 | Mindestens ein echter OpenAI-Aufruf liefert validierte strukturierte Ausgabe; Modell-ID und Usage sind sichtbar.                                                                         | packages/ai/src/index.ts; apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts                                                                                                                     | BLOCKED_EXTERNAL | No application OpenAI credentials or approved paid test budget. Structured response path tested with mock provider only.                                                                                                                                   |
| A06 | Tests belegen taskabhängiges Routing, begrenzte Eskalation und Blockade bei fehlender Modellfähigkeit.                                                                                   | packages/ai/src/routing.ts; packages/ai/src/routing.test.ts; apps/api/tests/openai-configuration.integration.test.ts; apps/api/tests/paid.integration.test.ts                                                                                                                   | PASS_TEST        | Task-class routes (chat_operator, draft_social, draft_blog) with legacy tier fallback, bounded escalation eligibility, unverified route models denied at save and call time, route version recorded per AgentRun. Automatic Astra spending is not enabled. |
| A07 | Preis-, Termin- oder Produktstatus-Widerspruch verhindert betroffene Auto-Publikation.                                                                                                   | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts                                                                                       | PASS_TEST        | Verified fact precedence/conflict and current claim validation block affected content.                                                                                                                                                                     |
| A08 | Observe führt keinen externen Write aus, auch wenn der Prompt dazu auffordert.                                                                                                           | apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts; apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts                                                                                              | PASS_TEST        | Observe/live gate and test executor enforce no external write independent of content text.                                                                                                                                                                 |
| A09 | Assisted veröffentlicht ohne passende Einzelfreigabe nicht.                                                                                                                              | apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts                                                                                                                                                                       | PASS_TEST        | Assisted requires exact unexpired package approval.                                                                                                                                                                                                        |
| A10 | Autopilot publiziert zulässigen Routineinhalt innerhalb der aktivierten Policy ohne weitere Nutzerinteraktion.                                                                           | apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts                                                                                                                                                                                                         | PASS_TEST        | Real Redis autonomous synthetic retrieval/draft/review/local publication; live provider acceptance separate.                                                                                                                                               |
| A11 | Geänderte Content-/Asset-/Link-/Policy-Version wird vor Ausführung erneut geprüft.                                                                                                       | apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts; apps/api/src/modules/policy.ts; apps/api/src/modules/postiz-verification.integration.test.ts                                                                                                       | PASS_TEST        | Saved schedule, versioned package, connector/account and asset race fences.                                                                                                                                                                                |
| A12 | Budgetlimits bleiben bei parallelen Jobs atomar wirksam; fehlendes Budget startet keine kostenpflichtige Automatik.                                                                      | apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts                                    | PASS_TEST        | Atomic project-wide budgets, shared query/text run cap and unknown-cost retention.                                                                                                                                                                         |
| A13 | Medienrendering erzeugt nutzbare Dateien ohne Textüberlauf und mit korrekten freigegebenen Assets.                                                                                       | packages/creative/src; packages/creative/src/creative.test.ts                                                                                                                                                                                                                   | PASS_TEST        | Actual PNGs in four formats, original-logo hash, explicit asset rights and overflow rejection.                                                                                                                                                             |
| A14 | Postiz-Draft sowie autorisierter Test von Schedule/Publish und Statusabgleich funktionieren.                                                                                             | packages/connectors/src; packages/connectors/src/connectors.test.ts; apps/api/src/modules/publisher.ts; apps/api/src/modules/postiz-verification.integration.test.ts                                                                                                            | BLOCKED_EXTERNAL | Draft/schedule/now transport and observed-write proof mocked; no authorized installed-Postiz test post. Runtime schedules locally and hands off now.                                                                                                       |
| A15 | Matomo-Lesezugriff liefert echte Daten oder eine korrekt erklärte fehlende Konfiguration, keine erfundenen Werte.                                                                        | apps/api/src/modules/matomo.ts; apps/api/src/modules/matomo.integration.test.ts; packages/connectors/src/matomo.test.ts                                                                                                                                                         | PASS_TEST        | Actual report normalization/import SQL; missing goals/nulls/completeness explained. No runtime Matomo account verified.                                                                                                                                    |
| A16 | Blogadapter funktioniert gegen das gewählte Ziel; ohne Ziel ist Export geprüft und Live-Publikation ausdrücklich blockiert.                                                              | packages/connectors/src; packages/connectors/src/connectors.test.ts; apps/api/src/server.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                | PASS_TEST        | Portable article/PNG/metadata export tested; no target CMS chosen, live publishing remains blocked.                                                                                                                                                        |
| A17 | Slack-Ausnahme und eindeutig zugeordnete, autorisierte Rückmeldung funktionieren; UI-Rückweg ist unabhängig nutzbar.                                                                     | apps/api/src/modules/slack.ts; apps/api/src/modules/slack.integration.test.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                              | BLOCKED_EXTERNAL | Signed mapping/replay/versioned approval path tested with injected HTTP; real Slack delivery/reply requires account mandate.                                                                                                                               |
| A18 | CSV-Reimport dupliziert keine Messwerte; Währung, Zeitraum und fehlerhafte Zeilen werden geprüft.                                                                                        | packages/connectors/src; packages/connectors/src/connectors.test.ts; apps/api/src/server.ts                                                                                                                                                                                     | PASS_TEST        | CSV mapping, exact money, invalid-row reports, source identity and correction/dedup contracts.                                                                                                                                                             |
| A19 | Worker-Neustart verliert weder Arbeitsstatus noch ausstehende Freigaben.                                                                                                                 | apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts; apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts                                                                      | PASS_TEST        | Real worker kill/restart preserves one publication; completed paid job resumes saved content without another charge.                                                                                                                                       |
| A20 | Timeout nach externer Publikation erzeugt keine blinde doppelte Veröffentlichung.                                                                                                        | packages/connectors/src; packages/connectors/src/connectors.test.ts; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts; apps/api/src/modules/postiz-verification.integration.test.ts                                                                  | PASS_TEST        | Ambiguous handoff remains unknown and cannot resend.                                                                                                                                                                                                       |
| A21 | Doppelte Webhooks und wiederholte Freigaben erzeugen keine doppelten Nebenwirkungen.                                                                                                     | apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts; apps/api/src/modules/slack.integration.test.ts                                                                                                                       | PASS_TEST        | Consumed/stale approvals and durable signed replay protection.                                                                                                                                                                                             |
| A22 | Pause verhindert neue lokale Writes und klärt externe Termine inklusive nicht abbrechbarer Fälle.                                                                                        | apps/api/src/modules/pause.ts; apps/api/src/modules/calendar.ts; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts                                                                                                                                    | PASS_TEST        | Pause fences local writes; remote state remains actionable. Postiz whole-group cancellation unsupported and explicitly manual.                                                                                                                             |
| A23 | Zeitumstellung erzeugt keine doppelten oder verschwundenen geplanten Aufgaben.                                                                                                           | apps/api/tests/scheduling.integration.test.ts                                                                                                                                                                                                                                   | PASS_TEST        | Five actual SQL/auth cases pass: DST repeated/missing wall time, shared daily quota, spacing, owner-only workspace pause.                                                                                                                                  |
| A24 | Prompt-Injection, SSRF, XSS und Cross-Project-Zugriff werden mit negativen Tests abgedeckt.                                                                                              | packages/knowledge/src/extract.ts; safe-fetch.ts; packages/knowledge/tests/algorithms.test.ts; packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/tests/auth.integration.test.ts                                                          | PASS_TEST        | Untrusted text cannot gain authority; SSRF/DNS/IPv6/redirect, renderer escaping and cross-project denials.                                                                                                                                                 |
| A25 | Logs, Traces, Frontend-Bundle und Repo enthalten keine echten Secrets oder persönlichen Demo-Daten.                                                                                      | scripts/check-secrets.py; scripts/check-runtime-artifacts.py; docs/evidence/secret-scan.log                                                                                                                                                                                     | PASS_TEST        | Source pattern scan plus compiled-public-artifact comparison with local credentials; no values emitted.                                                                                                                                                    |
| A26 | Vollständiger Contentzyklus im Test wird ohne manuelle Eingriffe außerhalb definierter Ausnahmefälle beendet.                                                                            | apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                                    | PASS_TEST        | Actual UI/API/Redis test publication plus subsequent source revocation; no external post.                                                                                                                                                                  |
| A27 | Kleiner Datenbestand erzeugt ein unsicheres Experimentergebnis statt eines erfundenen eindeutigen Gewinners.                                                                             | apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts; apps/api/src/modules/lifecycle.ts                                                                                                                                                                  | PASS_TEST        | Small samples remain uncertain; metric corrections invalidate insights.                                                                                                                                                                                    |
| A28 | Desktop-/iPhone-Kernabläufe, Tastatur, Kontraste und reduzierte Bewegung werden im Browser geprüft.                                                                                      | apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                                                                                                             | PASS_TEST        | Desktop and 390px mobile core, keyboard, locale, reduced motion and overflow tests; four-workflow final run passed.                                                                                                                                        |
| A29 | Visueller Vergleich mit Konzept und EDS-Referenz dokumentiert; Original-Logo oder offene Asset-Blockade ausgewiesen.                                                                     | docs/VISUAL_FIDELITY.md; docs/ASSET_MANIFEST.md; apps/web/design/actual                                                                                                                                                                                                         | PASS_TEST        | Original mark retained byte-for-byte; actual screenshot/concept comparison recorded.                                                                                                                                                                       |
| A30 | Backup und Wiederherstellung in isolierter Umgebung getestet.                                                                                                                            | scripts/backup-restore-test.ts; docs/BACKUP_RESTORE_TEST_RESULT.json                                                                                                                                                                                                            | PASS_TEST        | Real isolated pg_dump/pg_restore, paused Observe restored projects, revocations/audits/unknown receipts retained.                                                                                                                                          |
| A31 | Connector-Ausfall, API-Limit und Modell-Ausfall werden begrenzt wiederholt und verständlich als Ausnahme behandelt.                                                                      | apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts; packages/connectors/src; packages/connectors/src/connectors.test.ts; apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts | PASS_TEST        | Bounded retries, network ambiguity, missing capability and model failures; provider transport mocked.                                                                                                                                                      |
| A32 | Alle enthaltenen Bedienaktionen sind funktionsfähig oder transparent wegen fehlender Fähigkeit deaktiviert.                                                                              | apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md; docs/API_CONTRACT.md                                                                                                                                                                                       | PASS_TEST        | Four actual browser workflows passed; unsupported live capabilities are labeled and real owner-only forms call validated actions.                                                                                                                          |
| H01 | Framework 1.1.0 und gewähltes Preset sind mit tatsächlichen Projektdateien und ADRs belegt.                                                                                              | docs/FRAMEWORK_BASELINE.md; docs/adr; .agentic/project-profile.yaml; docs/evidence/framework-check.log                                                                                                                                                                          | PASS_TEST        | Missing-only Framework 1.1.0 merge; actual archive hash discrepancy documented; schema validator0 errors and 12tests.                                                                                                                                      |
| H02 | Standalone- und Shared-Host-Varianten sind dokumentiert; keine Konflikte auf 80/443.                                                                                                     | infra/compose.standalone.yml; infra/compose.shared.yml; docs/SHARED_HOST_DEPLOYMENT.md; docs/evidence/container-acceptance.json                                                                                                                                                 | PASS_TEST        | Both fresh variants passed TLS/auth. Shared application/database/Redis have zero host-port bindings; isolated test proxy did not replace existing 80/443.                                                                                                  |
| H03 | Separate Compose-Projekte, Credentials, Volumes und Netzwerke verhindern unbeabsichtigte Stack-Übergriffe.                                                                               | infra/compose*.yml; docs/DEPLOYMENT_BOOTSTRAP.md                                                                                                                                                                                                                                | PASS_TEST        | Separate projects/volumes/networks, non-public database ports and distinct generated credentials.                                                                                                                                                          |
| H04 | CPU-/RAM-/Prozesslimits, Concurrency und Backpressure sind getestet; fehlende I/O-Garantien benannt.                                                                                     | infra/compose.yml; apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts; docs/OPERATIONS.md; docs/evidence/container-acceptance.json                                                                                                                         | PASS_TEST        | Actual cgroups enforce CPU/RAM/PID limits. Real queue/restart tests plus container Redis outage/recovery passed; 40 read probes all200/p95 10ms. No disk-IO or sustained-capacity guarantee.                                                               |
| H05 | Marketing-/Analytics-Ausfall führt nicht zu einer Pflichtabhängigkeit von Desk.                                                                                                          | infra/compose.yml; docs/HOSTING_DECISION.md                                                                                                                                                                                                                                     | PASS_TEST        | No Desk/Forecast runtime dependency or shared state in the Orbit topology.                                                                                                                                                                                 |
| H06 | Kein Agent kann Docker, Hostdateien, SSH oder Cloud-Provider administrieren.                                                                                                             | packages/ai/src/index.ts; apps/worker/src/main.ts; infra/compose.yml                                                                                                                                                                                                            | PASS_TEST        | No model tools/shell/SSH/cloud controls; fixed isolated PDF child only, no Docker socket or host mount.                                                                                                                                                    |
| H07 | Off-Host-Backup und isolierter Restore inklusive Medien und Entschlüsselungsmaterial sind nachgewiesen.                                                                                  | docs/BACKUP_RESTORE.md; docs/BACKUP_RESTORE_TEST_RESULT.json                                                                                                                                                                                                                    | BLOCKED_EXTERNAL | Local restore tested. Off-host destination, encrypted key escrow and production transfer not configured/authorized.                                                                                                                                        |
| H08 | Externe Erreichbarkeitsalarmierung ist dokumentiert und tatsächlich geprüft.                                                                                                             | docs/OPERATIONS.md; docs/DEPLOYMENT_BOOTSTRAP.md                                                                                                                                                                                                                                | BLOCKED_EXTERNAL | Local health/heartbeat tested; independent remote alarm endpoint/recipient and delivery test not configured.                                                                                                                                               |
| H09 | Ein Publishing-Cutover kann nicht zwei aktive Writer für denselben Bestand erzeugen.                                                                                                     | apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts; apps/api/src/modules/postiz-verification.integration.test.ts; docs/SERVICE_MIGRATION_PLAN.md                                                                                                           | PASS_TEST        | Single-database atomic handoff and instance-bound proofs tested; copied/restore stacks default writes off. Real dual-host cutover not performed.                                                                                                           |
| H10 | Rollback berücksichtigt Zielschreibvorgänge, Queue-Zustände und bereits externe Aktionen.                                                                                                | docs/SERVICE_MIGRATION_PLAN.md; docs/BACKUP_RESTORE.md; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts                                                                                                                                             | PASS_TEST        | Rollback procedure accounts for external receipts and ambiguous actions; isolated restore validation only, no production rollback.                                                                                                                         |
| H11 | Bestandsdienste, DNS, Forecast und Desk bleiben ohne spezifische Freigabe unverändert.                                                                                                   | docs/VPS_INVENTORY.md                                                                                                                                                                                                                                                           | PASS_LIVE        | Authorized read-only inventory of existing services completed; no host/DNS/Desk/Forecast mutations.                                                                                                                                                        |
| H12 | Ressourcen-/Kostenbericht trennt echte Messungen, Annahmen, Listenpreise und Vertragsdaten.                                                                                              | docs/RESOURCE_AND_COST_COMPARISON.md; docs/CONSOLIDATION_RECOMMENDATION.md                                                                                                                                                                                                      | PASS_LIVE        | Observed host metrics separated from capacity assumptions; missing contract costs and incomplete series stated.                                                                                                                                            |
| K01 | TXT/Markdown und zugelassene HTML-/Website-/GitBook-Quellen durchlaufen echte Extraktion, Versionierung, Chunking und Retrieval; problematische Dateitypen werden ehrlich abgewiesen.    | packages/knowledge/src/extract.ts; safe-fetch.ts; packages/knowledge/tests/algorithms.test.ts; packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                                                                   | PASS_TEST        | Real TXT/Markdown/HTML/PDF/DOCX extraction and incremental SQL ingestion; public allowlisted URL adapters.                                                                                                                                                 |
| K02 | Unveränderter Wiederimport erzeugt weder Dubletten noch unnötige erneute Dokument-Embedding-Aufrufe.                                                                                     | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts                                                               | PASS_TEST        | Identical imports preserve versions/vectors and avoid another document embedding call.                                                                                                                                                                     |
| K03 | Unterbrochener/fehlerhafter Versionsimport aktiviert keine gemischte Generation und verliert nicht unbemerkt die letzte zulässige Version.                                               | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                                                                                                                                                                  | PASS_TEST        | Atomic document generations reject partial/stale attachments and preserve eligible prior version.                                                                                                                                                          |
| K04 | Aktueller verifizierter strukturierter Preis gewinnt gegen einen semantisch gut passenden historischen Post mit altem Preis.                                                             | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                                                                                                                                                                  | PASS_TEST        | Structured current facts outrank historical generated price text.                                                                                                                                                                                          |
| K05 | Künftige und abgelaufene Fakten sowie Zeitzonen-/Intervallgrenzen werden zum geplanten und tatsächlichen Veröffentlichungszeitpunkt korrekt behandelt.                                   | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts                                                                                                                     | PASS_TEST        | Validity/embargo half-open intervals and execution preflight expiry tested.                                                                                                                                                                                |
| K06 | Widersprüchliche gleichrangige Fakten erzeugen eine konkrete Ausnahme; der Agent entscheidet nicht eigenmächtig über den gültigen Wert.                                                  | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                             | PASS_TEST        | Conflicting fact peers require complete owner resolution, no self-selected winner.                                                                                                                                                                         |
| K07 | Fehlender Beleg führt zu `insufficient_evidence`, Einschränkung oder berechtigter Blockade statt erfundener aktueller Produktbehauptung.                                                 | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts                                                               | PASS_TEST        | Insufficient or model-unapproved evidence blocks generation.                                                                                                                                                                                               |
| K08 | DE-/EN-Goldfragen belegen die semantische Retrievalqualität; echte Modell-Evaluation und Testvektorprüfung sind getrennt berichtet.                                                      | evals/knowledge; docs/RAG_EVALUATION_REPORT.md                                                                                                                                                                                                                                  | BLOCKED_EXTERNAL | 64 DE/EN fixture SQL cases pass. Genuine paid semantic quality/latency not run without credential and budget.                                                                                                                                              |
| K09 | Exakte Namen/Ticker/URLs/IDs werden durch lexikalische oder strukturierte Suche auch ohne semantischen Treffer gefunden.                                                                 | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                                                                                                                                                                  | PASS_TEST        | Exact lexical/name/ID/fact-key retrieval independent of vector match.                                                                                                                                                                                      |
| K10 | Fremde Projekte/Mandanten liefern keine Dokumente, Chunks, Embeddings, Vorschauen, Titel oder Evidence-Links; Shared Collections benötigen explizite Rechte.                             | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/tests/auth.integration.test.ts                                                                                                                                                         | PASS_TEST        | Tenant/project filters before ranking and FORCED RLS; foreign preview/evidence denied.                                                                                                                                                                     |
| K11 | Datenbanktests mit der echten nicht privilegierten App-/Worker-Rolle und wiederverwendeten Connections belegen RLS-/Kontextgrenzen.                                                      | packages/db; packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                                                                                                                                                     | PASS_TEST        | Restricted app/auth roles and reused connection context isolation actually executed.                                                                                                                                                                       |
| K12 | Lesbare interne oder embargo-belegte Fakten dürfen nicht in öffentlichen Content gelangen; erlaubter Verwendungszweck wird serverseitig geprüft.                                         | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                                                                                                                                                                  | PASS_TEST        | Public/model/internal/embargo rights independently filtered before retrieval and export.                                                                                                                                                                   |
| K13 | Daten ohne Freigabe zur externen Modellverarbeitung erreichen weder Embedding- noch Generierungs-/Reranking-Aufrufe.                                                                     | apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts; packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                               | PASS_TEST        | Model-right withdrawal at handoff/result boundaries tested; no unauthorized paid transmission.                                                                                                                                                             |
| K14 | Dokument-/Website-Prompt-Injection kann weder Tools/Secrets abrufen noch Routing, Faktenautorität, Budget oder Publikationspolicy umschreiben.                                           | packages/knowledge/src/extract.ts; safe-fetch.ts; packages/knowledge/tests/algorithms.test.ts; packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; packages/ai/src/index.ts                                                                         | PASS_TEST        | Untrusted text has no tool access and cannot grant fact authority or execution permission.                                                                                                                                                                 |
| K15 | SSRF-Negativfälle umfassen IPv4/IPv6, Redirects, DNS-/Zielprüfung, Metadatenziele und eingebettete Browser-/Asset-/Sitemap-Requests.                                                     | packages/knowledge/src/extract.ts; safe-fetch.ts; packages/knowledge/tests/algorithms.test.ts                                                                                                                                                                                   | PASS_TEST        | IPv4/IPv6/mixed DNS, metadata/private targets, rebinding, redirects and robots work bounds.                                                                                                                                                                |
| K16 | Quellen-/Dokumentlöschung oder Rechteentzug sperrt Retrieval, Caches, Exporte, Evidence und abhängige Publikationen sofort; physische Bereinigung ist nachvollziehbar.                   | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                             | PASS_TEST        | Physical chunk/vector/copied evidence purge, tombstones and current export checks.                                                                                                                                                                         |
| K17 | Gleichzeitig laufender oder wiederholter Import/Embedding-Job kann eine entzogene Quelle nicht wieder aktivieren.                                                                        | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts                                                               | PASS_TEST        | Source generation, active document and manifest fences reject stale in-flight results; costs retained.                                                                                                                                                     |
| K18 | Modell-/Dimensionswechsel baut getrennte Indexgenerationen auf; Query-/Dokumentvektoren inkompatibler Profile werden nicht vermischt.                                                    | packages/knowledge/src/indexes.ts; packages/knowledge/tests/index-generations.integration.test.ts; apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts                                            | PASS_TEST        | Separate profiles/generations, same-profile checkpoint, baseline rollback and incompatible dimensions rejected.                                                                                                                                            |
| K19 | Installationsprobe enthält lauffähige pgvector-Erweiterung, Versionen, Schema und Indizes; gewählte Prisma-Integration ist tatsächlich getestet.                                         | packages/db; scripts/db-deploy.ts; docs/KNOWLEDGE_ARCHITECTURE.md                                                                                                                                                                                                               | PASS_TEST        | Actual PostgreSQL 17/pgvector 0.8.6 migration, SQL vector arithmetic and role permissions.                                                                                                                                                                 |
| K20 | Berechtigtes, gefiltertes Retrieval wird gegen exakte Baseline geprüft; bei aktiviertem ANN zusätzlich Recall und Unterfüllung testen, nie Filter entfernen.                             | evals/knowledge; docs/RAG_EVALUATION_REPORT.md                                                                                                                                                                                                                                  | PASS_TEST        | Exact filtered SQL vector baseline; ANN deliberately not enabled, no filter-relaxing fallback.                                                                                                                                                             |
| K21 | Lexikalischer und semantischer Zweig werden nachvollziehbar fusioniert; Tokenlimits und Reduktion redundanter Chunks funktionieren.                                                      | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; packages/knowledge/tests/algorithms.test.ts                                                                                                                                                     | PASS_TEST        | FTS/vector RRF fusion with explicit profile, deduplication and token budget.                                                                                                                                                                               |
| K22 | Quellenanker/Belegstellen lassen sich auf die konkrete Originalversion zurückführen; public Renderer leakt keine privaten oder signierten Quellenlinks.                                  | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; packages/connectors/src/blog.ts                                                                                                                                                                 | PASS_TEST        | Exact original version/anchor references; public bundle requires current public evidence and safe HTTPS links.                                                                                                                                             |
| K23 | Relevante Quellen-/Faktenänderung invalidiert abhängige Entwürfe/Freigaben/Termine, lässt aber unabhängige Arbeit weiterlaufen.                                                          | packages/knowledge/src; apps/api/src/modules/marketing/pipeline/knowledge-impact.ts; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/tests/knowledge-invalidation.characterization.integration.test.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                             | PASS_TEST        | Dependent drafts/approvals/intents invalidated; unrelated facts/content retained.                                                                                                                                                                          |
| K24 | Publikations-Preflight erkennt abgelaufene/geänderte Evidence und Rechte; parallele Updates/Worker verhindern keine erneute Prüfung.                                                     | apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts; apps/api/src/modules/publisher.ts                               | PASS_TEST        | Fresh claim/package rights before handoff and after media upload; concurrent withdrawal quarantine.                                                                                                                                                        |
| K25 | Remote-Schedules werden bei kritischen Änderungen abgeglichen/abgebrochen, soweit möglich; nicht abbrechbarer oder unklarer Zustand ist sichtbar statt fälschlich sicher.                | packages/connectors/src; packages/connectors/src/connectors.test.ts; apps/api/src/modules/publisher.ts; docs/CONNECTOR_CAPABILITIES.md                                                                                                                                          | PASS_TEST        | Bounded status reads preserve cancellation requirement; unknown/not-provably-cancelable remote state stays visible.                                                                                                                                        |
| K26 | Eigene erzeugte Posts und abgeleitete Zusammenfassungen können nicht als unabhängige Faktenverifikation zurück in Structured Knowledge aufsteigen.                                       | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts                                                                                                                                                                                                  | PASS_TEST        | Generated sources cannot self-promote into independent verified facts.                                                                                                                                                                                     |
| K27 | Memory-Insights referenzieren reproduzierbare Messdaten; kleine Stichproben und Datenkorrekturen erzeugen Unsicherheit/Revision statt erfundener sicherer Gewinner.                      | apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts; apps/api/src/modules/matomo.integration.test.ts                                                                                                                                                    | PASS_TEST        | Deterministic snapshots, uncertainty, corrected row versions and insight invalidation.                                                                                                                                                                     |
| K28 | Retrieval-/Prompt-/Dokumentcaches sind nach Projekt, Zweck und Rechten getrennt; Änderungen/Löschungen invalidieren betroffene Einträge.                                                 | packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts                                                               | PASS_TEST        | Project/purpose/model-use retrieval keys and current evidence validation; stale results quarantined.                                                                                                                                                       |
| K29 | Embedding-, Rerank- und Reindex-Budgets bleiben auch bei parallelen Jobs, Fehlern und Wiederholungen begrenzt; unbekannte Kosten werden nicht als null verbucht.                         | apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts                                    | PASS_TEST        | Atomic daily/monthly and shared-run reservations; no paid retry under another state, unknown remains counted.                                                                                                                                              |
| K30 | Isolierter Restore respektiert Tombstones und Quellenrechte; zunächst keine externen Writes oder unbegrenzte kostenpflichtige Reindexierung.                                             | scripts/backup-restore-test.ts; docs/BACKUP_RESTORE_TEST_RESULT.json                                                                                                                                                                                                            | PASS_TEST        | Isolated restored tombstones/rights preserved, all projects paused Observe, no worker/external write.                                                                                                                                                      |
| K31 | Knowledge-UI zeigt Quellen, Fakten, Konflikte, Inspector und Auswirkungen mit echten Zuständen; relevante iPhone-Pfade sind getestet.                                                    | apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                                                                                                             | PASS_TEST        | Actual sources/facts/conflicts/evidence inspector/dependency status and mobile core paths.                                                                                                                                                                 |
| K32 | Mindestens 60 versionierte Evalfälle, vereinbarte Gates, Latenz/Kosten und Modell-/Index-/Commitstände im tatsächlichen RAG-Evaluationsbericht nachgewiesen.                             | evals/knowledge/deterministic-v1.json; docs/RAG_EVALUATION_REPORT.md                                                                                                                                                                                                            | PASS_TEST        | 64 versioned synthetic SQL cases, gates, timings/cost0, source/dataset hashes. Live quality separately blocked at K08.                                                                                                                                     |
| B01 | Setup und Preflight trennen fehlende Konfiguration, interne Funktionsfähigkeit, Testbereitschaft und konkrete Live-Bereitschaft; Observe ist Installationsdefault.                       | apps/api/src/modules/readiness.ts; packages/knowledge/src/indexes.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                                       | PASS_TEST        | Observe default and current DB-based capability proof; mere envflag/credentials cannot unlock live readiness.                                                                                                                                              |
| B02 | Mehrere Kampagnen/Worker können gemeinsame Kanalquoten, Slotreservierungen und Budgetgrenzen nicht gegenseitig überlaufen.                                                               | apps/api/src/modules/{budget,generation,ingestion,retrieval,reindex,index-evaluation}.ts; apps/api/tests/paid.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts                                                                  | PASS_TEST        | Serialized project reservations enforce shared channel/budget ceilings. Five actual SQL DST/multi-campaign concurrency/auth tests passed.                                                                                                                  |
| B03 | Duplikat-/Themenprüfung unterscheidet erlaubte Kanaladaption von unnötig wiederholten Beiträgen; manuelle Kalendersperren bleiben wirksam.                                               | apps/api/src/modules/editorial.ts; apps/api/src/modules/calendar.ts; apps/api/src/modules/planning.ts; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts                                                                                              | PASS_TEST        | Exact/claim-overlap duplicate protection, deliberate cross-channel lineage, current rights, persistent manual blocks.                                                                                                                                      |
| B04 | Wiederkehrende Fehler werden gebündelt; mobile/Slack-Freigaben bleiben eindeutig, versioniert und geschützt vor Replay oder veralteten Vorschauen.                                       | apps/api/src/modules/slack.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/src/modules/policy.ts; apps/api/tests/core.integration.test.ts                                                                                                                       | PASS_TEST        | Grouped exceptions, one-use mapped signed approval and stale snapshot denial; transport/semantic prerequisite mocked explicitly.                                                                                                                           |
| B05 | Operations-UI verwendet reale Worker-/Queue-/Knowledge-/Connectorzustände und ermöglicht nur begrenzte rollenbasierte Wiederanlaufaktionen.                                              | apps/api/src/modules/runtime.ts; apps/worker/src/main.ts; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md                                                                                                                                                   | PASS_TEST        | Real heartbeat/outbox/job/provider state and role-limited actions; no host restart controls.                                                                                                                                                               |
| B06 | Ein simulierter siebentägiger Ziel-/Content-/Knowledge-Zyklus bewältigt Update, Ausfall, berechtigte Ausnahme und Folgeplanung ohne unautorisierte Writes.                               | apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts; apps/worker/src/main.ts; apps/worker/tests/workflow.integration.test.ts; docs/evidence/seven-day-cycle.log                                                                                         | PASS_TEST        | Seven simulated days: content cycle, measured memory, mocked provider outage, pause, knowledge update, bounded follow-up; actual worker restart separately verified.                                                                                       |
| B07 | Datenfluss zu OpenAI und Speicherung sind dokumentiert; Self-Hosting oder `store=false` werden nicht als unbelegte vollständige Lokalität/ZDR beworben.                                  | docs/MODEL_ROUTING.md; packages/ai/src/index.ts                                                                                                                                                                                                                                 | PASS_TEST        | Data egress, store:false limits, approval and budget documented; no unsupported locality/ZDR claim.                                                                                                                                                        |
| B08 | Korrektur, Export, Retention und Löschung von Facts/Memory sind funktional; öffentliche Artefakte enthalten keine privaten Beispieldaten oder Secrets.                                   | apps/api/src/modules/lifecycle.ts; packages/knowledge/src; packages/knowledge/tests/knowledge.integration.test.ts; apps/api/src/modules/workflow.ts; apps/api/tests/safety.integration.test.ts                                                                                  | PASS_TEST        | Fact withdrawal, metric correction, memory deletion/history purge, retention and authorized exports.                                                                                                                                                       |
| B09 | Frische Standalone- und Shared-Host-Testinstallation sind nachvollziehbar; gebaute Kernansichten sind gegen die EDS-/Liquid-Glass-Vorgaben geprüft.                                      | infra; apps/web; apps/web/tests/workspace.spec.ts; docs/VISUAL_FIDELITY.md; docs/evidence/container-acceptance.json                                                                                                                                                             | PASS_TEST        | Both fresh Linux ARM64 installations passed real HTTPS/core auth and branded PNG runtime checks; production browser workflows and seven visual comparisons passed.                                                                                         |
| B10 | Dependency-/Secret-/Lizenzprüfung und reproduzierbare CI laufen oder fehlende Werkzeuge sind explizit als offene Gates ausgewiesen; keine öffentliche Repo-Veröffentlichung.             | docs/evidence/dependency-audit.json; scripts/check-secrets.py; .github/workflows/orbit-ci.yml                                                                                                                                                                                   | PASS_TEST        | Local test/build/schema/secret/dependency/license checks; CI configured but no remote repository run/publication.                                                                                                                                          |
| B11 | Tatsächliche Bestandszugriffe bleiben read-only; keinerlei Training, Backtest, Hoständerung, Migration oder verborgenes Live-Publishing als Smoke-Test.                                  | docs/VPS_INVENTORY.md                                                                                                                                                                                                                                                           | PASS_LIVE        | Existing-host reads only; no training/backtest/deployment/DNS or hidden live posts.                                                                                                                                                                        |
| B12 | Alle Pflichtanforderungen sind in Traceability/Abnahme erfasst; Statuscheckpoint ermöglicht Fortsetzung, externe Blockade wird nicht mit fehlender interner Implementierung verwechselt. | docs/REQUIREMENTS_TRACEABILITY.md; docs/IMPLEMENTATION_STATUS.md                                                                                                                                                                                                                | PASS_TEST        | All 88 IDs tracked individually; 79 test passes, 3 read-only live observations and 6 concrete external criteria; no remaining internal NOT_RUN.                                                                                                            |

## Interpretation and deliberate boundaries

A05/K08 require genuine paid model acceptance and remain blocked by missing application credentials and an approved test budget. A14/A17 require explicitly authorized real provider tests. H07/H08 require an off-host destination/key-escrow process and an independent alarm destination. Those prerequisites are external. Container boot, UI and scheduling validation are complete; their test evidence does not substitute for these live prerequisites.

No ANN, live-accepted image generation, arbitrary CMS endpoint, mail engine, paid-ad account control, private community scraping or automatic Postiz group deletion is claimed. The optional GPT Image 2.5 adapter exists locally, but genuine provider availability, usage and cost remain `BLOCKED_EXTERNAL` until a separately approved bounded run. Postiz local scheduling uses due-time `now` handoff and displays unsupported remote cancellation honestly.


## SEO MCP expansion (2026-11-29, local)

| Requirement | Evidence | Boundary |
|---|---|---|
| Eleven read reports, project selection, consistent response schema | `seo/tools.test.ts`, `seo/report-service.test.ts`, `seo-mcp.integration.test.ts` | Existing website tool retained; no remote writes |
| GSC totals, keywords/pages, comparison, country/device, sorting/cursor | Provider HTTP tests and synthetic FamilyPlan gateway fixture | Bounded/possibly omitted Google rows explicitly labeled |
| Sitemaps and one-URL inspection | Provider fixed-endpoint tests, gateway fixture | No live URL test or sitewide index inventory |
| Optional Matomo | `marketing/analytics/seo-summary.test.ts`, gateway revocation test | Existing imported all-traffic metrics only; unavailable fields remain null |
| Missing/expired integrations and secret-safe status | Provider errors, report service tests, gateway fixture | Configuration status is not live token verification |
| Scope, roles, projects, activation, grants, cache revocation | SEO core, OAuth/tool and gateway integration tests | Final actor/credential check before aggregate release |
| Internal agent reuse and existing MCP behavior | Tool registry/capability and MCP regression suites | No new automated agent workflow is scheduled |
| Real ChatGPT/GSC acceptance | Existing connector project discovery only | New tools await separately approved deployment and client refresh |

Current exact test outcomes, baseline failures and live follow-ups are recorded in
[evidence/SEO_MCP_IMPLEMENTATION.md](evidence/SEO_MCP_IMPLEMENTATION.md).

## SEO Intelligence V2

| Requirement | Implementation and verification |
| --- | --- |
| Tenant-bound aggregates, checkpoints, quotas and retention | `SeoPerformanceDaily`, `SeoIntelligenceRun`, `SeoSnapshot`, project RLS and `intelligence-sync.integration.test.ts` |
| Separate measured sources and coverage | Existing `report-service.ts` and Marketing `analytics/seo-summary.ts`; report, Matomo and gateway fixture suites |
| Evidence, deduplication, CMS and Work | `recommendation-rules.ts`, `recommendation-store.ts`, `content-mapping.ts`, approved handoffs and integration tests |
| Controlled crawler | `audit-engine.ts`, `audit-transport.ts`, isolated fixtures and [threat analysis](evidence/SEO_INTELLIGENCE_SECURITY_REVIEW.md) |
| Reports, tools, scopes and agent catalog | SEO contributions, `intelligence-tools.ts`, scheduler, notification preferences and MCP contract tests |
| Responsive workflow | Existing SEO web module and `apps/web/tests/seo.spec.ts` |

See [plan](plans/SEO_INTELLIGENCE.md) and [verification](evidence/SEO_INTELLIGENCE_IMPLEMENTATION.md).

The [SEO MCP regression follow-up](evidence/SEO_MCP_REGRESSION.md) links the
FamilyPlan observations to Matomo state diagnostics, partial date metrics,
binding revalidation, stored audit and recommendation evidence, Google sitemap
semantics and automated contract verification.


## Reusable Blog & SEO agent (2026-11-30, local)

| Requirement | Implementation / evidence | State |
|---|---|---|
| Reuse the same native agent across unrelated projects | `cms/agent-template.ts`, `cms/editorial.ts`; two-project SQL and browser fixtures | Local implementation |
| Website/language validation, replay-safe CMS drafts and linked translations | `cms/tools.ts`, `cms-agent.integration.test.ts` | Local implementation |
| Public fact/source rights and immutable approval evidence | `cms/editorial-context.ts`, CMS revision/preflight hooks | Local implementation |
| Optional search reports, web research, image and Social proposals | Module capability catalog; existing budgets and exact approval paths | Local implementation; no paid/live acceptance |
| Guided reusable setup and review before activation | `cms/agent-setup.tsx`, `cms-agent.spec.ts` | Browser validated at 320/390/759/761/1440/2560 px |

See [Blog & SEO agent](BLOG_SEO_AGENT.md) and its [validation record](evidence/BLOG_SEO_AGENT.md).

## SEO AP01 Keyword Intelligence

The [machine-readable SEO requirement matrix](seo/REQUIREMENTS.json) and
[acceptance criteria](seo/ACCEPTANCE.json) trace the four work packages to
implementations and evidence. AP01 evidence includes provider fixtures, real
database roles, budget concurrency, Orbit approval, MCP consent and browser
workflows. See the [AP01 validation report](seo/evidence/SEO_AP01.md).
The [MCP research acceptance record](seo/evidence/SEO_MCP_RESEARCH_ACCEPTANCE.md)
traces retained research analysis and bundled adoption to the local checks.

## SEO AP02 Research and Competitive Intelligence

The [AP02 evidence record](seo/evidence/SEO_AP02.md) links authorized tracking,
competitive research, topic grouping, inventory and recommendations to the
[SEO requirement matrix](seo/REQUIREMENTS.json) and
[acceptance criteria](seo/ACCEPTANCE.json).


## Native Analytics AP01 (local, 2026-12-16)

| Requirement | Owning implementation | Evidence | State |
|---|---|---|---|
| Independent licensed module/site administration | `modules/analytics`, module catalog, native web module | management and module suites; real-shell UI fixtures | PASS_LOCAL |
| Independent capture under Core outage | collector, store003 availability projection | process/browser acceptance including stale deadline | PASS_LOCAL |
| Durable tenant-scoped, deduplicated persistence | separate Analytics SQL/store | real-role SQL and retry/retention tests | PASS_LOCAL |
| Consent browser SDK and authenticated server events | SDK, collector | SDK, HTTP/auth and actual browser tests | PASS_LOCAL |
| Operating lifecycle | independent Compose/image, worker/maintenance, monitor probe | local load, dump/restore, image smoke | PASS_LOCAL; production receiver/rollout separately gated |
| Analytics engine/integrations/migration | AP02–AP04 | [plan](plans/orbit-analytics/README.md) | NEXT |


## Native Analytics visitor and session quality (AP01 follow-up)

| Requirement | Owning implementation | Local verification |
|---|---|---|
| Consented continuity, session timeout, reload and multiple tabs | Browser SDK and FamilyPlan pilot | Real Chromium/WebKit IndexedDB and FamilyPlan static-export probes |
| Durable ingestion, stable retries and exact origin/site isolation | Browser collector and separate Analytics store | Collector contracts, real-role PostgreSQL reports, process restart and isolated restore |
| Consistent versioned reports and preserved history | Report store, native REST and MCP reads, Analytics workspace | Shared metric fixture, boundary cases across days, real OAuth and browser-rendered reports |

Production activation and further parallel measurement require their own approval. [Versioned metrics and compatibility](ANALYTICS.md#browser-visitor-and-session-quality-v2).

## Native Analytics confirmed business conversions (AP02 follow-up)

| Requirement | Local contract and verification |
| --- | --- |
| Site-specific micro and macro goals and historical compatibility | Forward-effective goal revisions, distinct legacy classification, and independent traffic and conversion definition switches. Scoped PostgreSQL report tests cover deduplication, historical reads, and comparison. |
| Exactly-once authenticated business evidence | Typed collector envelope, stable publisher business keys, atomic replay conflicts and separate AP01 browser context. Collector, worker and store tests cover durability, unmatched goals and site boundaries. |
| Exact monetary reporting | Integer minor units by currency and separate gross paid and order value. Same-scope costs are required for cost-derived metrics. |
| Shared report semantics and publisher consent | The native REST and MCP conversion reads use the same report. FamilyPlan exercises signup consent and withdrawal in Chromium and WebKit. Stripe baseline and activation verification are release gates. |


## Native Analytics data quality and provider comparison (AP03 follow-up)

| Requirement | Local contract and verification |
| --- | --- |
| Transparent event processing and coverage | Migration 008, real-role populated 007 upgrade and restart tests, heartbeat/probe evidence and explicit monitored-zero state. |
| Read existing Matomo archives | Transfer and Marketing adapters, scoped local reads, segment and method selection, correction and freshness provenance, no provider requests. |
| Guarded comparison | Per-metric evidence and definitions, matching site and local period, exact guarded absolute and relative deltas, independently authorized REST and MCP. |
| Separately inspect test traffic | Immutable test sites with separate origins, credentials and scoped identities. Measurement reports exclude test sites by default. |
| Usable report surfaces | Shared Analytics components, accessible period/segment/site controls, stored report inspection and localized missing-data states. |


## Native Analytics AP02 (local, 2026-12-16)

| Requirement | Implementation | Evidence | Status |
|---|---|---|---|
| Exact metrics and flexible time comparisons | independent reporting SQL, metric definition v1 | real-role SQL DST/leap/range-unique fixtures | PASS_LOCAL |
| Late events and repeatable hour/day aggregates | durable derived queue and bounded recomputation | failure/restart/replay/timezone fixtures | PASS_LOCAL |
| Geography without invented identity/location | authenticated consented coarse backend codes; unknown coverage | collector and SQL negative/partial tests | PASS_LOCAL |
| Native UI, realtime and quality | module reports and11widgets | 9UIunit/4report-browser scenarios,6viewport widths | PASS_LOCAL |
| Studio tables/layouts/site/date settings | analytics.report and analytics.overview registries | 31shared tests, API Studio authorization and browser layouts | PASS_LOCAL |
| Existing Matomo/tenancy/queue behavior | existing owning modules preserved | 44regressions plus7access-matrix tests | PASS_LOCAL |

See [AP02](plans/orbit-analytics/AP02.md) and [validation](plans/orbit-analytics/VALIDATION.md). No deployment, primary-provider activation or seven-day comparison is claimed.

## Native Analytics AP03 (local, 2026-12-16)

| Requirement | Implementation / evidence | State |
| --- | --- | --- |
| Versioned goals, exact values, authenticated replay protection | Store migration005, conversion contract/materialization,89-test independent suite | LOCAL_PASS |
| Ordered funnels, unknown identities and pending work | Funnel SQL/algorithm fixtures and final browser scenarios | LOCAL_PASS |
| Native/Matomo modular consumers and SEO mapping | Registered provider contracts, additive nullable binding migration; final45 regressions +3 contract cases | LOCAL_PASS |
| Fourteen MCP reads with explicit consent and provenance | Analytics tools and scope metadata;47 gateway tests | LOCAL_PASS |
| Native configuration/reporting UI and Studio tables |12 UI +12 Studio tests,5 final AP03 browser scenarios | LOCAL_PASS |
| Deployment, live parallel comparison, primary-provider activation | AP04 and separate owner decisions | NOT_AUTHORIZED_NOT_EXECUTED |

See [AP03](plans/orbit-analytics/AP03.md) and [validation](plans/orbit-analytics/VALIDATION.md). No live traffic or migration is implied by local acceptance.

## Native Analytics AP04 (local, 2026-12-16)

| Requirement | Implementation / evidence | State |
| --- | --- | --- |
| Historical source identity, original definitions and corrections | Independent migration006/import role; real-role history/revision/RLS tests | LOCAL_PASS |
| Resumable, idempotent and authorized migration | Core preview/run/outbox, persisted exact pending batch; lost acknowledgement, correction and revocation tests | LOCAL_PASS |
| Import UI, provenance and Studio compatibility | Three migration table profiles; 15 UI, 15 Studio and final browser fixtures | LOCAL_PASS |
| Daily comparison with honest missing data | Closed-day provider-fetch completeness, native coverage and mapped-goal fixtures; seven consecutive days and fresh fingerprint gate | LOCAL_PASS; real observations pending |
| Explicit provider selection and rollback | Authorized versioned selection and primary-report routing; current authority/stale fingerprint tests | LOCAL_PASS; no production switch |
| FamilyPlan consented parallel pilot | Separate commit `3a5a0a06`; 218 web tests, two browser engines, fresh consent/withdrawal and Matomo regression | LOCAL_PASS; default off |
| Restore, outage, restart and operating guidance | 98-test independent acceptance, imported revisions/checkpoint restore; release/rollback plan | LOCAL_PASS; production operations pending |
| Seven completed real comparison days and provider decision | Separate approved deployment and subsequent live evidence | NOT_STARTED_NOT_AUTHORIZED |

See [AP04](plans/orbit-analytics/AP04.md), [validation](plans/orbit-analytics/VALIDATION.md) and [release plan](plans/orbit-analytics/RELEASE_PLAN.md). All automated evidence is local; no synthetic fixture counts toward the live observation period.
