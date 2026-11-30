# EOP #37 — shipping and customer access pilot

## Scope and change plan

Read EDS-Labs/EOP #37, #28, #31, #23, #25 and #22 on 2026-11-30.
Mario explicitly deferred all implementation of #28 to a later REST API and
external e-commerce module. Duplicate shop messages are synthetic acceptance
fixtures invoking the existing #22 offer/order/reservation contract. No shop
adapter, webhook, synchronization or future external API is added.

Risk: high, isolated local implementation. Primary profile: fullstack SaaS;
backend API, web and additive migration workflows supplement it. Retain the
existing web-next-custom-postgres preset and Finance ownership of inventory,
CRM and documents. A separate service would split the stock/access transaction.

1. Persist shipment intent before provider IO. Reconcile its stable reference
   before retry; an uncertain lookup cannot authorize another booking. Keep
   delivery positions, labels, tracking and origin-linked returns together.
2. Add explicit company/contact invitations and per-object external grants.
   Existing authentication identifies a guest but never grants internal roles.
   Recheck invitation, object grant and source release on every read/download.
3. Add native internal shipment/access views and a separate mobile customer
   view. Offer decisions pin a version and use the existing sales service.
4. Run a synthetic order twice, lose the response after carrier acceptance,
   restart recovery, track delivery and link a return. Test two companies and
   projects, duplicate/stale tracking, forwarded links and live revocation.
5. Run lint, typecheck, tests, build and affected browser checks; document actual
   results and remaining provider acceptance separately.

## Threat model and test strategy

Threats: duplicate paid labels, forged shipment positions, cross-company or
cross-project reads, stale session rights, leaked file links and stale offer
acceptance. Controls: stable unique keys, durable intent, reconciliation-first
provider contract, composite tenant FKs, FORCE RLS, current server-side grants,
hashed single-use invitations, account binding and no-store responses.
Use synthetic addresses and a durable local carrier fixture; never contact a
real carrier or send customer messages during acceptance. Notifications are
deduplicated records in the customer portal.

The selected service path is an origin-linked return (per Mario's “repair or
return” instruction). Full repair costing, parts/time billing and jurisdictional
warranty rules remain outside this pilot; no legal entitlement is inferred.

## Deployment, retention and rollback

Additive schema, no backfill or deletion. New customer access is disabled by
default. No production migration, provider purchase or deployment is authorized
by this task. A main push deploys production, so retain a validated local branch
until that separate step is authorized. Deploy schema/grants before application.
Rollback by disabling customer access and reverting application code; preserve
booking references, labels and event history to prevent accidental rebooking.
Personal data stays project-scoped; no generic search/export or AI contribution.
Carrier credentials and legal retention periods require the later provider rollout.

## Subsequent release authorization

Mario requested push and deployment on 2026-11-30 after local acceptance.
The production plan, backup and execution evidence are in [EOP #37 rollout](../deployment/EOP_37.md).
