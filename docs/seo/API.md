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
