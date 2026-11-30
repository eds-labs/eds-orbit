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

Deployment, backup and post-deploy results will be recorded after completion.
