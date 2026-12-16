# Native Analytics

This document describes the native module implemented in the local AP01/AP02 work. It does not claim production deployment, enabled tracking, completed AP02 acceptance, or a switch from Matomo. The current delivery gates and evidence are maintained in the [analytics plan](plans/orbit-analytics/README.md), [AP02](plans/orbit-analytics/AP02.md) and [validation record](plans/orbit-analytics/VALIDATION.md).

## Product and access

Analytics manages websites and apps within an Orbit project. The module is opt-in and requires the `ORBIT_ANALYTICS` feature flag, an allowed entitlement, organization availability and project activation. Existing project membership and module roles apply. `analytics.read` permits owner/editor/viewer reads; `analytics.manage` permits owner administration. A public tracking ID does not authorize report access.

The native navigation provides Dashboard, Realtime, Visitors, Countries, Devices, Pages, Entry pages, Exit pages, Events, Sources, Search engines, Referrers, Social, Campaigns, Conversions, Reports and Administration. Conversion measurements are explicitly unavailable in AP02; the navigation does not imply a goal or funnel engine. Website/app, tracking and privacy/retention screens share the same underlying site configuration.

Administration supports up to 100 sites per project. A site has a name, website/app kind, exact allowed HTTP(S) origins (at most 20), IANA timezone, consent requirement, retention period (1–730 days), and enabled state. New sites default to disabled, consent required, UTC and 90-day retention. Origins have no path, wildcard, query or fragment. A successful configuration write creates durable synchronization intent; it does not claim that collection already uses that revision.

Site responses contain `version` for optimistic edits, `serverCredentialConfigured` without credential material, and `sync` with `state`, `lastSyncedAt`, `error` and `validUntil`. `validUntil` is the next expected configuration refresh deadline, not an ingestion expiry. Operational refreshes do not increment the public edit version. Refresh is scheduled every five minutes; the expected deadline is 15 minutes. A version conflict returns HTTP 409 and requires reloading the current configuration.

## Independent capture and policy convergence

The collector, worker and analytics PostgreSQL database run independently of Core. Collection does not call the Core API, its database or its authentication service. If Core stops, the collector continues with the last confirmed site policy while its own infrastructure remains available. Stale configuration is visible in monitoring and reporting.

Core projects explicit site changes and server credential changes durably into the analytics database. Configuration and credential changes apply atomically there. Separate revocation cleanup suspends capture when Core observes withdrawn entitlements or module/organization/project deactivation. It cannot propagate a new decision during a Core outage. Treat pending disable, privacy or credential changes as pending until synchronization is confirmed. Read access through Orbit always requires current authorization, regardless of collector availability.

The browser endpoint is `POST /v1/events`; authenticated backend capture uses `POST /v1/server-events`. A collector HTTP 202 follows durable sanitized inbox commit. Worker processing is asynchronous. Network or database failure does not produce a false successful acknowledgement. Duplicate event IDs do not double count; changing a duplicate payload does not replace the original event. See the [operations runbook](../infra/analytics/OPERATIONS.md) for role separation, maintenance, monitoring, retention and restore procedures.

## Privacy and identifiers

Consent is required by default. The SDK starts without consent and must be connected to the publisher's consent decision. Optional random session and visitor identifiers require explicit consent and opt-in SDK options. They are memory-only; visitor identity does not survive a reload. Session identity rotates after inactivity. These are observed identifier counts, not a census of people or inferred cross-device identity. Cookieless events can still supply pageview/event counts while identity-dependent metrics remain unavailable.

URLs lose credentials, query strings and fragments. The SDK can restrict captured paths and campaign values to publisher allowlists. No arbitrary event properties, raw IP addresses or raw user agents are persisted. IP addresses are used only transiently for rate limiting; device/browser/OS classification uses bounded categories. Paths and event labels may still carry personal data, so publishers must configure safe values. Default minimization is not a substitute for reviewing the publisher's consent and retention policy.

Authenticated backend events may supply `geography: {"country":"DE","region":"DE-BW"}` only with explicit consent. Country must be an assigned ISO 3166-1 alpha-2 code. Optional region must have the matching country prefix and valid subdivision-code shape; the backend remains responsible for a reliable, permitted source and an actual assigned subdivision. The collector stamps trusted server provenance. Browser geography, coordinates, arbitrary location strings and raw IP fields are rejected. No geographic provider is automatically configured. Locale is never used to infer residence.

Server credentials are random site-specific secrets shown only in the issue response. Only a SHA-256 digest is persisted. Keep the secret in the publisher backend; never place it in a browser bundle. Rotation/revocation is versioned and asynchronous through the same configuration workflow. The public tracking-code response contains no server credential.

## Core HTTP API

