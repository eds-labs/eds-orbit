# Read-only SEO tools for MCP and Orbit agents

The SEO module contributes the same read capabilities to ChatGPT, Claude, Orbit's
assistant and configured agents. It reuses existing websites, property assignments,
Google OAuth accounts, module roles and provider services. There is no new database
migration, provider credential, paid service, import job or publishing action.

## Access and existing connections

The OAuth scope `orbit:seo.read` already exists and is reused. External clients need
`orbit:read`, `orbit:seo.read`, a granted project, the SEO module in the grant, current
project membership and `seo.read`. System availability, project SEO activation and
entitlement are checked at execution. A project ID alone grants no access.

1. After a separately authorized deployment, reconnect clients whose grants do not
   include `orbit:seo.read`. Select FamilyPlan and SEO explicitly in Orbit consent.
2. Existing grants with that scope require tool discovery refresh, not wider consent.
   Refresh/reconnect the connector if the client caches the old tool catalog.
3. Use `orbit_projects`, then `seo_websites_list` to find actual project and website IDs.
4. Owners configure Google accounts and property mappings in the application. No SEO
   tool connects accounts, changes a property, submits a sitemap or requests indexing.
5. For configured agents, grant the SEO module and select the read capabilities.
   No automatic reporting, content editing, tasks or publication are scheduled here.

Google uses `https://www.googleapis.com/auth/webmasters.readonly`. Orbit returns no
access/refresh tokens, OAuth client secrets or encrypted connection records.

## Tool catalog

| Tool | Meaning |
|---|---|
| `seo_overview` | Ungrouped search totals and optional separate imported Matomo summary |
| `seo_search_performance` | Search performance with optional grouping, filtering and comparison |
| `seo_keywords` | Query breakdown, period changes and explicit opportunity signals |
| `seo_pages` | Landing-page search performance |
| `seo_countries` | Country breakdown |
| `seo_devices` | Device breakdown |
| `seo_indexing` | Google index information for one explicitly supplied URL |
| `seo_sitemaps` | Submitted sitemap status, without submitting or changing a sitemap |
| `seo_audit` | Availability of saved technical audits |
| `seo_recommendations` | Availability of saved optimization recommendations |
| `seo_integrations_get` | Safe status of configured SEO sources |
| `seo_websites_list` | Existing discovery tool, retained for compatibility |

No saved technical-audit or recommendation repository exists in the current SEO
module. The corresponding tools return a structured unavailable result, rather than
inventing a technical audit or implying there are no issues. Keyword signals are
analytical observations from the returned rows, not saved recommendations.

## Parameters and response contract

Every MCP call takes `projectId` through Orbit's shared project adapter. The module
never trusts a client-supplied workspace ID. `websiteId` is optional only when exactly
one registered website is bound to the selected provider. Otherwise select a website
from `seo_websites_list`. `provider` defaults to `google-search-console`.

| Parameter | Contract |
|---|---|
| `startDate`, `endDate` | Both or neither; ISO date, inclusive, maximum 90 days |
| `preset` | 7, 28 or 90; default 28, ending yesterday in Pacific Time |
| `compareStartDate`, `compareEndDate` | Both or neither, maximum 90 days |
| `comparePrevious` | Previous adjacent period of the same length; mutually exclusive with explicit comparison |
| `searchType` | `web` (default), `image`, `video`, `news`, `discover`, `googleNews`; provider restrictions still apply |
| `country`, `device` | Three-letter country code; `DESKTOP`, `MOBILE`, `TABLET` |
| `query`, `page` | Exact query or URL filter; `page` is the required inspected URL for `seo_indexing` |
| `dimension` | `date`, `query`, `page`, `country`, `device`; grouping tools select their own dimension |
| `sortBy` | `clicks`, `impressions`, `ctr`, `position`, `key`, `clicksChange`, `impressionsChange`, `positionChange` |
| `sortOrder` | `asc` or `desc` (default); change sorting requires comparison |
| `limit`, `cursor` | 1–100 (default 100); reuse the returned opaque cursor with the same query |
| `includeMatomo` | Optional, default false; includes separate imported Matomo periods |

Search reports retrieve at most 1,000 grouped rows per period and expose bounded
pages from that window. Cursors bind the query, project and dataset. Changed provider
data invalidates a cursor; restart without it. A response may contain fewer rows than
`limit` to fit the MCP output budget. Sitemap pagination sorts by path. Search filters
and periods do not apply to current integration status, saved-record availability,
sitemaps or the latest URL inspection; warnings identify this difference.

Each report uses `schemaVersion: 1`, `projectId`, `report`, `provider`, `websiteId`,
`propertyId`, `period`, `comparisonPeriod`, `metrics`, `comparisonMetrics`, `rows`,
`pagination`, `freshness`, `completeness`, `warnings`, `status`, `error` and `data`.
Legacy `startDate`, `endDate`, `dimension` and `rows` remain at the top level.

`freshness.queriedAt` is request time; `fetchedAt` is the actual provider fetch time,
including on cache hits. `dataThrough` and `lastSyncedAt` remain null where there is
no provider watermark or persisted synchronization. They are not guessed from the
requested end date. Matomo has its own imported data dates and last-fetch timestamps.
`error` contains only a fixed safe code and retryability. Authorization failures stay
MCP errors instead of being presented as successfully retrieved data.

