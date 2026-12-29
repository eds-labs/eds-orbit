# AP PACK 01.G integration and acceptance

[PR #238](https://github.com/eds-labs/eds-orbit/pull/238) carries the integration candidate. The original implementation is `fb3532de` against `30cc691c`. The updated base is `abdffbed`. Its Git tree matches the green [Orbit acceptance](https://github.com/eds-labs/eds-orbit/actions/runs/52537234570) and [Packtisch CI](https://github.com/eds-labs/eds-orbit/actions/runs/52537234497) baseline from PR #242.

## Baseline findings

The [original acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/52283515510) reported 16 failures. The separate [Packtisch run](https://github.com/eds-labs/eds-orbit/actions/runs/52283515545) had a passing Windows build and WebView smoke, a canceled macOS job, and a Chromium ODS failure.

| Original failures | Evidence and integration action |
| --- | --- |
| Access matrix route registration and anonymous, outsider, system administrator, and personal-space assertions (5) | Review the 29 operations with cookie identities and cover native credentials separately. Authenticate and identify the project or binding before validating domain fields. Check proper denial for malformed and valid bodies. |
| Business navigation (2) | Expect the Packtisch entry in an enabled owner context. Exercise the disabled, unlicensed and role-limited projections with the existing module gates. |
| MCP OAuth plugin list and required workspace selection (3) | Keep account MFA registered across flag states. Inspect the OAuth and JWT plugins by ID and verify that workspace selection still fails closed. |
| Module ownership (2) and RLS completeness (1) | Preserve Commerce and register Packtisch in the exact module set. Assign `twoFactor` to Platform. Classify the seven project tables, seed them with scoped fixtures, and exercise the real database roles and project deletion. |
| AI model routes (3) | The extra `erp_transfer_mapping` route was already on the historical base. Main commit [320a98f2](https://github.com/eds-labs/eds-orbit/commit/320a98f2) updates the two API tests and the public configuration test. |
| Chromium article filter (separate ODS job) | The failure was a missing date field during a locator check. Main commit [5d5220ef](https://github.com/eds-labs/eds-orbit/commit/5d5220ef) waits for the list before opening filters. Keep the same accessibility assertions and rerun them on the candidate. |

Reproduce an unresolved baseline failure with the same test, runner and flags at the original base, the updated base and the candidate. Record the fixture and result for each reference. Keep full Acceptance and ODS green as required checks.

## Approval checklist

| Gate | Required evidence at the PR head |
| --- | --- |
| Main integration | API and Web registries, Commerce and AP04.13 reservation consumption work alongside the Packtisch hold in the owning transaction. The generated API clients and v1 documents match the scoped route changes. |
| Access and identity | 29 business and admin routes, pack OAuth and MFA, disabled and enabled licensing, foreign projects and devices, and positive browser/MCP/native flows. Confirm the standard Packtisch flag defaults to off and the scoped hold release remains available. |
| Data and migration | The targeted job proves clean install and current-base upgrade, unchanged applied checksums and retained ERP rows, repeat deployment and forced RLS under the separate restricted application and authentication roles. |
| Sales, stock, Logistics and printing | Competing Workstations and Web/Commerce cannot double book. A stale lease requires reviewed release or takeover. Repeated scans, fulfillment, handover and print acknowledgments preserve the existing business records. |
| Web | Orbit acceptance and ODS browser parity pass, including the date field and feature-gated navigation. |
| Windows x64 and macOS ARM64 | The PR native matrix and a workflow dispatch with `virtual_print=true` cover packaged WebView, IPC, virtual A4 and label queues at the intended head. |
| Approval | Record the CI run links and exact SHA on PR #238. Merge, deployment and production migration each require separate approval. |

## Migration and rollback

The existing Pack migrations retain their full names and checksums. The additional project foreign keys are additive. They align Pack evidence with guarded project deletion. They do not backfill or modify order, inventory or shipment data. They validate existing project references before activation. Check project references in any future production preflight and review the schema fingerprint separately.

For a functional rollback, turn off new assignments and keep the booking guard until authorized staff resolve all existing holds. Preserve receipts and native journals. Use an isolated restore or a forward fix to repair a failed rehearsal. Do not remove the MFA behavior for existing enrolled accounts as part of a Packtisch flag change. See [the operating notes](../../desktop/packtisch-api.md).
