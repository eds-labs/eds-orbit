# SEO Keyword Intelligence API

Authenticated project routes use
`/api/projects/:projectId/seo/websites/:websiteId/keyword-intelligence`.
Path identifiers are UUIDs. The existing SEO activation, license and role gates
apply. API responses use the platform's error envelope.

| Method and suffix | Behavior |
| --- | --- |
| GET `/keywords`, `/keywords/:id`, `/trends` | Read paginated strategy and opportunities. Details include up to 40 observations and retained matching Search Console context. |
| POST `/keywords`, PATCH `/keywords/:id`, PATCH `/keywords` | Create, update strategy, or atomically apply a patch to up to 100 IDs. Patch preserves omitted fields. |
| GET, POST `/clusters` | List or save website-local clusters. Set the parent to null to move a cluster to the root. |
| POST `/import` | Import up to 100 structured CSV-derived strategy rows, preserving existing identities. |
| GET `/favorites`, PUT `/favorites/:id` | Read your favorites or set one favorite for the authenticated viewer. |
| POST `/research/estimate` | Quote an external request and return its price and binding, with zero estimated cost for a local Search Console suggestion read. |
| GET `/research` | List saved keyword research runs for the selected website with offset pagination, latest first. Includes the saved input label, status and retained result availability. |
| POST `/research` | Queue approved paid work, or return temporary Search Console suggestions inline. |
| GET `/research/:id`, POST `/research/:id/adopt` | Read the run or copy selected external observations into the strategy library. |
| GET `/providers`, PUT `/providers/dataforseo` | Inspect capabilities and manage the project's customer-owned DataForSEO connection. |
| GET `/costs`, PUT `/costs/budget` | Read site usage with its applicable monthly limits, or set a limit. The organization budget requires an organization owner. |

Lists accept `query`, `stage`, `clusterId`, `status`, `favorite`, `sort`,
`direction`, `limit` and `offset` when applicable. Strategy stages are
`discovered`, `selected` and `tracked`. Exact research fields are `capability`,
ISO country, language, result limit and the source. The source discriminant
accepts manual seeds, a domain, a public HTTPS page, or Search Console. External
confirmation requires the approved estimate, quote binding and a UUID
idempotency key. A successful response may represent an existing run. Poll its
ID for the result, with `uncertain` treated as a terminal status that may have
incurred a charge.

History includes previously saved runs from both Orbit and MCP. Open a run in
Keyword Research with `?website=<websiteId>&research=<researchId>`, then use
the existing adoption action to copy selected terms into the keyword strategy.
History, detail and adoption use retained data and incur no provider calls.

Writes and paid-source reads require SEO management. Normal keyword list,
detail, trends and favorites use SEO read access. Provider and budget settings
are restricted to managers. External usage uses USD micros and UTC months.

CSV export contains strategy fields, excluding provider observations. The
browser exports up to 5,000 filtered records and submits import writes in
batches of up to 100. Named views and durable table layouts reuse the Orbit
Studio table feature flag.

## AP02 Competitive Intelligence

The website-scoped base is
`/api/projects/:projectId/seo/websites/:websiteId/competitive-intelligence`.

| Method and suffix | Behavior |
| --- | --- |
| GET `/markets` | Read the adapter's country, language and supported city identifiers. |
| GET and POST `/tracking` | Page through tracking configurations or save terms for an active keyword in the tracked phase. Enabling recurring spend requires an exact quote. |
| POST `/tracking/estimate`, GET `/tracking/:id/estimate` | Quote proposed tracking terms or one run of a saved configuration. Includes the public source inputs and exact binding. |
| PATCH `/tracking/:id`, POST `/tracking/:id/run` | Pause, resume unchanged owner-authorized terms, or separately approve a single run. |
| GET `/rank-history`, GET `/rank-summary` | Read measured positions, observed dates, competitor comparisons and cumulative Top 3/10/20/100 coverage. History can filter by tracking ID, competitor ID or observed URL. |
| GET and POST `/competitors` | List competitors by market and status, save a competitor or decide whether to activate or dismiss a suggestion. |
| POST `/research/estimate`, GET and POST `/research`, GET `/research/:id` | Quote, request and read SERP or competitor work. Confirmed snapshots and comparable change evidence are available in the website scope. |
| GET `/inventory`, GET `/inventory/detail`, PUT `/inventory/manual` | Read inventory and dated rank evidence by website URL or manage a manual inventory source. |
| GET `/clusters/suggestions`, POST `/clusters/suggestions/apply` | Inspect bounded topic evidence and explicitly apply a current suggestion to an existing cluster. |
| GET `/recommendations` | Read AP02 on-page recommendation evidence using authorized available sources. |

Research requests include a capability and source input. Confirm paid work
using the quoted ceiling, exact binding and a UUID idempotency key. A rank
tracking configuration binds the keyword, site, market, location, Google
search, device, depth, competitor set, interval and maximum per request.
Changing the terms requires approval. Current authorization and the existing
monthly budgets apply at execution. Each market's published provider coverage
determines valid languages and locations.