All paths below start with `/api/projects/:projectId/analytics`. Site IDs are UUIDs, distinct from public tracking IDs. The generated [OpenAPI document](../packages/schemas/openapi.json) and [client types](../packages/api-client/src/generated.ts) register the routes; the strict query and payload contracts are defined in the [module source](../apps/api/src/modules/analytics).

| Method and suffix | Permission | Contract |
| --- | --- | --- |
| `GET /sites` | `analytics.read` | `{sites, canManage, collectorUrl}` |
| `POST /sites` | `analytics.manage` | Site configuration; HTTP 201 and public site response |
| `PATCH /sites/:siteId` | `analytics.manage` | `{version, ...changedConfiguration}`; updated public site |
| `GET /sites/:siteId/tracking-code` | `analytics.read` | Tracking ID, collector/SDK URLs, consent requirement and setup example |
| `POST /sites/:siteId/server-credential` | `analytics.manage` | `{version}`; `{site, secret}` once only |
| `DELETE /sites/:siteId/server-credential` | `analytics.manage` | `{version}`; `{site}` |
| `GET /sites/:siteId/report` | `analytics.read` | Bounded report query and result described below |
| `GET /sites/:siteId/realtime` | `analytics.read` | Last five minutes; no query parameters |

Report and realtime responses use `Cache-Control: no-store`; each route is limited to 60 requests per minute. Server credential issue is limited to 10 requests per minute and also uses `no-store`. Generic entity collection routes and exports cannot read or modify the private analytics site kind or credential digest.

### Report queries

Example, with a synthetic site ID:

```text
GET /api/projects/PROJECT_UUID/analytics/sites/SITE_UUID/report?startDate=2026-12-01&endDate=2026-12-14&dimension=page&compare=previous&limit=50&offset=0
```

- `startDate` and `endDate`: paired real `YYYY-MM-DD` dates, inclusive, ordered, at most 366 days. Omit both for the last 28 calendar days through today in the configured site's timezone. The timezone is server-controlled from site configuration.
- `compare`: `none` (default), `previous` (the immediately preceding equal calendar-day span), or `year` (same calendar dates in the previous year; February 29 clamps to February 28).
- `dimension`: `date` (default), `page`, `entry`, `exit`, `source`, `searchEngine`, `referrer`, `social`, `campaign`, `device`, `browser`, `os`, `event`, `country`, or `region`.
- `limit`: 1–200, default 100. `offset`: 0–10,000, default 0. Pagination bounds ranked rows, not metric totals. Date rows are chronological; other dimensions rank by observed counts.
- Exact-match filters: `filterPage`, `filterSource`, `filterReferrer`, `filterCampaign`, `filterDevice`, `filterBrowser`, `filterOs`, `filterEvent`, `filterCountry`, `filterRegion`, `filterSearchEngine`, `filterSocial`. Page filters require a sanitized HTTP(S) URL with no credentials, query or fragment. Other labels are bounded and reject control characters; device/browser/OS filters use the collector's bounded categories.

Unknown parameters, client-supplied tenant controls, malformed dates and invalid bounds are rejected. Filters are combined and apply to the requested range; acquisition fields follow first-observed session attribution where a session ID exists, otherwise the event's own attribution. Search-engine and social dimensions classify referrer/campaign evidence, not search keywords or search-console impressions.

### Result and metric semantics

Results include `site`, `metrics`, `rows`, `totalRows`, `source: "orbit-native"`, `metricDefinition: "orbit-native-v1"`, `period`, `dataThrough` and `quality`. Comparison results include their own dates, metrics, quality and data watermark. The period provides an inclusive start instant and exclusive end instant, plus timezone; calendar reports also retain the requested dates. Local calendar boundaries account for daylight-saving changes. Realtime returns its actual five-minute UTC interval.

| Metric | Definition |
| --- | --- |
| `pageviews` | Deduplicated captured events of type `pageview` |
| `events` | Deduplicated non-page interactions: custom `event` and automatic `outbound` observations |
| `sessions` / `visitors` | Distinct explicit IDs across the entire filtered range, never summed daily uniques; `null` when empty or identifiers are incomplete |
| `identifiedSessions` / `identifiedVisitors` | Counts of the identified subset; not estimates for missing identities |
| `averageDurationSeconds` | Mean first-to-last observed event span for identified sessions touching the filtered range, using retained session observations; not dwell-time estimation |
| `bounceRate` | Fraction 0–1 of identified sessions with a pageview whose retained observations consist of exactly one pageview and no other event |
| Entry / exit rows | First / last observed pageview of the identified session; custom event URLs do not define page entry/exit |
| `conversions` | `null` in AP02; goal, conversion and funnel logic is a later gate |

