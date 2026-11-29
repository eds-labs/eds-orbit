# SEO MCP implementation report

Date: 2026-11-29. Branch: `codex/orbit-seo-mcp`. Base: `bc6bbcbd` (fetched `origin/main`).
Worktree: `/Users/marioeuchner/.codex/worktrees/orbit-seo-mcp/EDS-Orbit`.

## Risk Level / Environment

High risk because project analytics are exposed to external agents. Implementation,
fixtures, migrations for test setup and validation are local. Production is unchanged.
The canonical Orbit checkout and Website repository were not edited. The existing
main checkout had unrelated changes and was deliberately left intact.

## Summary

The existing SEO module now provides eleven standardized read reports to MCP, Orbit's
assistant and configured agents. Existing provider, encrypted OAuth, module roles,
forced RLS, scope `orbit:seo.read`, tool registry and gateway controls are reused.
No new database migration, production dependency or parallel Google integration was
introduced. The shared report service is reusable for future report/agent workflows,
without scheduling a workflow or creating any content, task or publication.

Tools: `seo_overview`, `seo_search_performance`, `seo_keywords`, `seo_pages`,
`seo_countries`, `seo_devices`, `seo_indexing`, `seo_sitemaps`, `seo_audit`,
`seo_recommendations`, `seo_integrations_get`. Existing `seo_websites_list` remains,
so the SEO module has twelve read capabilities. Performance arguments and flat
result fields remain compatible; normalized metadata is additive.

## Changed Files

| Files | Change |
|---|---|
| `apps/api/src/modules/seo/tools.ts` | Eleven report definitions, existing list, internal/external shared registration and agent instructions |
| `apps/api/src/modules/seo/report-contract.ts` | Strict versioned input/output, filters, 7/28/90-day presets, explicit/previous comparison |
| `apps/api/src/modules/seo/report-service.ts` | Separate totals, breakdowns, comparisons/signals, safe errors, bounded sorting/cursors, source composition and final authorization |
| `apps/api/src/modules/seo/service.ts` | Shared guarded provider reads, cache, limits and immutable authorization identity; legacy service reuses them |
| `apps/api/src/modules/seo/provider/types.ts` | Provider analytics/sitemap/inspection and prepared-read contracts |
| `apps/api/src/modules/seo/provider/google-http.ts` | Fixed Google endpoints, exact filters, ungrouped totals, sitemap and inspection parsing; URL/property validation |
| `apps/api/src/modules/seo/provider/google-search-console.ts` | New reads through existing granted encrypted Google accounts |
| `apps/api/src/platform/analytics/summary.ts` | Optional imported-analytics contribution contract and authorization helper |
| `apps/api/src/platform/modules/contributions.ts` | Registration/discovery of optional analytics readers |
| `apps/api/src/modules/marketing/contributions.ts` | Existing Matomo data exposed as an optional contribution |
| `apps/api/src/modules/marketing/analytics/seo-summary.ts` | Existing imported aggregates, separate source/site/report denominators, coverage and current Marketing access |
| `apps/api/src/modules/seo/provider/google-http.test.ts`, `tools.test.ts`, `tools.integration.test.ts`, `report-service.test.ts` | Provider/schema/registration/report/security behavior |
| `apps/api/src/modules/marketing/analytics/seo-summary.test.ts` | Missing data, separate report denominators, incomplete/overlapping periods and multiple sites |
| `apps/api/tests/seo-mcp.integration.test.ts` | Synthetic FamilyPlan, real local OAuth/MCP transport, authorization and revocation tests |
| `docs/SEO_MCP.md`, `docs/SEO.md`, `docs/MCP_2_0.md` | Parameters, schemas, scopes, Google constraints, ChatGPT/Claude examples and connector update steps |
| `docs/plans/SEO_MCP.md`, `docs/evidence/SEO_MCP_SECURITY_REVIEW.md`, this report | Plan, threat model, independent review, implementation and validation evidence |
| `docs/IMPLEMENTATION_STATUS.md`, `docs/REQUIREMENTS_TRACEABILITY.md` | Current local checkpoint and requirement mapping |

## Verification

All commands used Node 24.18.0 and this worktree's installed locked dependencies.
The supplied shell's default Node 20 was not used for final checks. Local runtime
settings were loaded without printing secrets; `.runtime/test.env` overrides shared
test database URLs with the worktree's own database and Redis namespace.

- PASS: focused final suite, **66 tests across eight files**, including **14 local
  OAuth/MCP gateway tests**. Provider transport, report logic, Matomo and original
  SEO integration tests are included.
- PASS: earlier combined SEO/MCP regression selection, **170 tests**; three unrelated
  module registry expectations failed and were reproduced unchanged on the base.
