# SEO AP01 local acceptance

## Scope and implementation

Risk level is high because the feature adds tenant-scoped data and billable provider execution. Acceptance is local.

AP01 starts at Orbit main `f42a92a4`. Work is on
`codex/orbit-seo-ap01`. The branch contains the [master plan](../MASTER_PLAN.md),
[architecture](../ARCHITECTURE.md), [requirement matrix](../REQUIREMENTS.json)
and [acceptance criteria](../ACCEPTANCE.json). AP02–AP04 are subsequent
packages with their own acceptance gates.

| Area | Local implementation |
| --- | --- |
| Database | Seven additive models for strategy, hierarchy, per-member favorites, measurements, research lifecycle and monthly cost admission. Two migrations add restricted-role access, forced RLS and tenant-bound relations. |
| Provider | Separate contracts for nine capabilities, with existing Google Search Console binding and DataForSEO keyword research, metrics and trends. |
| Backend | 19 project route operations for keywords, observations, clusters, favorites, imports, research, settings and budgets. |
| Worker | Durable paid research and periodic retention through existing Orbit contributions. Budget reservation serializes admission across projects. A confirmed provider price above the estimate is settled and freezes the affected project connection at that price version. |
| Frontend | SEO dashboard and grouped navigation, bilingual Research, Keyword Management, Trends and Opportunities, Provider Settings and Costs. CSV, bulk editing, per-user favorites and Studio views use Orbit's existing layout and permissions. |
| MCP and agents | Six keyword reads and six Orbit-approved proposals. Paid work uses a separate explicit scope and stores its quote. |
| Existing features | Search Console screens and SEO Intelligence jobs, audits, reports and CMS mapping keep their existing routes and authority. |

## Local evidence

- `keyword-ap01.integration.test.ts` exercises two organizations with multiple
  projects and websites using real database roles and synthetic provider
  responses. It covers connection authority and secret storage, competitive
  budget reservations, confirmed/unknown charges, stage transitions, exact
  idempotency, measurement history, GSC authorization and bounded retention.
- Provider contract tests check market input, request shape, metering and
  normalized output. Existing Google transport tests check legacy compatibility.
- MCP and approval tests cover explicit scope, exact owner decision, stale
  approval invalidation, project and website scope, output projection and
  configured agent registration.
- The API access matrix includes all 19 operations. The database RLS matrix
  includes every new table, cross-scope access and least-privilege grants.
- `apps/web/tests/seo.spec.ts` covers the new routes in Chromium, paid quote and
  adoption UI with synthetic results, responsive navigation and layouts,
  read-only viewer authority, favorites and persisted Studio saved views.
- [Security review](../SECURITY.md), [configuration and rollback](../DEPLOYMENT.md),
  and [external provider acceptance](../PROVIDERS.md) document operating limits.

## Data and external acceptance

Search Console suggestions use the viewer's currently authorized site-wide
snapshot within its existing retention window. Market-specific external
metrics and average Search Console positions remain separate. The GSC
suggestions are temporary and unavailable for paid onward transfer or
persistent adoption. The paid provider's standard terms govern customer
usage and independent distribution. Central funding, raw MCP redistribution,
Google Ads and Google Trends are outside this first adapter release.

The local acceptance uses no paid calls, production credentials or production
migrations. Live acceptance requires the owning organization and project to
authorize a customer-owned provider account and budgets, a bounded billable
sample, invoice reconciliation, and confirmation of the account's intended
data rights. Validate the paid MCP scope with the approved live client after
grant renewal. Review this package's evidence before approving AP02.

## Verification results

| Check | Result |
| --- | --- |
| Implementation commit | `8f1742cc` |
| Node | Repository pin 24.18.0 |
| Lint, import boundaries, typecheck and build | Passed |
| Focused SEO, provider, access/RLS, MCP, Studio and CSV tests | 228 passed across 22 suites |
| MCP, OAuth and approval regressions | 123 passed in the full focused gateway run. A follow-up run after the visibility proof change passed all 25 selected cases. |
| Chromium SEO browser suite | 17 passed against synthetic API fixtures |
| WebKit critical SEO browser cases | 4 passed against synthetic API fixtures |
| Integrated local browser smoke | An authenticated Chromium session created a keyword, reloaded it from PostgreSQL and saved a personal favorite through the Next.js proxy and Fastify API. |
| Local migrations and restricted grants | Applied and verified in the worktree database |
| Coolify and PVE Compose conformance | Passed |
| Post-recovery regression run | 380 passed across 25 suites, including SEO, MCP Gateway, all 30 CIMD cases and the affected AI, marketing, email and image suites. |


The full repository suite was interrupted after Docker made the local
PostgreSQL and Redis endpoints unavailable. Prisma reported P1001 on
`127.0.0.1:55432`. The targeted regression run above passed after both services
were healthy. The full suite has no completed result for this branch.

Baseline comparison used `f42a92a4`. Its three AI image label tests passed
after recovery. Its existing test database returned 16 CIMD errors while
decrypting its persisted JWKS with the active local secret. The AP01 worktree
passed all 30 CIMD cases on its own test database. The baseline key material
belongs to that test environment.