Session metrics depend on retained observations and can change with late events or retention. Browser memory-only IDs do not establish persistent people counts. A singleton session has an observed zero-second span; this is not evidence that the person spent zero seconds on the page.

Rows contain dimension key/label, pageviews, events and nullable session/visitor counts. Source/campaign/referrer attribution uses the first retained session event when a reliable session ID is available. Country/region reports retain unknown groups alongside known observations. If no geographic facts exist, rows are unavailable with `GEOGRAPHY_UNAVAILABLE`, not fabricated geographic zeroes.

`dataThrough` is the latest received timestamp among matching processed observations, not proof that every event through that instant was captured. `quality.status` is `empty`, `partial` or `observed`; `observed` deliberately does not assert complete traffic coverage. `quality.reasons` describes absent identities, pending/quarantined processing, delayed aggregate materialization, retention limits, stale configuration, disabled capture, open periods or geographic gaps. Observation coverage is inherently unknown; conversion unavailability is explicit. `missingDays` lists dates with no site observations, not confirmed zero-traffic days. Coverage counts include total events and events with session, visitor, country and region information.

A numeric zero for observed pageviews/events, an unavailable `null`, an empty result and a processing/configuration error are separate states. Clients must preserve these distinctions. A report query failure returns a safe HTTP 503; it must not be rendered as zero traffic. HTTP 409 indicates missing or changed configuration convergence; HTTP 403/404 reflect authorization or unavailable site/module scope.

## Reporting credentials and authorization

Core uses `ANALYTICS_PROVISION_DATABASE_URL` only for configuration convergence and `ANALYTICS_REPORT_DATABASE_URL` for reporting. Reporting has no fallback to a more privileged credential. Both point to the independent analytics database; leave them unset when the optional module is unused. Public setup URLs are `ANALYTICS_PUBLIC_COLLECTOR_URL` and `ANALYTICS_PUBLIC_SDK_URL`.

Every report first checks current Core membership, narrowed module role, entitlement, module availability and the Core site's workspace/project binding. It then verifies the independently provisioned site's identifiers, configuration revision and timezone. Analytics SQL uses the separate report role, scoped FORCE RLS and a read-only repeatable-read transaction. After querying, Core checks authorization and desired configuration again before releasing facts. Revoked authority or a concurrent site change therefore does not release a previously authorized stale result.

The database role is a trusted service credential, not an end-user credential: its holder can establish a transaction scope. Store it only on Core, apply least privilege and never expose it to browsers, SDKs or external clients. Collector and worker use separate roles and do not receive Core database credentials.

## Studio and dashboard integration

The registered `analytics.report` table uses stable `label`, `pageviews`, `sessions`, `visitors`, `events` and `conversions` columns with standard/personal Studio layouts. Unavailable metrics remain unavailable in customized layouts. Runtime access follows the analytics module permission; customization cannot grant access to data or bypass site authorization.

The `analytics.overview` dashboard and optional Orbit Home widgets cover visitors/sessions, pageviews, trend, active visitors, duration, bounce, pages, sources, countries, devices and conversions. Widgets use the same authorized report API and current site selector. Stable widget IDs begin with `analytics.`. Configuration supports per-instance site IDs, dashboard/own filters, 1/7/28/90-day or custom ranges and supported refresh intervals. The active widget uses the five-minute realtime interval. Saved layouts remain governed by the shared Studio versioned contract and standard fallback. See [Orbit Studio](ORBIT_STUDIO.md).

## Evidence and boundaries

- [Management integration tests](../apps/api/src/modules/analytics/management.integration.test.ts): versioned administration, role/tenant isolation, private kinds, configuration synchronization and revocation behavior.
- [Report API integration tests](../apps/api/src/modules/analytics/reports.integration.test.ts): current rights before/after reads, cross-site negatives, module gates, query bounds, nullable responses, realtime windows and Studio runtime gates. The analytics adapter is mocked here; these tests do not establish metric mathematics.
- [Report query tests](../apps/api/src/modules/analytics/report-contract.test.ts) and [report credential tests](../apps/api/src/modules/analytics/report-store.test.ts): strict inputs, local calendar defaults and no privilege fallback.
- [SQL reporting fixtures](../packages/analytics-store/src/reporting.integration.test.ts): independent database metric, calendar, identity, replay and reporting behavior; consult the delivery validation record for executed results.
- [Store contract](../packages/analytics-store/README.md), [architecture](plans/orbit-analytics/ARCHITECTURE.md) and [operations](../infra/analytics/OPERATIONS.md): durable capture, separate roles, maintenance and recovery.

AP03 goals/conversions/funnels/MCP and AP04 provider/import/comparison work are separate delivery gates. Existing Matomo capture/imports remain unchanged by merely installing this native module. No seven-day provider parity, production consent rollout or live geographic provider activation is claimed here.
