# AP02 implementation plan

The supplied [source package](orbit-erp-ap02/START-TASK.md) is archived verbatim. Current implementation evidence comes from the working revision, tests, and package reports. The package reference `18a184d9` is an ancestor of the local implementation baseline `61a2e929`.

## Architecture and risk

Risk is high because the work touches project isolation, existing personal data and additive migrations. The primary profile is fullstack SaaS with the backend and web frontend profiles. Retain the `web-next-custom-postgres` preset, Fastify API, Prisma/PostgreSQL and independent web manifests. A separate service would add deployment and cross-module consistency obligations to an existing modular monolith.

- CRM owns the existing `FinanceCounterparty.id`. `CrmCompany.name` remains a CRM display value. Existing manufacturer associations and CRM company links preserve their IDs.
- The manufacturer editor currently replaces address and contact arrays using the manufacturer version. Before exposing separate editors, restrict that replacement and its projections to the existing manufacturer audience. CRM writes must be explicit, scoped and versioned. No inferred merges or new CRM company from an email match.
- Keep Sales customer master data, Purchasing supplier data and Finance payment definitions owned by their respective modules. Data consumers use narrowly scoped projections. Historical snapshots remain owned by the originating module.
- Purchasing uses the repository's existing opt-in and entitlement model. Inventory article and unit references are mandatory for article-backed sources. Any stock posting must use an Inventory-owned, idempotent and recoverable operation.
- Keep an explicit no-access case for optional integrations and sensitive data whose contracts remain unimplemented.

## Sequence and verification

1. Refetch the available Main ref before final integration review. Compare migration paths and shared contracts against the baseline. Add new migrations with distinct names.
2. Establish writer boundaries, then attach customer and supplier roles to the existing identity. Test stale updates, invalid IDs, concurrent writes, role deactivation and scope changes.
3. Add versioned condition definitions and sourced pricing using exact amounts, validated units, explicit currency and effective dates. Freeze business values at the owning document transition.
4. Proceed with purchase orders, imports and partner history only where the corresponding owner contracts support the operation. Record each gap against the supplied requirement.
5. Exercise the resulting modules and migrations with synthetic multi-tenant data, run architecture, lint, typecheck, test and build gates, and review supported browser flows.

## Recovery

Apply additive schema before starting the matching application build. Rehearse on an isolated database upgraded from the baseline. Keep published migration contents and identity keys immutable. Once new records exist, a rollback must keep an application build that understands their ownership boundary. During a later approved rollout, keep a verified restore point and prefer a forward fix when new writes have occurred. Preserve stored records when disabling an independently licensed module.
