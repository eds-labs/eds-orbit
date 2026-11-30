# EOP #37 production rollout — 2026-11-30

## Production change plan

Mario requested push and deployment after reviewing the local implementation and
[acceptance record](../evidence/CUSTOMER_SHIPPING_VALIDATION.md). This authorizes
rollout of the reviewed additive schema and application. Risk: high, production
customer authorization and stock/shipment references. #28 remains explicitly
excluded; no shop adapter or live carrier is configured.

The existing Coolify application `q9xduufgytnsqmk6wurfvb4l` on VM102 deploys
`eds-labs/eds-orbit` main through `/docker-compose.pve.yml`. Current upstream
`0a66e9c2` (independent Matomo UI correction) was rebased into the release. The
runtime Compose environment now passes `ORBIT_CUSTOMER_PORTAL`, default false.
For this authorized rollout it is enabled; an external customer still needs an
invitation and explicit per-object release. No customer grant, invitation,
shipment, paid label or other business record is created during deployment.

Migration `202611300003_customer_shipping` is additive, with FORCE RLS, composite
tenant foreign keys and restricted column grants. The reviewed schema fingerprint
is `dd98edb167b79f26509fe3a6775dd897ec2149c0857debcace385edc0fb48216`.
The existing schema guard remains in place. Run migration/grants before API,
worker and MCP startup through the existing Compose migration dependency.

Before push, take a fresh encrypted backup using the existing host service and
verify its completion/upload checkpoint. This is not a new restore drill.
Post-deploy checks cover migration/RLS/grants, runtime flag and image fingerprint,
all service health, HTTPS readiness, unauthenticated denials and authenticated
read-only native views when an existing owner session is available.

Rollback disables the customer portal and restores compatible application code,
retaining all new tables, provider references, label files and audit history.
Do not downgrade the database, reset an uncertain reference or replay bookings.
No provider, key, credential, project/module activation or unrelated flag changes.
GitHub CI remains background feedback under the owner-approved main workflow.

## Execution evidence

- Release: `1b048aa2d4819229e7ff17daa20d216d4e360607`, fast-forward push to main from
  `0a66e9c2`. Feature commit after upstream integration: `bef0b087`; local acceptance
  documentation: `efee4619`.
- Coolify deployment `s4gzkijfrl6ashyioxlozz35` finished successfully at
  **2026-11-30 17:45:28 UTC / 18:45:28 Europe/Berlin**.
- Runtime release reference: `Mario-2026-11-30-EOP37`.
- API/runner image: `sha256:fe217c518c170d84d490f031946149880cc985b45d7e7193ce1cbc3482a42a66`.
  Previous image: `sha256:8f1af9e9b6135e41e03007607278bd59c5e7165b4d38be2c0ec8256d9d64ff5c`.
- `pnpm build` passed after upstream integration, including root/web TypeScript.
  `pnpm lint` passed with zero import-boundary violations. `pnpm test:coolify-compose`
  passed canonical/generated adapter and schema guard checks. Local Compose checks
  used placeholders, not production secrets. Domain/browser acceptance remains
  recorded in the local validation; no full regression rerun was needed for the
  environment wiring and documentation-only follow-up.

### Recovery checkpoint

The existing `eds-orbit-backup.service` completed with exit 0 at **17:43:22 UTC**,
before push. Orbit's encrypted archive was uploaded and size-verified at 17:43:20:

- `orbit-20261130T174233Z.dump.age`, **711180178 bytes**.
- SHA-256 `6a20bf7f28b7dff545f5b375d5cc9d9d38630250826b342a53c0f37c3608926c`.

The same job successfully backed up Webmail. As in the prior run, initial upload
501 responses were recovered by the existing retry path. The service finished
successfully after both verified uploads. This is an archive/upload checkpoint,
not a production restore drill. No encryption key or credential was printed,
copied or rotated.

### Migration, isolation and runtime verification

The production migration finished at **17:45:21.949192 UTC**, one applied step,
no rollback. The migration container exited 0 and confirmed migration,
least-privilege grants and real-role isolation checks.

A separate read-only catalog transaction confirmed:

- All five tables exist with RLS and FORCE RLS.
- The application role has SELECT but no DELETE on all five tables.
- The application cannot update grant membership, member company bindings,
  shipment provider references or tracking event history.
- Neither application nor auth role has superuser or BYPASSRLS.

The schema fingerprint recomputed inside the running API image exactly matches
the approved fingerprint. Runtime configuration confirms `ORBIT_CUSTOMER_PORTAL=true`
and the existing Finance, Modules, Module Roles and Files flags remain true;
`FILES_BACKEND=database` remains unchanged.

### Production smoke check

- Web, API, worker, MCP, PostgreSQL, Redis, backup and webmail bridge are healthy.
- HTTPS `/api/health/ready`: HTTP 200, `status=ok`, `database=ok`, `worker=ready`.
- Unauthenticated shipping, customer-access and customer-portal requests return 401.
- Native Chrome, existing owner session, EDS-Labs: **Versand und Retouren** renders
  its empty state and correctly says no carrier is configured. **Kundenfreigaben**
  renders its owner controls and reports that a CRM contact must first be created.
- Opening the customer portal in that same account without an external grant
  shows access unavailable and no objects. Internal ownership alone does not
  become an external customer release.
- Browser checks used a separate temporary window, closed afterwards; existing
  tabs and editor state were preserved. No business data or invitations were
  created, and no outbound provider call or paid booking was made.

Production acceptance is read-only. Duplicate booking recovery, return receipt,
two-company isolation and live grant revocation retain their isolated automated
and browser evidence. A real carrier sandbox/pilot and actual customer onboarding
remain open. #28 and full repair/warranty processing remain outside this release.

This documentation follow-up uses `[skip cd]` so the already verified runtime
commit stays deployed. It changes no application, schema or runtime configuration.
