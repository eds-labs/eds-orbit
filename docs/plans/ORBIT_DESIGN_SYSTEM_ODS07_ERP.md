# ODS 07.2–07.7 · ERP migration to the Orbit Design System

Mario approved this plan as the basis for the ERP migration. Implementation starts after an explicit request.

Move the remaining ERP web surfaces onto the Orbit Design System so staff encounter familiar navigation, lists, forms, Quick Edit, document actions and feedback across customer management, purchasing, stock, shipping and finance. Keep existing business workflows, role and license gates, document contracts, published Studio layouts and personal settings usable throughout the migration.

Work in one implementation branch with reviewable checkpoints. Start from the Inventory article workspace and ODS 07.1 Sales as verified design references. Apply the smallest shared change that serves each workflow, then test it in the real ERP shell. The [machine-readable surface catalog](ORBIT_DESIGN_SYSTEM_ODS07_ERP_CATALOG.json) records 124 logical surfaces and cross-cutting entries, 67 ERP navigation targets outside Commerce, 17 excluded Commerce targets, and measured ODS counts by source, module and rule.

## Repository baseline and current evidence

| Check | Result at planning |
| --- | --- |
| Source revision | The remote `refs/heads/main`, local `main` and `origin/main` resolve to `2e8bbae4aa9b04cbaca429149cf8050adf4274f3`. The user-supplied reference is current. The primary checkout is on another branch with unrelated edits. The scanner and validators ran in the clean existing Main checkout. |
| ODS and CI | ODS 06.G blocking is active from `721f0838`. ODS 07.1 Sales is integrated through `dec296a5`, with release images pinned at the audit revision. The [scheduled Orbit acceptance run for the exact revision](https://github.com/eds-labs/eds-orbit/actions/runs/53111419481) is green across the inventory, three test shards, and browser/build jobs. Its scheduled design scan is diagnostic. The local scan independently exercised the active blocking comparison. |
| Current local ODS inventory | Node 24.18.0, pnpm 11.19.0, 1,110 files scanned. The blocking run exited zero with **4,263 known occurrences**, **zero new**, **zero exceptions**, **zero review items** and **zero baseline removals**. Design tokens matched all six generated files. |
| Repository validators | `pnpm framework:check` passed. The ERP requirements validator passed with 621 requirements, 598 original source rows and 621 statuses. |
| Studio partner catalog | The existing check fails on Main because the coverage script does not map `crm.partner.history.commerce` to the registered `erp.partner.history.commerce` panel. The same check passes on the local CRM checkpoint at `03821aac`. Treat this as a reproducible catalog-validation gap. The source change adds the checker mapping and refreshes the evidence data. Runtime authorization and placement still need the partner fixture check. |
| Evidence limits | The inventory is current source and checker evidence. Existing CI and previously recorded browser evidence establish reference coverage. The per-surface responsive and accessibility risks in this plan need confirmation with the planned signed-in fixture and viewports. No browser stack was started for planning. |

Sources for the contracts and history are the [design system](../DESIGN_SYSTEM.md), [ODS roadmap](ORBIT_DESIGN_SYSTEM.md), [Inventory pilot](../evidence/ODS_06_ERP_PILOT.md), [pilot hardening](../evidence/ODS_06_1_PILOT_HARDENING.md), [gate acceptance](../evidence/ODS_06_G_GATE_ACCEPTANCE.md), [Sales acceptance](../evidence/ODS_07_1_SALES_MIGRATION.md), [Orbit Studio](../ORBIT_STUDIO.md), [ERP roadmap](../erp/ROADMAP.md), [requirements catalog](../erp/requirements/README.md), [implementation status](../IMPLEMENTATION_STATUS.md), [requirements traceability](../REQUIREMENTS_TRACEABILITY.md), and [Orbit engineering guidance](../../.agentic/orbit-guide.md).

### How the inventory was built

- Start from the registered web manifests and `packages/module-contracts/src/erp-navigation.ts`. Reconcile platform route registrations, the settings registry and `apps/web/src/platform/erp/navigation.ts`. Read the mounted source and Studio registries. Expand grouped query variants, Quick Edit, full views, tabs, dialogs, output and permission states that share a route.
- The canonical project prefix is `/p/{projectId}`. ERP target links carry `erpView` and the domain's existing selectors. Settings use `/manage/p/{projectId}/modules/...`. Keep ordinary URLs, registered target/favorite IDs and compatibility paths, including `/finance/clients`, `/finance/sales` and `/finance/shipping`.
- Treat Inventory articles and accepted Sales surfaces as references and audit deltas. The catalog separately identifies partial migration, legacy presentation, shared platform, specialized and protected presentation, retained contract exceptions, compatibility boundaries and excluded routes.
- Per-surface counts show known occurrences in its explicitly referenced source files, including direct imported CSS modules. A shared file can appear on multiple surfaces. For package targets use the exclusive source and selector pools below. A zero scanner count does not establish keyboard usability or visual parity.
- Keep scope ownership independent of menu placement. Finance invoice queries under Purchasing and Sales still belong to Finance. Tax rate configuration is Inventory-owned and assigned to ODS 07.7. The Logistics dispatch URL hosts a Sales implementation, with both module permissions and the independent dispatch flag. Sales-issued invoices continue to have a separate document workspace.
- Verify newly merged capabilities against the source before adding them to the work list. The planning scan found no standalone purchase-request or RFQ workspace, separate demand proposal dashboard, separate ERP BI report host, or general claims workspace beyond the existing return/replacement and partner integrations. If an owning feature later adds a surface, build it with the agreed ODS patterns under that feature's delivery.

## Scope and ownership

| Package | Existing workflow and ODS goal | Protected boundary |
| --- | --- | --- |
| 07.ERP.00 and .01 | Baseline, ERP context navigation, core page/list/record composition, reusable fields, feedback and ERP import/export entry | Route keys, business context, favorite targets, typed workspace geometry, approved import preview and confirmation |
| 07.2 | CRM, separate customer and supplier navigation, partner records, contacts, addresses, groups, linked histories and payment/delivery conditions | Shared partner identity, independent module profiles, versioned draft and source-owned access |
| 07.3 | ERP, inventory, purchasing and Logistics dashboards, Finance overview/reports, Sales cockpit and customer metrics, existing widgets on project Home | Current calculations, existing periods, filters, read APIs, report and export contracts, published layouts and profiles |
| 07.4 | Order list, draft and full record, lines, source and supplier prices, purchase price lists, replenishment handoff, receipts and direct fulfillment | Purchasing owns documents/prices, Inventory owns stock operations, supplier and customer permissions remain distinct |
| 07.5 | Gap audit of articles and related records, plus warehouses, stock, movements, counts, transfers, holds and traceability | Availability and reserve math, location data, ledger, tracking, approvals and AP PACK interop |
| 07.6 | Web dispatch, shipment, return, tracking, tools and settings, documents and print queue | Workflow, carrier, charge/tax and print execution, stock movements and Finance refund authority |
| 07.7 | Finance work queues, invoices, journal, payments, refunds, report exports and configuration, Inventory-owned tax rates, ODS 07.1 issue/correction/XRechnung interop | Ledger, settlement and tax semantics, issued and posted records, numbers, archival, PDF and XRechnung |
| 07.ERP.G | End-to-end and multi-module acceptance, compatibility and handoff | No change to release or activation approvals |

Commerce and Connect are ODS 07.8. Marketing, SEO, social, ads, support, unrelated communication, generic workflow engine/design work, WMS/Desktop and full Packtisch migration remain separate. Verify embedded Commerce/support/task/calendar evidence panels, project Home, Work and other consumers when an ERP change touches a shared component. Production schema, policies, provider integrations, pricing/booking rules and reporting definitions are outside this work package. Record domain defects with owning source, reproduction evidence and consequence. Bring a correction into the migration only when it is necessary to restore an existing contract and carries the required review.

## Target architecture and reuse

Screen ownership and data flow follow the current Orbit module contracts. `components/ui` owns interaction primitives. `platform/ui` owns reusable workspace layout. Modules keep data fetching, query identity, draft, permissions, writes and domain actions. Studio chooses presentation through its existing registries, released revisions and resolver. See the [design system catalog](../DESIGN_SYSTEM.md#canonical-primitives-and-patterns), [module catalog](../architecture/MODULE_CATALOG.md), [optional Purchasing ADR](../adr/0031-optional-purchasing.md) and [warehouse execution boundary](../adr/0032-warehouse-execution-boundary.md).

| Need | Reuse from | Extend only when verified |
| --- | --- | --- |
| Header, primary and secondary actions, feedback | `platform/ui/collection.tsx` `PageHead`, `platform/ui/layout-patterns.tsx` `Toolbar`, `components/ui` Button/IconButton, Badge/Status, Alert/Loading/Empty/ErrorState | Move hand-built toolbar, status and action rows to shared variants. Keep action grouping, meaningful disabled explanations and protected controls. |
| Filters, search and tables | `ConfigurableTable` in `platform/ui/record-workspace.tsx`, table runtime and filters in `platform/studio`, module table adapters | Use approved role, sort, filter, pagination, pinning and preference contracts. Keep valid native tables for specialized print, form and embedded views. Add a reusable toolbar slot only where existing composition fails in multiple hosts. |
| Quick Edit and complete records | `MasterDetailWorkspace`, `RecordWorkspace`, `RecordTabs`, `ResizableRecordPane`, `record-transition.tsx`, Inventory and Sales mounted workspaces | Preserve the split geometry, one domain draft, localized section links and scoped record navigation. Add shared focus restoration or empty panel behavior only if reproduced in more than one caller. |
| Date, amount, quantity, picker and address controls | `components/ui/date-field.tsx`, shared Field/Input/Select and `platform/ui/money.ts` plus owning Sales and Purchasing selectors | Keep ISO date submits, currency/minor-unit precision, numeric steps, unit codes, allowed source rows and address/document snapshots. Share interaction or display when contracts match. |
| Dialog, form and option sets | Shared Modal, Sheet, FormActions and existing native semantics | Move repeated label, hint, validation and action markup into canonical primitives. Preserve escape behavior, pinned actions, accessible danger confirmation and retry semantics. |
| Documents and positions | ODS 07.1 Sales offer/order/delivery/invoice reference, existing module evidence links and document previews | Reuse the header, list, status, action and totals presentation where Purchasing or Finance share the same need. Their draft lines, receipts, allocator, issue/correction and export contracts stay in their owners. |
| ERP dashboards and charts | `packages/studio/src/dashboard.ts`, `platform/dashboard/runtime.tsx`, widget registrations, `DashboardSurface`, `WidgetBoundary` and `WidgetResource` | Reuse config, scope-sensitive data loading, native fallback and meaningful metric labels. Keep Finance print layout separately from dashboard or widget layout. |
| Navigation and settings | ERP routes and target authority, settings-center frames and media/container roles from generated ODS tokens | Review surviving local/global styles at owned selectors. Extend an existing semantic token or component only for a demonstrated shared need. Retain allowed dynamic pane and column geometry. |

Use the Arctic Blue / Liquid Glass tokens and existing compact ERP density. Use the context rail immediately after global navigation, then page header, toolbar and table. Where the workflow already supports it, place the height-adjustable tabbed Quick Edit below the list. At phone widths use the existing labeled context/section chooser, stack the list and details or open the focused record flow. Keep primary actions visible and readable when labels wrap. Stay within native business workspaces where a specialized form, stock transaction, dashboard or report has a better existing layout.

Opening a full record moves focus to its identity. Return restores selection by stable ID, category or saved view, visible columns, pinned order, filters, sort, page, scroll and meaningful focus where the member still has access. On removal or permission loss, announce the new state and focus a relevant fallback. Keep a coherent in-memory draft across quick/full and section changes, show explicit save, preserve untouched fields and keep input on stale or failed saves. Apply server-side sorting and predicates before pagination when the route has that contract. Keep protected validation, authorization and side effects in the owning command. Adopt existing native fallback when mandatory input is absent from a custom layout.

### Studio compatibility

| Surface family | Registered presentation at baseline | Required compatibility evidence |
| --- | --- | --- |
| Inventory core and warehouse | `inventory.article.general`, `.detail`, `.quick`, `.list`, `.stock` and warehouse/location table references | Existing publications and scoped column/pane preferences round trip. Warehouse editors, inventory booking, quantity/trace fields and risk controls stay accessible through the native path. |
| Partner, Customer and Supplier | CRM partner table, legacy quick and `crm.partner.quick-edit`, details and contact editor. Sales customer and Purchasing supplier have independent list/quick/detail registries and flags. | Native and published identity layouts show the same allowed data, version and protected contact/address/source operations. Smoke conditional Commerce history with the entitlement present and absent. Preserve layout IDs and the local carry-over contract. |
| Purchase orders and prices | Native Order ConfigurableTable and native aggregate purchase price table. Supplier source, price and stock embeds have their existing registrations. | Existing native preferences, column order, search/filter, row identity and protected receipts remain usable. Continue using the supplier Studio registrations. New eligibility, if a verified gap requires an adapter, starts with existing IDs and catalogue rules. |
| ERP dashboards | `orbit.home`, `erp.overview`, `erp.inventory`, `erp.purchasing`, `erp.logistics`, `finance.overview`, existing widgets and ERP favorites | Check runtime on, native fallback and unavailable Studio-only subdashboard when off, Designer licensed/unlicensed, publish, previous revision, restore, personal widget ordering and role/organization/project identity. |
| Logistics and returns | Dispatch and returns list/quick/full registries, registered shipping tables and profile editor. Native shipment workflows, simulator and print actions. | Preserve flag separation, protected placement, custom tariff profile revisions, and active order/return selection. Verify absent Designer and cross-module denial independently. |
| Finance and Sales issuance | Finance home/dashboard registration and native Finance lists/forms. Sales-studio invoice and document presentation retains registered fields and native output controls. | Finance native review/settlement is readable under Studio on and off. Sales custom invoice view keeps issue/correction/print paths, existing XRechnung fields and original stored document links. |

For every applicable catalog family test runtime off and on, Designer grant absent and present, delivered standard, a published pre-migration revision and allowed personal adjustments. Test user assignment, role/project/organization fallback, locked personal preferences, publication, restoration and an incompatible or unauthorized field/column rule. Cover changes to selection, draft, logged-in project and active access. A Designer grant controls editor access. It does not replace existing runtime permissions for released layouts. Preserve released JSON and view/field/component/column/filter/widget identifiers. Record any new optional eligible coverage in the existing registry and baseline coverage matrix. Keep native protected actions reachable through mandatory chrome or the supported correction path.

## Work packages and implementation order

Begin with **07.ERP.00 → 07.ERP.01 → 07.2**. Then run a Purchasing draft-to-receipt vertical slice in **07.4** with the corresponding **07.5** stock verification. Complete the remaining 07.5 gaps and run **07.6** and **07.7** in dependency order for returns/refund handoff. **07.3** can run after .01 while 07.2–07.7 proceed, with the combined dashboard links and release evidence closed in **07.ERP.G**. Keep changes to any shared file with one slice owner at a time. Batch independent changes where they have disjoint files and leave blocked domain work with evidence while independent slices progress.

```mermaid
flowchart LR
  Audit["07.ERP.00 Audit"] --> Shared["07.ERP.01 Shared ERP components"]
  Shared --> CRM["07.2 CRM and partners"]
  Shared --> Reports["07.3 Dashboards and reports"]
  CRM --> Purchasing["07.4 Purchasing"]
  Purchasing --> Warehouse["07.5 Items and warehouse"]
  Warehouse --> Shipping["07.6 Shipping and returns"]
  Shared --> Finance["07.7 Finance presentation"]
  Shipping --> Handoff["Returns and refund integration"]
  Finance --> Handoff
  Handoff --> Acceptance["07.ERP.G Overall acceptance"]
  Reports --> Acceptance
```

### 07.ERP.00 · Audit and baseline

1. Confirm upstream again and integrate it into the authorized local implementation branch before code edits. Preserve concurrent worktrees. Re-check the catalog against the candidate by route key and file. Record any changed, removed, gated or newly shipped surface and the owning requirement.
2. Run the active checker from a clean exact revision with JSON output. Group exact keys by module, rule, source path and owner. Capture representative Main scenes from isolated synthetic data using the visual matrix. Verify actual gaps, duplicates, inaccessible states and any already-correct case before creating tasks.
3. Build the fixture ledger with required flags, licenses, test scenarios and historic layout revisions. Tie each changed or accepted reference to a baseline ID, starting occurrences, candidate expectation, browser state and protected behavior. Preserve this plan's measurement as the audit origin if Main advances.
4. Close with a verified reconciliation of the navigation targets, surface attachment to work packages, current checker state, known Studio validation defect and test evidence or explicit fixture gap. Reconcile whether any upstream change supersedes the local CRM commits before applying them.

### 07.ERP.01 · Shared ERP components

Prioritize proven reuse in partner and purchasing forms and return/Finance controls. Implement a vertical list/Quick/full slice with the existing `platform/ui` workspaces and `components/ui` controls. Check the same pressing issue in two independent owners before centralizing an interaction. Verify an inventory reference, CRM reference and an unaffected consumer for every shared component change.

Own ERP navigation and favorites CSS, generic workspace layout and AP05 import/export presentation review. Keep App/Studio and global styles outside this slice except exact shared selectors whose consumers were verified. Compare the repeated partner field markup, purchase filters/inspector, Finance `finance-filters`/`finance-table`/action rows and return editor steps in the catalog before extracting any additional pattern. Accept with stable routes, loading/error/empty states, no style rule regressions, keyboard controls and both desktop/mobile shell modes.

### 07.2 · CRM, Customers and Suppliers

**Agreed carry-over.** Review and reuse the validated local changes from `codex/ods-07-2-crm`. Reapply the relevant integration of `ba26375a` (shared partner controls and tests) and `03821aac` (Studio Commerce panel catalog coverage) separately on the current Main base. The local branch was three commits ahead and one behind. The Main-only commit changes the prebuilt image pin and has no path overlap. Leave the old prune commit `368aaab1` as evidence. Its CRM baseline moves from 209 to 193 occurrences in that branch. Regenerate eligible removals from the integrated candidate after the active gate and focused regressions pass.

- Finish `apps/web/src/modules/crm/partner-workspace.tsx`, `partner-editor.tsx`, record notes, contacts/addresses, access/status and history sections with the canonical field/form/record roles. Check native contact/document routes and AP05 imports for obvious copy/layout gaps. Keep Finance, Sales, Purchasing, Logistics and other history actions owned by those sources.
- Recheck `sales/customer-workspace.tsx`, profile/create dialog, groups and conditions as ODS 07.1 reference. Work the supplier directory, group controls and complete/native/Studio forms in `purchasing/supplier-workspace.tsx`, `supplier-dialogs.tsx` and its condition/document panels. Leave Purchasing prices and source transactions to 07.4. Reuse shared partner identity and local address/contacts validation.
- Accept from separate Customer and Supplier entry points using one dual-profile synthetic record. Test existing address/contact and communication tabs, restricted financial or source history, validation/retry, draft discard/recover, list focus, legacy deep links and out-of-scope embedded history compatibility. Pass the AP07 coverage check on integrated code.

### 07.3 · ERP dashboards and reporting

- Review `platform/erp/workspace.tsx`, `platform/dashboard/runtime.tsx`, app-specific widget registration and `packages/studio/src/dashboard.ts`. Reuse existing favorites, purchasing open orders, Inventory stock access/operations, Logistics shipments and Finance overview definitions. Check widget failure isolation, filters conveyed by drill-down and existing dashboards at native fallback or feature-off.
- Keep ERP-related Finance dashboard/read reports and year/export layout in the Finance mount. Own any shared visual changes to `finance/reports.tsx` here in coordination with 07.7. Keep existing GL/report date ranges, currencies, filenames and print output. Compare the ODS 07.1 Sales cockpit and customer metrics, including restricted or unavailable turnover and drill-down. Review supplier metrics only where a current supplier history, dashboard widget or KPI is mounted.
- Accept published current and prior profile, personal ordering, valid scope and cross-project denial, empty and failed widget, long localized KPIs, keyboard order, 12/6/1 grid and correct drill-down. Check the native shipping cost dashboard separately from the Studio Logistics dashboard. Shared marketing and SEO consumers receive focused smoke tests only if a shared component changed.

### 07.4 · Purchasing and procurement

- Follow `purchasing/purchase-order-workspace.tsx`, `purchase-order-draft.tsx`, `purchase-order-record.tsx` and operations. Compose search, filters, table and record action bar with existing patterns. Reuse approved Sales document presentation and safe field components for head, lines, conditions and totals. Keep supplier-specific costs, sparse draft, authorized article/source selection, order status and partial receipts.
- Align supplier source panels, `purchasing-price-workspace.tsx`, price list inspector, validity bands, stock feeds and price import/export. Keep list semantics, active row, scope, bulk selection and preview/confirm. Keep native orders and the current registered supplier price/stock/source embeds. Review new Studio eligibility only when a verified gap requires it.
- Review actual replenishment handoff from Inventory, direct fulfillment, supplier confirmation and delivery dates, open and partial orders, receipts and supplier returns. The existing supported flow starts from Inventory need or a supplier/source context and ends in a Purchasing draft. It works with authorized test data independently of Commerce and future RFQ.
- Accept one source-to-order-to-partial-receipt path, remaining receipt, correction, stable list selection, a direct fulfillment path, a denied price user and a replay case. Verify stock ledger and snapshot effects through the existing Inventory and Purchasing contracts.

### 07.5 · Items, warehouse and stock

- Use `inventory.tsx`, `article-view.tsx`, `article-details.tsx` and the ODS 06 article workspace as the baseline. Limit the reference to verified omissions. Prioritize observed drift in variants, makers/classification, media/safety and warehouse/stock files, plus residual noncanonical pricing controls. Treat the Article Sales-channel tab as a compatibility check.
- Review warehouse/location overview, hierarchy, edits and stock filters in `warehouse-workspace.tsx` and `warehouse-editor.tsx`. Align existing stock operations, counts, transfers, planning, tracking, traceability, lot/serial/best-before, reserved/blocked/available quantities and packaging metadata forms. Check article link context and booking's native protected state. 07.7 owns presentation changes in the Inventory tax-rate view.
- Accept the Inventory reference in native and Studio modes, warehouse selection and location independence, movement, count, transfer, lot/serial chain, positive/blocked availability and exact reservation behavior. Compare existing Sales pick list and Purchasing receipts with the same seeded stock. Review AP04 schema fixtures and AP PACK/AP06 interop only through their merged contracts.

### 07.6 · Shipping, Logistics and returns

- Start with AP04-UX on Main. Gap-review existing shipping methods, profiles, tariffs, rules/zones, simulator, classes, carriers/accounts, senders and packaging. Reuse the registered shipping settings/price profile adapters. Seed one actionable priced tariff, a no-result configuration and an unauthorized case. The prior AP04-UX pilot did not prove a positive priced result because the price profile was missing.
- Verify Sales dispatch Quick/full and delivery notes from ODS 07.1. In native Logistics, align shipment preparation, tracking and cost evidence, single/multi-parcel state, labels, manual handover and error recovery. Recheck workflow flag combinations, packing evidence, authorized status and lost-response settlement using existing fixtures and simulated adapters.
- Prioritize local raw controls and static spacing in `return-request.tsx`, `return-record.tsx`, `return-inspection.tsx`, `return-replacement.tsx` and `returns-workspace.tsx`. Preserve linked original shipment lines, refund eligibility and allowed state transitions. Adopt existing protected receipt/inspection/replacement controls. Verify Finance handoff without initiating an automatic refund.
- Align presentation of the existing output queue in `sales/erp-workflows/output.tsx` where a verified gap exists. Keep job and physical-execution boundaries, routing, exact document/label identity, queue retry/reconcile and external printer policy. The owner Packtisch settings and desktop station have compatibility coverage only.
- Accept native and enabled dispatch workflows, a synthetic shipping setup/settings path and return, refund and output handoffs. Cover browser virtual PDF output, no provider sends, denied/read-only roles, single/multi-parcel gates and capture records.

### 07.7 · Finance and payments

- Inventory and align `finance/review.tsx`, receipt/document detail, `entries.tsx` and journal detail, `invoices.tsx`, recurring items, payment, refund and allocation controls. Move eligible `finance-*` selector usages to ODS roles after confirming ownership with 07.3. Keep dense authorized views and existing report print CSS where useful. Preserve Finance direction/status filters, source links from Sales and Purchasing and the separate ownership of write actions.
- Review payment methods/terms, book accounts, cost centers, currencies, effective-date rates and tax class/workspace administration. Reuse date/number/field roles without changing exact currency, terms snapshot, typed number or version semantics. Receipt mailbox/extraction settings use safe local fake data and no provider calls.
- Use accepted Sales invoice list/full/draft/issue, change/correction, partial/advance/final/consolidated/milestone and document output as reference. Keep original PDF and XRechnung references intact. Re-run existing PDF and XML contract checks on equivalent pre- and post-migration fixture state. Compare existing stored artifacts by identity and bytes, and generated ones through the existing pinned validation and normalized contract assertions where generated metadata varies.
- Accept protected posted records, income and payable cases, payment/correction/reversal/refund as distinct operations, one export and download per action, denied authorization, immutability and unchanged amount/link results. Free-standing payments or new accounting behavior follow the owning Finance roadmap.

### 07.ERP.G · Integration and handoff

Integrate the latest Main again, resolve ownership-based conflicts, run all exact-candidate checks, reconcile the per-slice occurrence and screenshot ledger, validate native/Studio fixtures with both browsers, and complete one full cross-module dry run. Verify no unreviewed route/registry/preference changes, no expanded checker policy or baseline, no new migration or provider coupling, no unauthorized external operation and no leftover local test resources. Provide the integrated presentation changes, evidence and rollback record for review before any Main action.

## Design inventory targets

Reproduce the starting report with:

```sh
pnpm design:check --format json --output .runtime/ods07-erp/main.json
```

The scanner compares to integrated `refs/remotes/origin/main` locally. CI uses the PR base SHA or the previous Main push SHA. Scheduled/manual inventory is diagnostic. Run the active checker directly. `--preview-block` applies to the earlier report phase and the active checker rejects it. For review snapshots use `pnpm design:calibrate`. For delivery use `pnpm design:delivery` on a clean committed candidate with live remote Main integrated. Group exact `key` arrays and occurrence counts on both revisions.

| Scanner group | Known | Group treatment |
| --- | ---: | --- |
| CRM | 209 | 07.2 |
| Purchasing | 54 | 19 in supplier forms/controls in 07.2, 35 in 07.4 |
| Inventory | 254 | 244 in 07.5, 4 source/comparison occurrences in 07.4 and 6 tax-rate styles in 07.7 |
| Logistics | 108 | 07.6 module-level budget. The main reporting files use the existing dashboard runtime. |
| Finance | 15 | 07.7 module sources and additional named global selectors |
| Sales | 260 | Reference safety coverage and any proven cross-host gap. No blanket reduction target. |
| ERP platform / UI / Dashboard | 38 / 52 / 9 | ERP styles, 22 record/pane occurrences and 9 dashboard runtime occurrences are assigned. Other shared UI requires an impact check. |
| Studio platform | 199 | Preserve integrations. Adjacent style backlog requires evidence of an ERP blocker. |
| App/global | 2,638 | Candidate pools include 19 Finance dashboard/report and 58 Finance workspaces selector occurrences. Generic and unproven consumers stay outside the reduction budget. |

The full module-by-rule matrix is in the JSON catalog. The global distribution is 1,966 spacing, 781 size, 776 typography, 320 color, 190 radius, 179 responsive breakpoint, 27 component copies, 19 theme fallbacks and 5 deprecated tokens. Source attribution covers 786 distinct measured occurrences. 3,477 other occurrences remain unallocated at planning.

| Slice | Starting pool | Estimated reductions | Estimated remaining pool | Primary reduction cases |
| --- | ---: | ---: | ---: | --- |
| 07.ERP.00 | 0 | 0 | 0 | Measurement and evidence only. |
| 07.ERP.01 | 60 | 8–24 | 36–52 | Semantic spacings in ERP navigation/favorites and shared pane chrome. Retain controlled geometry and withhold shared CSS changes until verified. |
| 07.2 | 228 | 35–95 | 133–193 | The checkpoint suggests 16 initially removable CRM occurrences. Remaining opportunity is the partner workspace/history and supplier forms. |
| 07.3 | 28 | 4–14 | 14–24 | Dashboard runtime and selected chart/report selectors. Keep print and dense labels where they serve the current report. |
| 07.4 | 39 | 12–31 | 8–27 | Purchase price worklist CSS, order toolbar, source and direct fulfillment controls. |
| 07.5 | 244 | 35–95 | 149–209 | Target warehouse/stock and frequently used item subpanels first. Apply ODS roles after the gap check, including the deprecated localized-content token. |
| 07.6 | 108 | 45–80 | 28–63 | The four return editor/worklist clusters and safe package/settings controls contain most measured opportunities. Reuse accepted fulfillment views. |
| 07.7 | 79 | 18–45 | 34–61 | Finance refund/terms, tax configuration and selected Finance globals. Keep documented report/print and accounting-specific layouts. |
| 07.ERP.G | 0 | 0 planned | 0 allocated | Verify the integrated baseline and review the evidence for every remaining owned key. |

The planning estimate is **157–384 fewer occurrences**, a repository total of **3,879–4,106** on the same baseline. The ranges use the measured candidate pools and prioritize high-use controls. They may change after the visual check establishes which declarations can safely use shared roles. They do not authorize any remaining violation or an exception. Accept against the current trusted baseline and the reviewed UI behavior, with zero new or increased exact keys. Record intended removals, qualified existing exceptions and the exact reason for every retained in-scope finding. Keep typed Studio geometry and required native controls as documented contract cases. Use `pnpm design:check --prune` only from an integrated blocking comparison, record the removed keys and counts, and rerun the gate. There is no baseline enlargement or self-approved exception path in this plan.

## Parallel work, integration risks and prerequisites

| Upstream package | What Main supplies | Overlap, dependency and resolution |
| --- | --- | --- |
| AP01 · Articles | Inventory article master reference and independent manufacturer, classification, attributes/variants, media and safety workspaces | Shared `inventory/article-details.tsx` and table references. Preserve AP01 eligibility and mounting. Inventory owns native article data and the 07.5 change. |
| AP02 · Partners | CRM, Sales customer, Purchasing supplier and optional source histories | CRM checkpoint files and partner coverage JSON have high overlap. Integrate the approved compatible pieces first. Exact source data, versions and separate navigation remain authoritative. AP02 owners review protected actions through their existing checks. |
| AP03 · Pricing/tax | Sales price lists, article pricing sections, Finance currencies and Inventory tax-rate admin | Coordinate pricing controls and currency fields with 07.4 and 07.7. Preserve prices, drafts, published conditions, precision, tax dates and existing calculated values. |
| AP04 / AP04-UX · Warehouse and freight | Warehouse lifecycle, trace and stock operations, plus AP04-UX merge `1f4eaf9d` and release record `64006d8c` available in Main history | Inventory, Logistics shipping settings and Sales freight views share tables and effective rates. Rebase before touching them, verify tariff fixture and leave production freight editing and multi-parcel settings to their separate approvals. |
| AP05 · Import/export | ERP CSV transfer, Purchasing price import and Finance reports/exports | Reuse the current dataset contract and fixture. Confirm authorization, format and preview/confirm. Owner panels retain their own import processes. |
| AP06 · Commerce and Connect | AP06.09 workspace and AP06.10 contract work, plus merged compatibility panels and ERP handoff | Commerce is an optional dependency at shared article, partner, dashboard and shipment hosts. Include feature-off and authorized synthetic on scenarios. AP08-WF.09.2 and external provider acceptance are separate. Recheck open or stale branch overlap before integrating shared Studio files. |
| AP08 · Sales and workflows | ODS 07.1 reference, dispatch and shipment workflows, review, outputs and WF.09.1 source integration `f8d252eb` | `sales/dispatch-workspace.tsx`, delivery/invoice documents, `erp-workflows`, ERP target contracts and printer queue share paths. 07.6 owns any dispatch/output presentation patch. 07.7 owns Finance, with Sales issuance only changed for a verified gap. |
| AP PACK / AP DESKTOP | Pack handoff and web owner setting. Main contains AP PACK 04 checkpoint `c78969b4`. | Recheck connected station PR and local Packtisch/Desktop work before any main integration. Native desktop acceptance is a separate gate. Verify compatible pack attestation and parcel evidence using the merged native API. The merged Web and API contracts provide the required local fixture path for this ERP web migration. |
| AP Studio | Layout/table/quick/profile/dashboard registries and released compatibility contracts | Shared `packages/studio/src/table-references.ts`, `dashboard.ts`, domain registries and `platform/studio`. Commit registration and its consumer together. Replace stale observations about widget or panel coverage with current verification. |

Check concurrent branches and open PRs at the start and before delivery. At planning the [connected-station PR](https://github.com/eds-labs/eds-orbit/pull/244) is open. Verify containment and actual overlap by Git ancestry and changed paths before assigning work to any open PR. For owned cross-package files record one primary editor and one consuming verifier. Package boundaries that can run independently are dashboard/widget work, Purchasing and Inventory views with separated adapters, and Finance native views before their final returns contract check. Defer any task requiring an unmerged domain feature, new provider or license decision. Use the existing native path and continue independent approved work.

### Prerequisites to confirm in the audit

- Use an earlier synthetic CRM/Customer/Supplier release and personal profile with known IDs. Confirm the local coverage fix on the integrated branch and capture why any current contract test remains skipped.
- Provide permission-separated fixtures for one active tariff profile, one Finance ledger and at least one posted and one correctable Sales invoice. Confirm the target database supports the current merged AP04/AP08 and AP PACK seed paths.
- Verify that Purchasing receipts, Logistics returns and Finance settlement are enabled in the synthetic project. An absent future RFQ, external connector, WMS or Desktop pilot follows its owning roadmap. Local Web acceptance uses the merged native cases.
- Complete the host capacity check before the first browser stack. Any fixture defect that prevents acceptance must have an owner and a reproducible blocker. It does not delay a slice that can be verified independently.

### Risk controls and rollback

Planning and its static checks are low risk. The proposed local changes span several UI owners and use review and regression checks for medium-risk presentation work. Any change to a protected write, billing, production, schema, authorization, tenant scope or provider contract requires reassessment and the applicable approval in the [risk classification](../../.agentic/routing/risk-classification.md).

| Risk | Control and recovery evidence |
| --- | --- |
| Permissions, optional modules and finance/stock side effects | Tenant/module/role and source gates stay in the owning route or API. Test non-member, no license, viewer/editor/owner and cross-project denial, including hidden fields and disabled actions. Escalate an observed need to change auth, data, payment, stock or external execution under repository approval rules. |
| Studio and personal preference drift | Test an old released revision, profile and personal preference before with the existing IDs and after with the candidate. Keep a native correction path for required fields. Cells, CSS lengths and stored scopes stay in their existing typed representations. Verify earlier Web against representative personal settings saved by the candidate during rollback rehearsal. |
| Cross-module shared CSS or control regression | Review exact selectors and affected consumers, including non-ERP uses. Keep module/host scoped styles until a shared role meets real needs. Check affected layout screens with actual project data fixtures and use reversible commits for primitives and their dependent consumers. |
| Posted invoice, settlement, stock or document regressions | Same-fixture state diff compares exact linked IDs/quantities/amounts, reversible actions, stored document artifacts and authorized output. Validate existing provider stubs, browser PDF and XRechnung evidence without contacting external systems. Hold the slice if baseline parity fails. |
| Missing browser proof and fixture drift | Explicitly count executed and skipped cases. A skipped case for a required role, feature or browser is incomplete evidence. Add a targeted synthetic fixture or test for a specific uncovered change, keeping existing fixtures and specialist runners. |
| Host contention and low disk | Planning host observation was about 11 GiB free. Check both host and Docker VM disk headroom against the measured clean build, seeded DB, pinned browser image and screenshot/log peaks before booking a local run. Run slices serially and reuse the supported build output within the isolated run. If capacity still fails, move the whole affected job to the existing isolated CI environment when authorized. Preserve unrelated worktrees, images, Paperless and volumes. |

For local rollback, revert the isolated package and any dependent presentation commit in reverse dependency order. Keep the approved baseline associated with the reverted source and rerun the blocking gate. The package plan does not require schema or data changes. Test the previous build with the same disposable database and representative published/personal layouts, including changes saved through the candidate. Confirm one native and one Studio record view, the relevant business read/write contract, and original document access.

Before any separately authorized release, record current deployment revision, digests and recovery evidence. Review the [Coolify runbook](../deployment/COOLIFY.md) and rehearse using the prior compatible immutable application images or approved revert, keeping the live data and unrelated flags intact. Rollback triggers include broken permissions, inaccessible records or mandatory actions, layout incompatibility, altered document output and failed public or authenticated smoke. Restore the approved revision through the release process, verify service health, Web/API access and representative ERP/Studio flows, then document impact and remaining follow-up. Database restore is a separate recovery decision when evidence calls for it.

## Test and acceptance plan

### Fixtures, platform and resource lifecycle

Use Node and pnpm from the target commit, a frozen dependency install, a production Web build and synthetic records. Follow the [local worktree setup](../../README.md#parallel-worktrees), [Studio AP07 fixture](ORBIT_STUDIO_07.md#catalogs-and-local-acceptance), [AP02 fixture](../erp/requirements/ap02-browser-fixture.md) and [ODS release runner](../DESIGN_SYSTEM.md#visual-and-accessibility-verification). Use `scripts/test-db-for-worktree.ts` with the authorized local configuration to create the worktree-specific database and Redis queue namespace. Keep the PostgreSQL app/auth roles separated. Use matching fixture project and browser credentials. Use only disposable attachments, captured test mail, simulated carriers and the pinned Linux/amd64 Playwright image for canonical screenshots and ODS/WebKit checks.

Before creating any Docker resources, obtain the single host-wide Orbit lock shared across worktrees and inspect the Docker daemon for running Orbit services. Hold the lock through teardown. Wait for another owner's stack unless they approve reuse and it provides the required isolation. Give the run a dedicated Compose project/label and register cleanup before starting services. Record the created containers, test-only images and named or anonymous volumes. Run one stack and avoid parallel services duplicating persistent state. Export safe traces, reports and screenshots before cleanup. On every exit, stop fixture processes, remove the scoped disposable stack using `docker compose down --volumes --remove-orphans` with the dedicated project and exact Compose files, drop only the run's disposable database when applicable, remove only newly created test images that no other container needs, and verify teardown before releasing the lock. Preserve pre-existing shared resources and document anything retained.

### Scenario matrix

Stage checks use the tests linked per surface in the catalog. For tests with opt-in environment variables, activation/skip and the expected count come from the selected runner at the current revision. Use the named fixture variants to verify both enforced and intentionally absent access. Test every changed screen through normal route entry and the relevant saved/dirty/readonly/error states.

| Slice | Browser scenario and corresponding functional coverage | Pass evidence |
| --- | --- | --- |
| .00 and .01 | `business-sidebar.spec.ts`, `pr07-6-erp-navigation.spec.ts`, `erp-data-transfer.spec.ts`, record/table tests, ODS quick and Studio matrix | Original routes, aliases, ERP targets, favorites, expanding context rail, open and return, persisted selection and AP05 preview/download behavior. Canonical controls stay reachable at narrow and short layouts. |
| 07.2 | AP02 partner, customer, supplier, document addresses and history specs, `orbit-studio-crm.spec.ts`, `orbit-studio-partner-masters.spec.ts`, profile/quick transitions, AP07 access integrations | Create/update synthetic customer and supplier independently. Compare identity, linked histories, records, focus, sparse draft, equal allowed writes in native and Studio, and permission loss with no cross-project disclosure. |
| 07.3 | `studio-dashboards.spec.ts`, `erp-favorites.spec.ts`, `finance.spec.ts`, Sales cockpit/pricing and owner read tests | Current metrics and period values match. Authorized links resolve to original filters. Dashboard focused/error/empty states, default/old/restore/custom layout and native off behave as defined. |
| 07.4 | AP02 order overview/draft/receipt, supplier price list and direct-fulfillment, PR02/PR05, related Purchasing API and Inventory receipt tests | Draft with real source/conditions, line validation, partial and remaining receipts, retry with one booking, history and authorized price visibility. Purchaser without stock authority cannot book receipt. |
| 07.5 | AP04 Studio warehouse runner, Inventory article/warehouse/stock, transfers/counts/tracking/planning, PR07.8 and Warehouse lifecycle plus hold approval | Articles can be edited, stock actions keep exact quantities/authority and return selection survives. Verify movements, location hierarchy, trace ledger, hold and blocked count against the same source scope. |
| 07.6 | `ap08-dispatch-workspace.spec.ts`, shipment workflow, partial returns, replacements, Logistics shipping master/tariffs/packaging, document output and [WF.10 runner](../../scripts/check-ap08-wf10-browser.sh) | Ready order to delivery and native shipment/label. Manual and managed paths have correct permission/status/error/focus. Return permitted quantities with expected receipt and disposition. Existing output queue keeps exact document and protected actions. No real label booking or physical print. |
| 07.7 | `finance.spec.ts`, AP08 settlement/correction/refunds/XRechnung/PDF, tax settings and Finance integration tests (document flow, booking, ledger, integrity, payment terms and exports) | Payment, open amount, detail, record/void and correction outcomes match. Posted/issued original remains protected. Sales issue, partial invoice and archived exports/PDF/XML preserve the same authorized identities, original bytes and output contract. |
| .G | `ap08-acceptance-chain.spec.ts`, `ap08-core-acceptance.spec.ts`, RLS/access matrix, affected API tests, exact clean build and full ODS release | One synthetic partner and article through Purchasing order, receipt, authorized stock, Sales order and release, reservation, dispatch, delivery, invoice and payment, plus applicable returns/correction. Exercise independent Warehouse, Logistics and Finance roles. Check no partial or duplicate writes on retry, no record leakage, no unexpected upload/send, and no loss of issued links. |

For the Studio partner suites use `E2E_STUDIO=partners E2E_STUDIO_PRODUCTION=1 pnpm test:e2e:sidebar`, the individual `E2E_STUDIO_PARTNER_REFERENCES`, documented native and profile matrix variants, and `PLAYWRIGHT_BROWSER=webkit`. For the warehouse and pricing suites use `E2E_AP04_STUDIO=1` or `E2E_PR07_8=1` with `E2E_STUDIO_PRODUCTION=1` and the same sidebar runner. Follow the Sales/dispatch runner's seeded role and feature modes. Use `apps/web/tests` with `pnpm test:e2e` and its configured Playwright project plus the correct fixture selector. Confirm Chromium and WebKit have both executed the required business/UI cases. Cover any meaningful API status/payload contract with the existing scoped integrations.

### Responsive, accessibility and visual matrix

Use at least 320 and 390 CSS px phone widths, the shell boundary at 760/761 px, one real tablet and typical desktop, a short desktop viewport and 2560 px wide. Exercise actual ERP breakpoints around 900/901 px drawer, 1020/1021 px inline filters, and affected roles such as the 40rem shipment parcel layout, 1180 px Studio tables or the Studio container width thresholds. For each changed role measure its own container/viewport and test both sides. Cover Light, Dark and System, DE and EN with long labels and realistic formatted data, keyboard-only operation and reduced motion. Verify 44 px common mobile targets, focus and status/contrast, labeled scroll and controls, form errors, screen-reader names, menu/dialog escape and focus restore. Check no page overflow and no covered/hidden last action. Use the actual shell and an open Assistant or detail overlay where those surfaces overlap. Run scoped automated accessibility checks with keyboard verification and visual review.

| Package | Matched before/after scenes |
| --- | --- |
| .01 | ERP nav tree and mobile chooser, article list with a resizable Quick pane, filter menus, error/empty feedback, destructive confirmation and disabled primary controls. |
| 07.2 | Partner list and search, separate customers/suppliers, create dialog, contact/address edit, selected Quick/full, protected and published partner layouts. |
| 07.3 | ERP default and customized dashboard, inventory/purchasing/shipping drill links, failed or empty widget, Finance report and narrow charts with the native variant. |
| 07.4 | Orders list/filters, purchase draft with positions and conditions, price list inspector, receipt status and confirmation, narrow editing and version-conflict feedback. |
| 07.5 | Existing article list/native and Studio references, stock list, warehouse/Bin editor, counts/transfers/tracking, error/blocked reason, dense desktop and mobile layouts. |
| 07.6 | Dispatch list and Quick, label/parcel modal, shipping settings and positive/empty tariff simulator, return inspection/replacement, output queue and denied/error states. |
| 07.7 | Invoice filters and open item, receipt preview, journal entry and payment/refund dialog, overdue read-only case, correction/PDF, year/export report and DE dark. |

Match revision-paired operator state, record, fixture, viewport, density, font, theme and locale. Keep expected/actual/diff artifacts and reason per checkpoint. Use `pnpm test:design:review <checkpoint>` with `--studio-off` when appropriate, review candidate and diff before updating any reference, and rerun the canonical comparison. Record any reference change and its justification in the acceptance evidence. Prefer current ODS named scenes when they already cover the change. Add a focal scene only where existing evidence misses a changed behavior.

### Technical gate

| When | Verified command or check |
| --- | --- |
| Every slice | `pnpm design:tokens:check`, `pnpm design:check --format json --output .runtime/ods07-erp/<slice>.json`, targeted Vitest tests and relevant Chromium/WebKit. Use `pnpm test:design:quick` for affected UI. Record touched references, changed exact keys, and localized/responsive states. |
| ERP and Studio coverage | `python3 scripts/erp-requirements/cli.py validate` with the repository's pinned validation dependencies. `node --import tsx scripts/studio-partner-coverage.ts --check` for partner registry compatibility. Run the existing owner API integration suites, Studio profiles/quick/table/dashboard cases, AP04 warehouse, AP02 partner and AP08 outputs for affected contracts. |
| Integrated candidate | `pnpm lint`, `pnpm typecheck`, `pnpm framework:check`, `pnpm build`, full `pnpm test` with current isolated CI shards or equivalent local shards, relevant migration-profile and access integrations where existing acceptance uses them, sidebar and AP04/AP08 paths, and seeded `pnpm test:e2e`. Check [Orbit acceptance workflow](../../.github/workflows/orbit-ci.yml) and [Framework Check](../../.github/workflows/framework-check.yml) for exact dependency, fixture, active trigger and browser setup. PR jobs do not exercise all scheduled/manual browser steps. Use independently verified exact-candidate browser runs for omitted gates. |
| Visual and release | `pnpm test:design:visual`, `pnpm test:design:a11y`, `pnpm test:design:webkit`, and the canonical `pnpm test:design:release` on a production build. Visual and a11y components can share the canonical release run's results when all required cases executed. `pnpm design:delivery` verifies an exact clean candidate and the live Main ancestry before requested delivery. |

## Branch and completion criteria

1. After an explicit implementation request, start `codex/ods-07-erp-migration` from the then-verified Main in an isolated worktree. Bring the planned artifacts and an audit evidence entry into that branch. Keep the existing Main and CRM checkouts available for comparison.
2. Keep commits scoped to the audit, required shared primitive, each domain slice, tightly coupled Studio registrations, reviewed visual diffs, and trusted baseline pruning. Separate a rollback unit when practical. Document dependencies if a consumer requires a preceding primitive. Keep the dependency sequence and a clean, testable checkpoint after each slice.
3. Accept each slice on current candidate behavior, recorded coverage and exact blocking inventory. Diagnose and safely retry infrastructure failures. On a domain blocker log the route, result, why it affects contract, and the next possible verification. Keep independent work moving. An authorization, data integrity, billing or protected migration change requires the repository's separate approval and risk review.
4. Finish only when every applicable catalog entry has a verified reference, accepted migration, or documented retained rationale. Scoped shared consumers pass the smoke matrix. ODS blocking reports zero new or increased exact keys. Studio old/public/personal variants, no Designer fallback, approved registry coverage, and role/license separation pass. Changes retain original routes, focus, navigation and signed-in settings.
5. The evidence package contains exact revision and commands/results, what ran or skipped, measured deltas, scoped exceptions, verified before/after visual references, signed-in business and Studio coverage, compatible rollback rehearsal, and clean fixture teardown. Report the latest known GitHub CI status without polling unless requested or needed by an authorized gate.
6. Keep the completed branch and artifacts ready for review. Main merge/push and production deployment require explicit separate approval. Use the approved production change and recovery procedures if that later becomes the task.

## Handoff for authorized implementation

Use this plan and the JSON catalog as the start brief. Reconfirm current Main and the scope of any drift. Open the isolated local branch, carry forward the agreed CRM changes only after checking their dependencies, and complete .00/.01 before landing domain consumers. Use the catalog IDs to record owner, concrete gap, source paths, acceptance and evidence per slice. Retest the integrated candidate and hand back the branch, commits, open prerequisites, secure evidence, CI status and rollback record for approval.