- PASS: `pnpm lint` (source guards and zero new import-boundary violations).
- PASS: `pnpm typecheck` (backend and web).
- PASS: `pnpm build` (Prisma generation, backend checking and Next production build).
- PASS: `git diff --check`.
- PASS: `python3 scripts/check-secrets.py` (bounded repository pattern scan).
- Full repository suite: **8,265 passed, 7 failed, 7 skipped across 720 files**
  (714 passed files, five failed files, one skipped file). Every failure was
  reproduced on unchanged base `bc6bbcbd`; no additional failure was introduced.
  Machine-readable summary: [seo-mcp-test-results.json](seo-mcp-test-results.json).

| Shard | Files | Passed tests | Failed tests | Skipped tests |
|---|---:|---:|---:|---:|
| 1 | 180 | 2,494 | 0 | 0 |
| 2 | 180 | 2,060 | 3 | 0 |
| 3 | 180 | 1,961 | 1 | 7 |
| 4 | 180 | 1,750 | 3 | 0 |

Baseline reproductions: three stale registry expectations in
`module-contributions.test.ts`; one failure each in `specialist-strategy.integration.test.ts`,
`assignment-copywriter-visual.integration.test.ts`, `project-configuration-mcp.integration.test.ts`
and `evals/generation/offline.test.ts`. The same failing assertions were observed in
an independent unchanged checkout and isolated database. Those unrelated tests were
not modified to manufacture a passing run.

Seven existing external n8n customer-context acceptance tests were skipped by their
opt-in gate. They require a configured external n8n/product fixture and are unrelated
to the SEO extension. Browser UI E2E was not rerun because this change has no UI
surface; real local OAuth/MCP HTTP behavior is covered by the gateway suite.

The full suite is split with Vitest `--shard=N/4`; each snapshot has its own migrated
local database and Redis namespace. Three additional detached test worktrees contain
an identical source snapshot. No shared test database is reset. A separate clean
`bc6bbcbd` checkout is used to reproduce baseline failures.

The additional `docs/evidence/seo-mcp-test-results.json` records exact test totals,
failing test names and baseline reproduction status without provider payloads.

## Security / Privacy / Operations

Every report requires current project and SEO authorization, including unavailable
saved-analysis tools. Provider reads and cache hits recheck membership, activation,
property mapping and granted credential access. Combined reports enforce one
internal authorization identity and revalidate it before return. The identity is
never serialized to MCP. Matomo additionally revalidates Marketing access and drops
both periods if access is revoked during composition.

Cache: process-local, five-minute TTL, 128 entries, maximum 512 KiB per entry;
keys bind workspace, project, website, property, credential and full query. No
persistent search-query snapshots are written. Report misses are limited to 60 per
project/minute and 60 per property/kind/minute; inspection uses 20/minute and a
1,900-request rolling daily property budget. Google's own quotas remain authoritative
across processes/instances. The gateway's existing limits continue to apply.

Rows are paged by actual byte budget. Integration bindings, sitemap nested fields,
inspection references and Matomo groups are bounded. Provider text is untrusted
content. Errors are fixed safe codes, not provider bodies, credentials or SQL details.

## Deployment / Rollback

No push, merge, production deployment, migration, credential update or external
change was performed. A future release requires explicit authorization. Existing
OAuth grants are never silently expanded; clients without `orbit:seo.read` must
reconnect and consent. Clients already granted SEO need refreshed tool discovery.
Rollback is reverting this code change or restoring the previous application image;
there is no schema change to undo. Process restart discards ephemeral caches.

## Open Risks / Follow-ups

1. Real FamilyPlan GSC reads through refreshed ChatGPT/Claude tools require a
   separately approved rollout and live acceptance. The existing ChatGPT connector
   successfully listed FamilyPlan with SEO enabled; this proves connection/project
   discovery only. Its loaded catalog did not contain the new SEO tools.
2. No saved technical-audit/recommendation store exists in the current module. Both
   tools honestly return unavailable; implementing an audit engine is not hidden
   inside a read request.
3. Existing Matomo imports cannot supply organic visitors, bounce rate, visit duration
   or entry pages. All-traffic sessions/pageviews/conversions remain separate and
   scoped to imported coverage; no new import or tracking was started.
4. Google results can omit rows and recent days. Sorting/paging covers at most the
   retrieved 1,000 rows per period; it is not a complete export. Unknown values remain
   null, never zero. Date-grouped comparison is period-totals-only, not relative-day
   alignment. URL inspection is a last-known single-URL index state.
5. Seven reproduced full-suite baseline failures remain outside this SEO change.
   The repository-wide suite is not fully green despite all focused SEO checks passing.
