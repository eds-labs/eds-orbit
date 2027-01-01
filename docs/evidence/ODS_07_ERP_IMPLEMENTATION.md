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
