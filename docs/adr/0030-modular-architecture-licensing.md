# ADR 0030 — Business modules and provider-neutral licensing

Date: 2026-12-01. Status: accepted for local implementation; production rollout requires
separate approval. Extends ADR 0009, 0016, 0021 and 0027; no infrastructure replacement.

## Context

EOP #34–37 added independent business capabilities to Finance and Work. Folder-level
extraction alone would retain mandatory stock/accounting coupling, duplicated product
registries and a permissive entitlement fallback. Existing tenant/approval guarantees
must survive independent activation and eventual commercial enforcement.

## Decision

1. Keep the modular monolith and existing PostgreSQL/Prisma, Fastify, Next.js and BullMQ.
   Share transport-neutral product definitions from `packages/module-contracts/src/catalog.ts`.
   Server, worker, MCP and web bind their existing contributions to that catalog and fail
   startup on missing implementations. Planned modules are not runtime implementations.
2. Extract CRM, Sales, Inventory, Logistics, Contracts, Customer Portal, HR, Assets,
   Quality and Collaboration. Retain the eleven prior modules, including SEO/Issues.
   Module groups are presentation only. Platform containers and common infrastructure
   remain independent of business implementations.
3. Keep physical tables and identifiers. Logical ownership lives in manifests, verified
   against every database table. Compatibility imports/URLs have a finite purpose and
   their new owner controls authorization. Use additive nullable Sales/Quality references.
4. Extend the existing entitlement port. Installation, organization license, organization
   activation, project activation, member/machine rights and object approvals are separate
   mandatory layers. Internal mode pins supported modules; licensed mode fails closed.
   Signed Ed25519 evidence is workspace/installation/revision bound; offline validity is
   at most 30 days and grace at most 7 days. No billing provider or production package switch.
5. Use public contracts and platform-registered providers. Preserve minimal CRM identity
   references as a common capability; full CRM mutation/documents retain their own gates.
   Sales issued-document handoff is tenant-scoped, immutable, hash-checked and idempotent.
   HR attendance and Work allocation remain distinct records with read-only reconciliation.
6. Recovery is an explicit registered intent, never arbitrary GET access. Retained
   financial files/exports and released Sales/CRM documents recheck current rights.
   Carrier reconciliation only looks up a previously transmitted durable intent.
7. Preserve the original project role when rebinding a scope to a second module; an
   elevated source-module role cannot become a target-module fallback role.

## Alternatives and consequences

Separate services would fragment transactions and force new identity/integration systems.
A second licensing service would compete with the agent entitlement port. Both rejected.
Keeping mixed Finance/Work screens would make independent licensing misleading.

Existing private/personal tasks remain in the shared Work task domain because moving them
without a unified task contract would duplicate privacy and handoff behavior. Collaboration
owns meetings/chat/calendar projection; task conversion explicitly requires Work.
Logistics currently creates Sales-linked packages; standalone carrier input is future scope.
AP06.01 registers the separately licensed Orbit Commerce module.
[The AP06.01 boundary](../erp/requirements/orbit-erp-ap06/AP06.01.md) assigns
channel configuration, reviewed mappings and ERP-side synchronization to
Orbit Commerce. Native CRM, Sales, Inventory, Logistics and Finance own
their records and workflows. EDS Connect remains a separately operated
application for external provider adapters. Service remains planned.

An old binary cannot necessarily process new service-only Sales rows or Quality measures
without tasks. Rollback retains additive schema and requires record preflight/quiescence
or a forward fix. No destructive down migration is provided.

## Evidence and operations

See [plan](../plans/ORBIT_MODULAR_ARCHITECTURE_V2.md),
[catalog](../architecture/MODULE_CATALOG.md), [graph](../architecture/MODULE_DEPENDENCIES.md),
[license lifecycle](../architecture/LICENSING_AND_ENTITLEMENTS.md),
[migration/rollback](../architecture/MODULE_MIGRATION.md) and
[actual validation](../evidence/MODULAR_ARCHITECTURE_V2_VALIDATION.md).
The validation report is authoritative for completed tests and remaining release gates.
