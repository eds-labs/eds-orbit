# SEO AP02 local acceptance

## Scope and implementation

AP02 starts at `37838ac2`, the verified, local SEO AP01 branch tip. This is a
high-risk local change because paid jobs, scheduling and project-scoped
measurements share tenancy and spend controls. It uses Orbit's existing
fullstack SaaS stack, provider vault, SEO worker and monthly budget ledger.

| Area | Local implementation |
| --- | --- |
| Rank tracking | Configurable daily, weekly and custom-hour intervals. Tracking contexts bind the keyword, site, market, location, Google, device, depth and competitor set. Only confirmed organic positions count. The native history, comparator and notification rules distinguish measured, missing and out-of-scope evidence. |
| Competitive analysis | Active, suggested and dismissed competitors per website/market. DataForSEO offers competitor discovery, ranked terms, high-performing pages by estimated visibility, shared/exclusive terms and candidate content gaps. |
| SERP analysis | Normalized organic results, positions, types, features and density. Temporal comparisons use the common verified prefix of exact-context observations. Intent is attributed to same-market keyword strategy or retained provider evidence where present. |
| Topic grouping | Existing AP01 manual clusters and mappings, preview-only semantic and comparable-SERP grouping, and model-assisted proposals through the authorized Orbit Assistant. Explicit acceptance preserves existing manual assignments. |
| Inventory and recommendations | CMS-independent inventory joins bounded existing audit/sitemap, authorized Search Console, published CMS, manual, ranking and keyword-mapping evidence. AP02 recommendations identify weak metadata, content and linking gaps, international issues and potentially competing landing pages with qualified evidence. |
| Access and UI | Seven bilingual responsive views and 21 website-scoped REST operations. MCP and agents expose derived signals and owner-approved proposals. CMS-enriched MCP data requires separate consent, and paid amounts are restricted to SEO managers. |
| Jobs and billing | Existing AP01 job queue, vault, provider admission and ledger. Scheduled measurement uses scope-bound exact approvals and one durable request per slot. Confirmed billing survives projection errors. Failed local projections back off before retrying with the saved receipt. |
| Database | Three additive migrations and four new tenant-scoped models: `SeoRankTracking`, `SeoRankObservation`, `SeoCompetitor`, and `SeoContentPage`. Existing research rows also store local projection state. |

## Local evidence

- The AP02 real Fastify, database and worker suite verifies exact approval,
  worker revalidation after credential rotation, deduplication, own-site
  URL prefixes, sparse coverage, rank history, suggestions, scoped data
  writes and AP01/AP02 budget admission across concurrent projects.
- A derived write is deliberately failed after a synthetic paid receipt.
  The ledger settles actual cost, history reports pending processing, viewers
  cannot read spend amounts, and recovery records evidence exactly once.
  No vendor request is repeated.
- The provider contract suite covers fixed hosted endpoints, country and device
  validation, documented rates, partial results and distinction between
  observed maximum and verified contiguous depth.
- Browser tests cover the seven new views, existing SEO navigation, mobile
  sizes, exact cost confirmation, read-only behavior, competitor and inventory
  edits, and topic grouping. The approval inbox verifies cadence, geographic
  scope, outbound terms and per-measurement cost.
- The API access matrix adds exactly 21 operations, with existing decisions
  matching AP01. The RLS matrix includes every new table, real application
  roles, cross-project and cross-organization denial, and cascade behavior.
- SEO-only MCP excludes CMS facts and standalone paid datasets. The enriched
  inventory tool additionally requires CMS consent. Revoked Google access
  hides safeguarded evidence.

## Operating limits and follow-up

The provider integration covers Google and the published supported markets
and city subset documented in [provider evidence](../PROVIDERS.md). Labs
keyword gaps refer to its market index and bounded results. Missing keyword
mappings are content review candidates. The local verification uses synthetic
provider replies and a local test database.

Items for separate live acceptance include a paid authorized SERP sample
and cost receipt, an enabled schedule slot with approved terms, a renewed
MCP consent check, and one model-backed topic proposal covered by the
project's approved model policy. See [deployment and rollback](../DEPLOYMENT.md)
and [security review](../SECURITY.md). AP03 requires a separate decision.


## Verification results

| Check | Result |
| --- | --- |
| Implementation commit | `c172d47f` |
| Node | Repository pin 24.18.0 |
| Lint, import boundaries, typecheck and build | Passed |
| Focused SEO, provider, access/RLS, MCP, worker and approval tests | 309 passed across 28 suites |
| Chromium SEO browser suite | 24 passed with synthetic API fixtures |
| WebKit AP02 browser suite | 7 passed with synthetic API fixtures |
| Integrated browser smoke | An authenticated Chromium session created and reloaded a competitor and a landing page through the local Next.js proxy, Fastify API and isolated PostgreSQL. |
| Migrations and restricted grants | Applied to the isolated worktree database |
| Coolify/PVE compose conformance | Passed |

The integration run also covers the corrected AP01 budget notification.
With notifications enabled, the existing service rejected the former severity
value and rolled back the budget block. The corrected value and isolated
notification delivery now preserve the failed run and its cost status.
