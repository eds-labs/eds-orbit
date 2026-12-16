# Platform inventory — Native Analytics

Read-only analysis of base `b1bf1fe2`, 2026-12-16. No runtime or production acceptance implied.

## Module and independent access gates

`packages/module-contracts/src/catalog.ts` has no Analytics definition. It owns separately licensable module definitions, entitlement keys, status, project scoping and optional integrations. Add an opt-in definition with `module:analytics` and `ORBIT_ANALYTICS`. Server implementations and contributions are composed by `apps/api/src/modules/registry.ts`; missing or uncatalogued implementations fail validation. Models are `modules/seo/{manifest,permissions,gate,contributions}.ts`. Installation flags are in `packages/config/src/index.ts`.

`platform/modules/enforcement.ts::assertModuleEnabled`, `platform/modules/activation.ts::listModuleStates`, `platform/tenancy/module-roles.ts::moduleScope` and `platform/tenancy/permissions.ts::authorize` enforce installation availability, organization license, organization activation, project activation and member permission independently. Flag-off module switching is not a license bypass. See `docs/MODULE_ACTIVATION.md`, `docs/architecture/LICENSING_AND_ENTITLEMENTS.md` and ADR0030.

## Storage and service boundaries

`packages/db/src/index.ts::scoped/scopedRead` use the main Prisma database. They set transaction-local `app.workspace_id` and `app.project_id`; writes also take a project advisory lock. `platform/tenancy/scope.ts::userScoped` sets user identity. Existing migrations such as `202611090001_webmail_core/migration.sql` enforce composite tenant scope and FORCE RLS. `scripts/db-deploy.ts` explicitly grants main application/authentication roles.

The requested separate Analytics database needs its own migration/grant/scoping implementation. Organization is named `workspaceId` in the current scope contract. Preserve workspace/project/site scope in inboxes, deduplication, events, aggregates and imports. Collector-local public-ID lookup must not trust supplied tenant identifiers. Configuration convergence, revocation and expiry must be explicit so Core outage independence does not become unlimited stale authority.

`docker-compose.yml` runs separate API, worker, MCP and bridge entrypoints but uses the main PostgreSQL database. `apps/api/src/mcp-main.ts` supplies a separate-process pattern. Collector must not call Core on each ingestion request or use its project advisory lock.

## MCP and boundaries

Module-contributed tools use `defineTool` in `platform/agents/tools/registry.ts`; `modules/seo/tools.ts` demonstrates R0 reads, permissions, strict schemas, project requirements and assistant/MCP/agent exposure. Contributions feed the existing gateway; no new native-tool dispatch is needed. `platform/mcp/adapter.ts` owns limits, auditing and call authorization.

A dedicated content scope requires `platform/mcp/scopes.ts` including `MODULE_CONTENT_SCOPES`, `platform/mcp-auth/plugins.ts`, and web `platform/connect/{oauth-flow,connect-view}.tsx/ts` plus consent labels/tests. Reads do not require ActionRequests; mutation authorization is independent.

`scripts/boundaries.json` needs explicit Analytics API/web/package/collector zones. Without a narrower API zone, new analytics code inherits Marketing ownership. Packages cannot import apps, platform cannot import modules, worker cannot import module implementations. Cross-module provider wiring belongs in composition roots using declared contracts.

## Verification map

- Catalog/registry: `packages/module-contracts/src/{catalog,index}.test.ts`, `apps/api/tests/{module-registry,module-contributions,module-availability-matrix.unit}.test.ts`.
- Access: module enforcement, activation, roles, licensing and entitlement tests under `apps/api/tests`.
- Mandatory regressions: `apps/api/tests/{rls-matrix,access-matrix}.integration.test.ts`, `apps/worker/tests/queue-dispatch.integration.test.ts`.
- Separate analytics database needs real non-owner RLS tests for absent scope, other workspace/project/site, pool reuse, forged writes and cross-site dedupe IDs. Existing main RLS matrix classifies every main public-schema table; it does not cover a separate DB automatically.
- MCP: registry tools/read surface/SEO gateway examples, revoked-scope and disabled-module negatives.
- Worker: `module-disabled.integration.test.ts`, `module-licensing.integration.test.ts`.
- Collector: real durable acknowledgement, Core-down ingestion, restart recovery, replay, privacy, origin and request-size limits.

Use the worktree-specific test database setup in `scripts/test-db-for-worktree.ts`; never reset shared `orbit_test`. API changes require generated contracts. Risk is high; production remains separately approved. Current implementation status and traceability describe existing SEO/Matomo features, not a native Analytics implementation.
