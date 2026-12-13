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
