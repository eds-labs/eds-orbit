# ADR 0031 — Optional Purchasing module

Date: 2026-12-03. Status: accepted for local implementation under AP02. Production rollout requires separate approval. Extends ADR 0030.

## Context

Supply relationships, commercial purchasing terms and purchase orders have a different lifecycle from Inventory articles and stock. The ERP ownership audit assigns them to a future Purchasing capability. AP02 needs a place for that capability which leaves existing Inventory, Finance, Sales and CRM activation and permissions intact.

## Decision

Use an independently activated `purchasing` module in the existing modular monolith. The current `web-next-custom-postgres` preset and its app structure cover the Fastify API, PostgreSQL/Prisma transactions and Next.js workspace. This uses the same tenancy, auth, audit and deployment infrastructure without a new runtime or dependency.

`ORBIT_PURCHASING` opts the installation in and defaults to false. The manifest is off by default at project level. Licensed mode requires the independent `module:purchasing` entitlement through the current provider-neutral port, with the usual organization activation, project activation and member role checks. Internal mode allows an explicit grant for one organization through `ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID`. The shared compatibility grants remain fixed. The module has zero mandatory module dependencies and no legacy activation inheritance. A viewer can read Purchasing profile data, editors can register and update suppliers, and owners can maintain supplier groups. Deactivation retains records.

The CRM `FinanceCounterparty.id` remains the legal party identity. Purchasing authorizes the operation before consuming the narrow party reference contract, including when CRM management is disabled. A supplier profile adds a stable scoped reference, separate status, immutable project-local number, optional own customer reference and at most one supplier group. Group archival prevents new assignments and preserves existing ones. Existing Finance/CRM labels and Inventory manufacturer profiles keep their current contracts. Supplier writes never assign CRM roles or change accounting records. Existing partner identities require an explicit choice.

Inventory is responsible for article eligibility, variant identity, unit conversions, stock and product holds. A source may refer to authorized Inventory data; an actual receipt requires an Inventory-owned operation with a persistent purchase receipt/line identity and exact replay rules. Finance owns accounting references, bank data and ledger effects. Purchase prices and order snapshots belong to Purchasing. Active modules and the member's original project role must be rechecked for integrations, including stock writes.

## Alternatives

An Inventory subdomain would simplify transaction wiring while tying supplier profiles and non-stock commercial records to an Inventory license and role. A separate service would add identity, deployment and idempotent coordination across databases. The monolith keeps the shared identity and supports scoped cross-module transactions through explicit contracts.

## Risk and recovery

Local work is high risk because role decisions and tenant data are involved. Add scoped tables and forced row-level security, with no legacy role or identity backfill. Composite references, member-derived scopes, versioned updates and content-minimized audits protect cross-project isolation and concurrent edits. The existing project transaction and a dedicated row counter serialize numbering. Test disabled and unlicensed modes, organization/project/member denial, foreign references, concurrent numbering and archive behavior using synthetic data. Shared and sensitive fields use source-owned contracts. Disable the installation switch or project activation to stop access and preserve rows. A code rollback retains the additive schema. Confirm restoration and compatibility before any future production rollout.