Positions use the advertised organic ordering of the measured results. An
unseen position is null. A null result is only evidence that the site missed
a given threshold when the observed contiguous coverage reaches it. The
actual rank URL must be within the configured own website URL prefix.

## AP03 — Strategy and Automation

Project-level endpoints are rooted at `/api/projects/:projectId/seo/strategy`.
List routes accept an optional `websiteId`; a site's list also includes
project-wide goals. The dashboard takes a website and a 7-, 28- or 90-day
window. Responses expose missing readings as null and include source coverage.
When only some daily Search Console rows are available, the organic performance
widget returns totals for the imported days with `status: "limited"` and
`coverage.importedDays` / `coverage.expectedDays`. Automated strategy reports
require complete coverage for totals.

| Path suffix | Methods | Access and result |
| --- | --- | --- |
| `/goals` | GET, POST | List definitions or create a scoped goal. |
| `/goals/:id` | GET, PATCH | Read current evidence and progress, or edit the target, date, responsible member or status. |
| `/measures` | GET, POST | List or record an optimization, optionally linked to a saved recommendation. |
| `/measures/:id` | GET, PATCH | Read recorded milestones, or add implementation status, responsible member or authorized task link. |
| `/measures/:id/task-proposal` | POST | Return the pending Work approval, or the existing linked task. |
| `/measures/:id/assessments` | POST | Store an observed before-and-after measurement. |
| `/automations` | GET, PUT | List or configure website-specific strategy schedules. |
| `/reports` | GET | Read generated reports and signals from shared retained evidence. |
| `/dashboard` | GET | Read the twelve Studio widget values with quality, source, units and timestamps. |

Use `seo.read` to read and `seo.manage` to write. The goal detail measures
progress on demand. A measured rank progresses toward a smaller number.
Rates and visibility are represented as percentages in goals and assessments.
The comparison evaluates equally long, disjoint windows before and after the
implementation date in the source timezone. It preserves independent
readings even when the delta cannot be calculated. Historic provider values
require current access to the same source. Conversion assessments show
site-level attribution.
Work task creation and CMS publishing use their existing approval flows.

Website-level endpoints use `/api/projects/:projectId/seo/websites/:websiteId`.
Under `/strategy/content`, GET `/opportunities` and `/briefs` list candidates
and briefs. GET `/briefs/:briefId` and `/briefs/:briefId/revisions/:version`
retrieve current and historical documents. POST `/briefs` creates a brief,
POST `/briefs/:briefId/revisions` appends a version, and PATCH
`/briefs/:briefId/plan` schedules editorial review. GET `/cms/targets`
resolves optional CMS targets. POST `/briefs/:briefId/cms` requests an exact
CMS draft, revision or metadata handoff.

GET `/analytics` reads Search Console totals, imported organic visits and
mapped conversions with separate dates and coverage. GET and POST
`/analytics/goals` read available destinations and save a mapping. DELETE
`/analytics/goals/:mappingId` archives the mapping.

## AP04 — Backlinks, AI search and capability tiers

GET `/api/projects/:projectId/seo/entitlements` exposes the project's
effective SEO capability group and applicable limits. The following endpoints
are below `/api/projects/:projectId/seo/websites/:websiteId` and use Advanced
access. Owner actions require `seo.manage`.

| Path | Methods | Purpose |
| --- | --- | --- |
| `/backlinks` | GET | Retained evidence by mode, link state and optional active competitor. |
| `/geo/platforms` | GET | Supported and unavailable platforms, methods, locales and documentation. |
| `/geo/prompts` | GET, POST | List or add a saved question, grouping, tracked entities and cluster. |
| `/geo/prompts/:id` | PUT | Update or archive a question using its current version. |
| `/geo/prompts/:id/history` | GET | Read bounded observed samples and their comparable groups. |
| `/advanced/estimate` | POST | Canonical request review and exact cost ceiling. |
| `/advanced/research` | GET, POST | Read status or submit an explicitly confirmed bound quote. |
| `/advanced/research/:id` | GET | Read the status and validated, retained normalized result. |
| `/advanced/insights` | GET | Source-linked review candidates and their existing measure association. |
| `/advanced/insights/:insightId/brief-template` | GET | Prepare an editable versioned brief using the existing pipeline. |
| `/advanced/insights/:insightId/measure` | POST | Idempotently create or retrieve the existing SEO measure. |

An advanced request selects `backlinkIntelligence` or `aiSearchVisibility`
with its typed request inside `input`. Submission adds
`approvedEstimateMicros`, `quoteBinding` and a UUID `idempotencyKey`.
Research rows hold normalized provider evidence and actual receipt costs.
Viewer responses omit cost amounts. The witness methods and estimate remain
reviewable even when a provider fails to return complete evidence.

The existing goal and assessment APIs also accept `referring_domains` and
`ai_citation_share`. Website goals on citations and citation assessments
identify the scoped `geoPromptId`. They preserve sample counts and separately
report unavailable or limited evidence.