Metrics use `null` for unknown values; real provider zeros remain zeros. CTR is a
fraction. Row `change` is current minus previous: CTR changes are fraction differences,
and a negative position change means improvement. A row missing from the previous
bounded result remains unknown. Date-grouped comparisons currently provide period
totals only; individual dates are not aligned by relative day across periods. Keyword low-CTR signals use a documented heuristic:
at least 100 impressions and CTR below 0.02. They are not a causal diagnosis.

## ChatGPT and Claude examples

After discovery, replace the placeholder IDs with the returned IDs:

```json
{"name":"seo_overview","arguments":{"projectId":"PROJECT_UUID","websiteId":"WEBSITE_UUID","preset":28,"comparePrevious":true,"includeMatomo":true}}
```

```json
{"name":"seo_keywords","arguments":{"projectId":"PROJECT_UUID","websiteId":"WEBSITE_UUID","startDate":"2026-10-01","endDate":"2026-10-28","compareStartDate":"2026-09-03","compareEndDate":"2026-09-30","country":"DEU","device":"MOBILE","sortBy":"impressions","sortOrder":"desc","limit":20}}
```

```json
{"name":"seo_indexing","arguments":{"projectId":"PROJECT_UUID","websiteId":"WEBSITE_UUID","page":"https://your-assigned-property.example/page"}}
```

Natural-language prompt for ChatGPT: “For FamilyPlan, compare the last 28 days with
the preceding period. Show search totals and the queries losing clicks. Keep imported
Matomo visits separate and list missing data and coverage limits.”

Natural-language prompt for Claude: “Discover FamilyPlan's SEO website, show mobile
search performance for Germany, and inspect the exact URL I supply. Read existing
sitemap status. Do not submit anything or infer a sitewide indexing count.”

## Google data limits

Search Analytics reports finalized data (`dataState: final`). Dates follow Pacific
Time. Recent days may be absent while Google finishes processing; no fixed delay or
freshness guarantee is invented. Rows omitted for privacy or provider aggregation
must not be treated as zero. Grouped top rows do not establish site totals. Totals
are requested separately without grouping, and Google may still limit data coverage.
See the official [query contract](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
and [export limits](https://developers.google.com/webmaster-tools/v1/how-tos/all-your-data).

Google's documented search API bounds are up to 25,000 rows per response and 50,000
rows per day/search type; Orbit deliberately exposes a smaller bounded report
window. Sorting is over the returned window, not proof of a globally exhaustive
ranking. Country uses the provider's three-letter code; filters use exact equality.
Do not compare distinct search types as though their metric definitions were equal.

[URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect)
returns Google's indexed version of a specified URL. It cannot test a live URL or
provide a complete sitewide indexing inventory. The URL must belong to the assigned
property. Orbit calls only Google's fixed inspection endpoint, never the target URL.
[Sitemaps](https://developers.google.com/webmaster-tools/v1/sitemaps/list) reports
submitted sitemap records. Submission does not establish that all URLs are indexed.

Google enforces provider quotas and load budgets, including URL Inspection limits.
Consult the current [usage limits](https://developers.google.com/webmaster-tools/limits)
and the account's Cloud Console. Quota, disconnection and property-access failures
return safe error codes; tools do not expose raw provider error bodies or retry
indefinitely. Orbit applies additional bounded process-local request budgets and a
five-minute cache shared by internal and external report readers. A multi-process
installation still shares Google's upstream quota, not a distributed local quota.

## Optional Matomo data

Matomo is an optional Marketing contribution, not a dependency of SEO. It reads only
already imported project metrics and requires current access to the Marketing
module. It makes no provider request, enables no tracking, and starts no import.

Source, site, timezone and report family remain separate. VisitsSummary supplies
sessions; Actions supplies pageviews; Goals supplies conversions. Reports are not
summed across denominators. Missing days, overlaps, multiple sites or a bounded
partial read prevent presentation of a complete top-level total. Per-group values
retain coverage and freshness. Site dates retain Matomo's own reporting timezone. At most ten report groups are
returned per period, with an explicit truncation warning. Search filters are not
applied to these imported all-traffic aggregates.

Current imports do not establish organic visitors, visit duration, bounce rate or
entry-page metrics. These are null with explicit warnings. Imported all-traffic
sessions are not organic visitors and are never added to Search Console clicks.
Project Matomo sites are not asserted to correspond to the selected GSC property.

## FamilyPlan acceptance boundary

Local tests use a synthetic FamilyPlan project, fake provider responses, real local
OAuth/JSON-RPC routing and an isolated database. They prove the server contracts and
access controls, not a live Google account or real external ChatGPT/Claude session.

A read-only live preflight on 2026-11-29 confirmed that the existing ChatGPT connector
can list FamilyPlan with SEO enabled. Its loaded tool catalog did not expose the new
SEO tools. Following an authorized deployment, separately verify overview, real
GSC totals, keywords/pages, comparison, country/device, sitemap, one URL inspection,
Matomo, paging and reconnect failures through the refreshed connector. Never record
tokens or private search terms in acceptance documentation.
