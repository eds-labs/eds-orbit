# ERP integration gate for AP08-WF.09

The original integration combines main at `67897477`, AP04.12
([PR #240](https://github.com/eds-labs/eds-orbit/pull/240), `faad4da0`)
and AP02.8 ([PR #241](https://github.com/eds-labs/eds-orbit/pull/241),
`77e7128e`). AP04.13 (`19a85197`) adds the [native Sales reservation lifecycle](../EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.13_IMPLEMENTATION.md) from the same main base.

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
The combined member API and TypeScript client include the AP04.13 policies,
projections and actions in addition to the earlier member paths. The shared
Commerce scenario retains AP08.39 handoff assertions and verifies that the
native expiry worker leaves AP06-owned commitments alone.

Sales uses the same Inventory transaction, signed ledger and native
reservation writer for expiry. The existing worker scheduler invokes the
bounded Sales expiry contribution. Release can wake the existing WF.10
redistribution and refresh native Sales review. Reallocation for the expired
order requires a new authorized review signal. The access matrix and Studio
registry include the new Sales policy and reservation controls. The ERP
catalog keeps the AP02.8 and AP04.12 entries and records all four layers of
BST-026 as verified.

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

AP04.13 applies `202612290005_sales_reservation_lifecycle` after the AP04.12
migration. It adds three forced-RLS tables and a revision fence on native
Sales lines without backfilling deadlines or touching Commerce ownership.
The isolated upgrade from 227 to 228 migrations retained identical
fingerprints for 126 seeded Sales orders and positions and their two Inventory
articles. A repeat migration succeeded with the same least-privilege
and real-role isolation checks.

For a future rollback, pause the project expiry switch and retain its schema,
bindings and audit receipts. Review already released quantities before
re-enabling. An authorized native correction can re-reserve available stock.
Keep Commerce gates disabled and evaluate code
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
- The [AP02.8 and AP04.12 gate](https://github.com/eds-labs/eds-orbit/actions/runs/52511103427)
  passed on `51fed74c`, including upgrade, backup and restore, and browser
  and accessibility acceptance. Main retained that source tree at
  `ff43b20f`. The nightly or manual main workflow also runs the design
  inventory. The branch gate runs its design-token and calibration checks
  locally.
- Promote the AP04.13 candidate only when the exact commit passes the
  [manual acceptance workflow](https://github.com/eds-labs/eds-orbit/actions/workflows/orbit-ci.yml?query=branch%3Acodex%2Ferp-integration-gate+event%3Aworkflow_dispatch)
  with all three test shards and the full browser/build job. This includes
  upgrade, backup and restore, and browser and accessibility steps. Keep the
  production migration and deployment outside this source gate.

## Source integration

The exact accepted commit can advance main by fast-forward. Each introduced
commit carries the Coolify `[skip cd]` marker. Production migration,
deployment and activation remain separate.

## BST-026 closeout

[AP04.13](../EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/arbeitspakete/AP04.13.md)
covers project rules, native expiry, authorized deadlines, protected quantities
and signal-gated reallocation. Orders with a partial payment and unknown
quantity allocation retain all undelivered reserved quantities. The prior
AP04.12 evidence remains in the
[Commerce closeout](../EDS_Orbit_AP04.0_Audit_und_Codex_Umsetzungspaket/AP04.12_IMPLEMENTATION.md).
The project setting defaults off. Connector scenarios that require timed
release must verify their own AP06 ownership and release evidence.

## AP08-WF.09 readiness

- The repository contains AP06.00–08, AP08.38–39 and the native WF.05
  manual release path. The candidate adds AP04.12 shipping and tariff
  compatibility, AP02.8 operator visibility in the customer record and
  AP04.13 expiry for reservations owned by native Sales.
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

The project expiry setting and all eight Commerce flags default to off.
Tests that exercise gated behavior use isolated fixtures. A production
migration, deployment or scoped activation requires separate authorization.
