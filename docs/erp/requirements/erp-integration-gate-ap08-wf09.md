# ERP integration gate for AP08-WF.09

The integration candidate combines main at `67897477`, AP04.12
([PR #240](https://github.com/eds-labs/eds-orbit/pull/240), `faad4da0`)
and AP02.8 ([PR #241](https://github.com/eds-labs/eds-orbit/pull/241),
`77e7128e`). Both PRs had the same main base.

## Integration scope

The shared Commerce integration scenario retains the customer identity and
native Sales history assertions alongside the shipping, tariff and reservation
handover assertions. The access matrix retains the separate Commerce customer
context and native tariff channel-selector routes and their individual role
expectations. The ERP catalog retains all eight changed requirement entries
from the two PRs. A comparison against both parents verified that the checked-in
OpenAPI combines their changes across 13 member paths. Regenerating the
TypeScript client from that combined specification produces identical output.
The versioned machine OpenAPI and Commerce flag defaults match main.

## Migration review

AP04.12 adds `202612290004_logistics_channel_rules`. AP02.8 reads the
existing customer, order and Commerce data model and adds no migration.
Existing rule revisions remain project-wide via a nullable channel ID. The
deferred composite foreign key protects workspace and project scope, and a
partial index covers channel-specific revisions. Existing shipment tariff
records use workflow version 0. The uniqueness constraint allows one tariff
fact per shipment workflow version and preserves the creation fact. The schema
requires no application backfill.

On isolated PostgreSQL 17, the main migration chain upgraded to the combined
head, a repeat deployment succeeded, and a separate empty database installed
the combined chain. Both databases recorded 227 applied migrations and one
successful record for the new migration. Both affected tables retained FORCE
RLS and application insert privileges. The scoped foreign key and shipment
workflow uniqueness constraint were present in both databases. A second
upgrade seeded a project-wide rule revision and a frozen shipment tariff on
main. The old fields remained identical and the added values were null and
workflow version 0 respectively. The migration checksum matched the
checked-in SQL on all three databases. The historical AP04.09 compatibility
fixture also passed.

For a future rollback, keep Commerce gates disabled and evaluate code
compatibility with the retained schema and tariff history before reverting
runtime code. In particular, a former writer assuming one tariff row per
shipment requires a compatibility check after workflow-version rows exist.
Prefer a forward fix if versioned evidence already exists. An inverse
constraint change that could discard history requires a separate data and
recovery decision. Production lock time and populated scale remain unverified.

## Verification

- The combined branch passed 110 tests across 12 suites, including Commerce
  order import, partner history, native Logistics shipping tariffs and
  shipment flows, Sales readiness and reservations, ERP workflows, the
  reviewed access matrix, real-role RLS and the Sales Customer Studio registry.
- The optimized web build, TypeScript and lint passed. The design report still
  lists six findings in unchanged Packtisch, Analytics and shipment label files.
  The AP02.8 customer-record browser suite passed six scenarios each in Chromium
  and WebKit against the optimized web build with stubbed API responses.
- ERP catalog validation passed for 621 requirements and 621 status records.
  Full framework validation, Prisma validation and Compose contract checks passed.
  The historical WF.04, WF.05 and WF.06 upgrade fixtures passed independently.
- All eight effective Commerce flags were checked as false in the local
  runtime configuration. The Commerce test suite uses process-local flag
  fixtures to exercise authorization and disabled states.
- Main's [manual acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/52476155286)
  passed. The same commit's [later scheduled run](https://github.com/eds-labs/eds-orbit/actions/runs/52480259824)
  failed in the authenticated workspace browser scenario with an
  `ECONNRESET` on a project Assets request.
- [PR #240 acceptance](https://github.com/eds-labs/eds-orbit/actions/runs/52497454982)
  passed the three test shards and browser/build job. The PR workflow skips the
  full nightly browser, visual accessibility and design inventory steps.
- [PR #241 acceptance](https://github.com/eds-labs/eds-orbit/actions/runs/52499549429)
  passed all three test shards and the browser/build job.
- The [combined acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/52511103427)
  passed on `51fed74c`. All three test shards and the browser/build job
  passed, including upgrade fixtures, isolated backup and restore, full
  browser acceptance, and visual and accessibility acceptance. The design
  inventory job is limited to the nightly or manual main workflow. The design
  tokens and diagnostic calibration were checked locally for the candidate.

## Source integration

Both PR heads are retained as parents of `51fed74c`. The same reviewed
runtime tree is integrated on main by fast-forward, with this documentation
follow-up on top. Every introduced commit carries `[skip cd]` for Coolify.
Acceptance ran on isolated fixtures. This gate authorizes source integration
only. A deployment, productive migration or Commerce activation requires
separate approval.

## AP04.13 follow-up for BST-026

[AP04.13](../EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/arbeitspakete/AP04.13.md)
tracks this open policy. Keep BST-026 at `PARTIAL_FOLLOW_UP`. Atomic reservation, consumption,
explicit release, Commerce reconciliation and AP08.39 handoff evidence remain
in the [AP04.12 closeout](../EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.12_IMPLEMENTATION.md).
Ordinary Sales reservations still need an explicit expiry policy covering
eligible states, timing and ownership. Verify idempotent release against
concurrent native consumption and reconciliation before marking the requirement
complete. Keep this policy decision separate from AP08-WF.09 and make any
pilot flow that depends on timed release explicitly conditional on it.

## AP08-WF.09 readiness

- The repository contains AP06.00–08, AP08.38–39 and the native WF.05
  manual release path. The candidate adds AP04.12 shipping and tariff
  compatibility and AP02.8 operator visibility in the customer record.
- [AP06.09–10](orbit-erp-ap06/AP06.00.md#synchronization-and-remaining-packages)
  still require operator and Studio acceptance and integrated API-only simulator
  acceptance. Include stale revisions, lost responses and resumed reconciliation.
- Before a connector pilot, the [roadmap rollout gates](../ROADMAP.md#ap060708-rollout-gates-and-pilot-limits)
  require platform and channel identities, publication and closure evidence,
  restart and reconciliation, and representative load. Verify strict v1
  consumers accept the existing `native_bound` state. AP06.11–12 and any
  external activation require their own acceptance and authorization.
- AP08-WF.10.3 DEMO evidence applies to its native ERP pilot scope. The
  [WF.10 acceptance record](ap08-wf10-erp-acceptance.md) keeps the Commerce
  end-to-end gate dependent on AP06.

This is a source integration gate. Commerce gates remain
disabled in runtime configuration. Tests that exercise gated behavior use
isolated fixtures. No production migration or release was performed.
