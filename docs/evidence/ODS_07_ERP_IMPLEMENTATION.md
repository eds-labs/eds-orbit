# ODS 07.2–07.7 · ERP migration evidence

## Implementation baseline

The approved [ERP migration plan](../plans/ORBIT_DESIGN_SYSTEM_ODS07_ERP.md) and [surface catalog](../plans/ORBIT_DESIGN_SYSTEM_ODS07_ERP_CATALOG.json) are carried into `codex/ods-07-erp-migration`. The implementation base is `e8924b80f73f7ec1ff65fc20697afd64fa9318bd`. Since the planning baseline `2e8bbae4`, only the Compose files and their source fingerprint changed. The 124 surface entries, 84 navigation targets and their source and test references are still applicable. The production flag wiring does not alter the local fixture scope or the CRM patches.

| Baseline check | Result |
| --- | --- |
| Active `pnpm design:check --format json --output .runtime/ods07-erp/main.json` | Passed on the clean implementation base. 1,110 files and 4,263 known occurrences. Zero new or increased occurrences, no exceptions, no review items and no resolved baseline occurrences. The exact occurrence keys and counts match the approved planning snapshot. |
| Token freshness and ERP requirements validation | Passed. Six generated outputs match. 621 requirements, 598 original source rows and 621 statuses. |
| `pnpm framework:check` | Passed without errors or warnings on the clean implementation base. |
| Partner coverage carry-over | `ba26375a` and `03821aac` have no path conflicts with intervening Main changes. The previous branch's prune commit is excluded from carry-over. Recompute removals on the integrated candidate. |
| Local browser fixture preflight | The shared Docker lock can be acquired for inspection. The daemon already hosts other Orbit fixture services and separate Connect/Paperless workloads. Host free space was approximately 6.8 GiB after dependency setup. The owner and isolation of the existing Orbit services must be confirmed before reuse, or those services must finish before starting a dedicated stack. |
| GitHub CI | No acceptance run had been recorded for `e8924b80` at branch creation. The last known exact run for `2e8bbae4` was green. [Scheduled baseline acceptance](https://github.com/eds-labs/eds-orbit/actions/runs/53111419481) |

Dependencies installed from the frozen lockfile with Node 24.18.0 and pnpm 11.19.0. No disposable Docker resources were created for the audit. The current local scan is preserved under `.runtime/ods07-erp/`. Existing published layouts, native write contracts and Commerce-off inheritance remain the baseline for the follow-up fixture verification.

## Implementation checkpoints

| Slice | Implemented presentation change |
| --- | --- |
| 07.ERP.01 | ERP navigation and favorites now use ODS roles for spacing, controls and touch targets. Navigation, workspace and record-table component suites passed 21 tests before CRM integration. |
| 07.2 | Carried `ba26375a` and `03821aac` onto the implementation branch. The current AP07 partner coverage check passes. The CRM partner and supplier draft checkpoint passed 12 tests. Follow-up aligns customer history filters, supplier choice controls and delivery-day fields. The trusted prune was regenerated from the integrated branch. |
| 07.3 | The shared dashboard runtime uses canonical period and metric controls and localized date inputs. Existing Finance preview and report selections use the same primitives. Dashboard registry, widget dimensions and profile resolution preserve their contracts. |
| 07.4 | Purchase drafts, order worklist dates, price-list filters and bulk price input use shared native ODS controls. The price list retains its focused scroll region and selection model. Existing purchase option values, date payloads, preview and write actions remain in their owning flow. |
| 07.5 | Warehouse editor, warehouse/stock views and article taxonomy, variant, bundle, safety and related panels use shared input/action roles and tokens where the source audit showed gaps. Keep technical dimensions and accepted record navigation at their existing boundaries. |
| 07.6 | Return requests, records, inspection and replacement use ODS confirmation controls, form actions and touch targets. Shipment packaging and settings retain their existing field and selection contracts with shared primitives. |
| 07.7 | Finance list filters, invoice/bank choices, payment and report dates, and refund controls use canonical ODS primitives. Finance-owned layout selectors use spacing and typography roles while technical view/print dimensions and business-side effects stay in their owners. Apply the same control and spacing roles in the Inventory-owned tax settings. |

## Integrated design validation

The active checker reports 3,868 known occurrences and zero new or increased exact keys on the integrated worktree. Relative to the implementation base this removes 395 occurrences. `pnpm design:check --prune` produced the baseline update. The baseline policy and exceptions are unchanged. The committed implementation contains no API, data model, migration, Studio registry runtime or deployment configuration changes.

| Scanner group | Baseline | Integrated |
| --- | ---: | ---: |
| App/global | 2,638 | 2,576 |
| CRM | 209 | 186 |
| Inventory | 254 | 131 |
| Logistics | 108 | 22 |
| Finance | 15 | 0 |
| Purchasing | 54 | 11 |
| ERP platform | 38 | 2 |
| Dashboard runtime | 9 | 2 |

The local default Web typecheck reached the Node heap limit. The isolated retry with the CI heap setting was stopped when local disk headroom fell below 1 GiB. Other Orbit test services remain active on the shared daemon. The active design gate and targeted unit coverage can run locally without a service stack. Run full build and browser acceptance in the isolated Orbit acceptance workflow on this feature branch. Browser checks, role/Studio matrix verification and visual comparison remain open until supported by exact-candidate evidence.

## Visual acceptance correction

[Orbit Acceptance on `9ec20a63`](https://github.com/eds-labs/eds-orbit/actions/runs/53130216180) passed all three unit and integration jobs, lint, typecheck, production build and the functional browser suites. Five ODS snapshot comparisons failed. The diffs for the expanded, compact and mobile shell showed changes to the shared dashboard composition or its visible backdrop. The Quick Edit and full article Studio diffs were confined to the ERP navigation area.

Preserve the accepted dashboard spacing and the ERP navigation and favorites typography where the replacement tokens changed computed measurements. Keep the equivalent token replacements and the shared dashboard form controls. The five stored visual references remain unchanged. Trusted pruning was recalculated against Main. Ten previous findings remain in the scoped files without exceeding their Main allowances. The corrected blocking result is 3,878 known findings, zero new or increased exact keys and 385 removed versus the implementation base. The corrected local Web production build passed. Full acceptance of the corrected commit is run on the feature branch.
