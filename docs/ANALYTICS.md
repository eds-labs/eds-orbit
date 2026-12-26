# Native Analytics

This document describes the native module implemented in the local AP01/AP02 work. It does not claim production deployment, enabled tracking, completed AP02 acceptance, or a switch from Matomo. The current delivery gates and evidence are maintained in the [analytics plan](plans/orbit-analytics/README.md), [AP02](plans/orbit-analytics/AP02.md) and [validation record](plans/orbit-analytics/VALIDATION.md).

## Product and access

Analytics manages websites and apps within an Orbit project. The module is opt-in and requires the `ORBIT_ANALYTICS` feature flag, an allowed entitlement, organization availability and project activation. Existing project membership and module roles apply. `analytics.read` permits owner/editor/viewer reads; `analytics.manage` permits owner administration. A public tracking ID does not authorize report access.

The native navigation provides Dashboard, Realtime, Visitors, Countries, Devices, Pages, Entry pages, Exit pages, Events, Sources, Search engines, Referrers, Social, Campaigns, Conversions, Reports and Administration. The conversion view provides versioned goals and funnel reports. The business-conversion follow-up adds the optional v2 reporting contract described below. Website/app, tracking and privacy/retention screens share the same underlying site configuration.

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

## Browser visitor and session quality (v2)

Requests to `/report` and `/realtime` accept the optional `metricDefinition=orbit-native-v2` parameter. The default remains `orbit-native-v1`. v2 uses explicitly marked browser observations only. v1 remains available for retained history. v2 comparisons use the same definition for both periods, and legacy observations in a v2 range are flagged. The selection is available in the native dashboard, reports and realtime. Traffic and conversion definitions can be selected independently. Provider selection retains its established contract.

A publisher can enable SDK v2 capture independently of optional browser recognition. The recognition option requires a fresh, readable publisher consent, plus the publisher’s existing statistics and Orbit capture consent. Random browser identifiers are kept in one origin-local IndexedDB record per tracking site. Visitor recognition expires 30 days after creation. Session activity resets after 30 minutes of inactivity. Tabs use a shared transaction. With eligible capture and unavailable recognition, events carry no identity. A revoked or unreadable capture grant blocks new collection, and the SDK discards pending observations from the previous consent generation. Identifiers for v2 are scoped to workspace, project, site and exact validated browser origin before durable storage. The payload retains neither the client values directly nor the publisher’s consent token.

v2 reports resolve sessions over all retained v2 observations of the selected sessions. The selected event period is half-open and uses the configured timezone. A session represented in multiple days counts once in the full interval. Earliest event time determines acquisition; the session sequence settles equal timestamps. A late observation may correct the source, entry or exit and observed duration. Event-only sessions count as sessions, with no entry or exit page. Bounce rate includes only sessions with at least one pageview and counts a bounce when the sole observed event was a pageview.

| Additional field | v2 definition |
| --- | --- |
| `pageviewsPerSession` | Selected pageviews divided by selected sessions with complete session identity coverage. A zero denominator yields `null`. |
| `sessionsWithPageviews` | Selected sessions with at least one retained pageview. |
| `eventOnlySessions` | Selected sessions with retained events and no retained pageview. |
| `averageLastPageDwellSeconds` | `null`. The engine measures the observed span between session events. It has no measurement of the time spent after the last observation on a page. |

Incomplete or conflicting identity makes the affected totals unavailable. `identifiedSessions` and `identifiedVisitors` report the usable identified subset. Event counts remain available. `OBSERVATION_COVERAGE_UNKNOWN` also applies to v2.

The independent database stores the optional marker and sequence in the existing sanitized JSONB payload. This change uses the existing retention, scope and indexes and requires no schema migration or historical rewrite. Deploy a v2-compatible collector and worker before enabling a v2 publisher. [Operations and rollback](../infra/analytics/OPERATIONS.md#v2-browser-capture-rollout).

## Confirmed business conversions

A website or app can create independent, versioned goals. A micro goal measures an interaction. A macro goal matches a typed outcome attested by that site's authenticated backend integration. Existing goal revisions remain legacy. Editing the classification or match creates a new revision and applies forward from its effective time. Provision and synchronize the intended goal revisions before enabling a sender. An otherwise accepted outcome without a matching goal is retained as a raw observation, is excluded from reported outcomes and produces the worker warning `ANALYTICS_BUSINESS_GOAL_UNMAPPED`.

| Goal classification | Evidence |
| --- | --- |
| `micro` | Allowlisted page, outbound link or event rule |
| `macro` | Exact typed business outcome from the authenticated v2 server path |
| `legacy` | Existing goal semantics with original evidence and revision |

### Server capture

Send `POST /v1/server-events` with the site's credential in `Authorization: Bearer …`. The v2 envelope requires `businessVersion: 2`, `consent: true`, `consentPurpose: "business-conversion-v2"`, the site's `trackingId` and an `events` array. Use the business operation's verified completion timestamp. The authenticated sender enforces permitted use and current consent. Use an allowlisted URL. Orbit persists its origin root. Keep customer, family, invoice and provider identifiers out of payloads. Derive a stable opaque event ID and a stable opaque `conversion.key` from the business outcome at the publisher. A consistent replay returns HTTP 202 and increments `duplicates`. Conflicting immutable evidence returns HTTP 409 `ANALYTICS_BUSINESS_CONFLICT` and rolls back that request's batch.

The event uses `type: "event"` and one of `registration_completed`, `order_completed`, `payment_completed` or `subscription_activated` in `name`. A payment requires a positive integer `amountMinor` and an uppercase supported currency. An order may carry a value using the same paired fields. Registration and subscription activation carry no monetary value. Gross paid amount and order value are reported separately. Values sum within each currency in exact minor units. Existing unversioned delivery and historical facts retain their original semantics.

A publisher can optionally obtain a receipt for a consented, identified AP01 v2 observation and submit `browserContext: {eventId, origin, boundAt}` from its server. The collector and worker verify scope, exact origin, eligibility, time bounds and the retained observation. Assignment inherits the existing AP01 session acquisition. Outcomes without usable evidence stay unattributed. Visitors, sessions and campaigns come from existing AP01 observations. The outcome timestamp governs outcome counts even when attribution points to an earlier session. Details and limits are in the [collector contract](../apps/analytics-collector/README.md).

### Reports and consumers

Use `GET /sites/:siteId/conversions?conversionDefinition=orbit-conversions-v2` or the matching MCP read. Optional `conversionClass`, `conversionSource`, `outcomeKind`, `goalId` and `goalRevision` narrow the result. `conversionSource` accepts `browser_observed`, `server_observed` and `server_confirmed`. The legacy shape and defaults remain available. Comparison uses the same version and selectors on both periods.

- `conversionBreakdown` distinguishes deduplicated outcomes from goal matches. The same outcome can match multiple configured goals. Category breakdowns preserve the exact scope of the immutable goal category and class.
- The macro session rate divides eligible AP01 sessions with at least one linked confirmed outcome in the selected cohort by all eligible AP01 sessions in that cohort. Empty or unavailable denominators return null. Unattributed and outside-cohort confirmed outcomes remain visible separately. Micro interactions have their own rates and counts.
- `grossPaidByCurrency` and `orderValueByCurrency` carry the exact amount as a decimal string in minor units together with its exponent. Currency labels accompany totals throughout the UI, API and MCP.
- A Matomo comparison requires explicit equivalent goal semantics, scope, revision and period. The current parallel provider configuration is retained. Cost per conversion and ROAS require trustworthy matching cost evidence. Unavailable costs and ratios remain null.

## Data quality and provider comparison

Use the [AP03 contract](plans/orbit-analytics/AP03_DATA_QUALITY_COMPARISON.md) for site-level collection evidence, test sites, saved Matomo datasets and metric-specific comparisons.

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

AP03 goals/conversions/funnels/provider integrations and [MCP reads](ANALYTICS_MCP.md) are locally accepted. AP04 import/comparison remains the next delivery gate. Existing Matomo capture/imports remain unchanged by merely installing this native module. No seven-day provider parity, production consent rollout or live geographic provider activation is claimed here.

## AP03 provider and consumer integrations

The AP03 changes below are implemented locally. Local acceptance is recorded in [validation](plans/orbit-analytics/VALIDATION.md); it does not claim a production provider switch. Existing Matomo imports, schedules and deep links remain available. No request in these consumer routes imports Matomo data or calls an external provider.

### Discriminated bindings and SEO migration

The shared website-analytics contract accepts exactly one of:

```json
{"provider":"native","siteId":"NATIVE_SITE_UUID"}
```

```json
{"provider":"matomo","connectionId":"REAL_CONNECTION_UUID","siteId":"17"}
```

The native site ID is an existing project-scoped native site, not a tracking ID. Native bindings cannot carry a connection ID. Matomo site IDs are positive numeric strings and require the actual verified, granted connection. Result provenance uses `source: "orbit-native"` for native facts and `source: "matomo"` for imported facts. The binding discriminator and fact provenance are intentionally separate fields.

SEO's existing `PATCH /api/projects/:projectId/seo/websites/:websiteId/intelligence/settings` accepts `analytics: binding | null` under the existing `seo.manage` permission. Reads validate the configured provider's current rights independently of SEO rights. The legacy `matomo: {connectionId,siteId:number}` setting remains compatible. A non-null `analytics` binding takes precedence; clearing both `analytics` and `matomo` unconfigures analytics rather than reactivating a preserved legacy fallback. This code makes owner selection possible; it does not change any live site's provider.

The additive migration `202612160001_native_analytics_goal_bindings` makes `SeoConversionGoalMapping.connectionId` nullable. A database CHECK preserves real non-null Matomo connection identities and requires null connection plus a UUID site for native identities. Existing Matomo uniqueness remains; an additional partial unique index makes native identities null-safe. Mapping writes serialize and update the existing identity instead of creating duplicates. A native external goal ID is `goalUuid:revision`, so changing goal semantics does not silently reinterpret an existing SEO mapping. No existing Matomo mapping is rewritten to a native goal.

Existing SEO organic analytics and goal-catalog/mapping routes consume the selected provider through the shared contribution registry. Native organic visits, entry pages and conversions use first-observed session acquisition classified as `organic_search`; a custom event URL does not become an entry page. Goal conversion rates use the engine's reliable session denominator and remain unavailable when identity is incomplete. Search Console clicks/impressions retain their own source, timezone, coverage and access checks. DataForSEO research remains optional and does not become measured visits or person attribution. SEO output includes the provider, metric definition, data watermark, coverage, state and warnings; missing native observations remain unavailable or partial.

### Consumer REST reads

These routes require both their owning module's current access and the selected analytics provider's current access:

| Route suffix after `/api/projects/:projectId` | Consumer permission |
| --- | --- |
| `/marketing/website-analytics` | Marketing project read with module role/availability checks |
| `/social/website-analytics` | `social.analytics.read` |
| `/ads/website-analytics` | `ads.analytics.read`; project viewers are denied |
| `/cms/articles/:articleId/analytics` | `cms.read`; `articleId` is the CMS entry UUID |

All are GET, limited to 30 requests per minute, with `Cache-Control: no-store`. They accept `provider`, `siteId`, optional Matomo `connectionId`, required paired `startDate`/`endDate` (inclusive, at most 366 days), optional exact `campaign`, optional sanitized exact `page`, and `dimension` (`date`, `page`, `entry`, `source`, `campaign`, `event`; default `campaign`). Native campaign attribution comes from explicit allowlisted campaign observations, with first-observed session attribution where an identifier exists. Social website visitors remain distinct from publication impressions/reach/engagement.

CMS forbids a client-supplied `page`. It derives the URL from a scoped live publication, its published revision and the active CMS site's route rules. Optional `cmsSiteId` selects a published site; multiple eligible sites without selection return `CMS_ANALYTICS_SITE_REQUIRED` (409). A draft, withdrawn publication or foreign entry cannot supply an arbitrary URL. CMS defaults to a source breakdown when no dimension is supplied, and rechecks publication identity after reading analytics. Its response adds `article: {id,cmsSiteId,url}`.

The common result contains:

- `binding`, `source`, `metricDefinition`, `period: {startDate,endDate,timezone,...}`, and nullable `dataThrough`.
- `quality: {status,reasons,missingDays}`; status is `empty`, `partial`, `observed` or `unavailable`. Reasons preserve engine and provider limitations.
- `metrics: {pageviews,sessions,visitors,conversions,convertedSessions,revenue}`. Counts are nullable when unsupported. Revenue is `null` or a list of `{currency,revenueMicros}`; native currency-specific minor units are converted only when the resulting integer is safe. Pending, unvalued or currency-mismatched conversions cannot masquerade as fully measured revenue.
- `rows: [{key,label,pageviews,sessions,visitors,events}]`, bounded to 200 rows.

Matomo consumers read bounded imported aggregate records with the same connection/site and exact calendar range. They never add page-level session counts into a fabricated site total, mix report denominators, or sum daily unique visitors into range uniques. Missing observations, incompatible timezone/report identities and row limits remain explicit. Unsupported dimensions have no invented breakdown. Imported currency provenance remains operator-supplied, so this adapter does not expose it as verified attribution revenue for ROAS.

### Ads cost boundary and domain extension contract

The current Ads module has account linking/health data but no measured campaign/day spend ingestion. Its website-analytics response therefore adds:

```json
{"performance":{"costMicros":null,"currency":null,"cpcMicros":null,"cpaMicros":null,"roas":null,"reasons":["COST_DATA_UNAVAILABLE"]}}
```

Account lifetime spend is not used as period campaign spend. The exported `CampaignCostFact` and tested `campaignPerformance` join require exact workspace, project, campaign, calendar interval and timezone, measured complete cost, valid integer amounts and a source/data watermark. CPC requires measured positive clicks; CPA requires a positive measured conversion denominator and eligible analytics coverage. ROAS additionally requires exactly matching revenue currency, reliable revenue and positive cost. Mismatched currencies are never converted or added; absent data remains `null`. The contract prepares integration with a future real Ads cost source and does not claim that such ingestion exists today.

The shared `analyticsBusinessEvent` schema defines future domain event vocabulary for `lead_created`, `registration`, `order_created`, `payment_completed`, `subscription` and `cart_abandoned`, with event identity/time, goal identity/revision and optional paired amount in minor units/currency. It is an extension contract, not an installed CRM/ERP/Commerce workflow or an alternative collector wire protocol. Each owning domain must explicitly decide when an event is factual, bind it to a configured goal and use the authenticated server capture path. No order, payment or abandonment is inferred from a page visit.

### Authority and transaction boundaries

The platform registry resolves module-owned providers; platform code does not import Analytics or Marketing implementations. Provider availability does not grant access to Marketing, Social, Ads, CMS or SEO. Generic consumer reads perform short Core authority checks, release the Core project transaction, execute the independent native report, then recheck provider and consumer rights. Native report reads use the common before/after membership, entitlement and site-revision guard.

SEO's native catalog reads its desired Core configuration using the caller's existing transaction; it never reacquires the same project advisory lock. HTTP outcome reads use a scoped read transaction without the project mutation lock while reading the independent database. Native organic facts validate the provisioned tenant/site/tracking/configuration binding and current authorization before and after the database read, then SEO checks that the selected binding is still current. Changed configuration returns a pending/change conflict; revoked or replaced authority withholds facts. Matomo continues to validate its verified connection, grants and connection revision before and after imported reads. CMS independently rechecks its publication URL/revision identity.

Local evidence is covered by [provider contract/arithmetic tests](../apps/api/src/platform/analytics/providers.test.ts), [provider/consumer integration tests](../apps/api/src/platform/analytics/providers.integration.test.ts), and the existing [SEO organic integration suite](../apps/api/src/modules/seo/strategy-analytics.integration.test.ts). The new integration suite uses actual Core SQL and native adapters with a synthetic independent-store adapter; it proves authorization and orchestration, not native conversion SQL arithmetic. Independent engine fixtures remain the evidence for conversion mathematics and replay. No external provider request or live configuration switch is part of these tests.

## AP04 historical Matomo transfer

Native history imports transfer existing, authorized Matomo aggregate records from Core into the separate analytics database. They do not reconstruct visits or raw events, call a provider, switch a site's primary provider, or merge Matomo aggregates into native event metrics. The Marketing module contributes the source adapter through the platform registry; Analytics does not import Marketing implementation code. Missing source history must first be obtained through the existing protected Matomo backfill flow. This local implementation does not execute that backfill against any live account.

All routes below are relative to `/api/projects/:projectId/analytics/sites/:siteId`, carry `Cache-Control: no-store`, and are limited to 20 requests per minute. Reads require current native Analytics access and current access to the verified Matomo connection/site. Preview, creation, source discovery and retry additionally require `analytics.manage`.

| Method and suffix | Contract |
| --- | --- |
| `GET /imports/sources` | Available verified source bindings, source revision, observed timezones, goal IDs and warnings. |
| `POST /imports/preview` | Explicit `connectionId`, numeric-string `matomoSiteId`, `timezone`, inclusive `startDate`/`endDate`, optional `reports` and `goalMappings`. Returns a configuration fingerprint, source/target identities, available row count, first-page row count and missing daily summary dates. No independent-database write occurs. |
| `POST /imports` | Preview input plus its `fingerprint`; returns HTTP 202 and the durable import run. Stale source/target/mapping configuration requires a fresh preview. |
| `GET /imports` | `{imports,canManage}`; up to 100 recent, currently authorized runs for the target. |
| `GET /imports/:importId` | One run's safe status, immutable specification and counters. |
| `POST /imports/:importId/retry` | `{version}` for a failed run with unchanged source/target binding. Conflicting edit versions, other active runs and terminal successful/partial runs are rejected. |
| `GET /history` | Required Core `importId`, `startDate`, `endDate`; optional `report`, `reportMethod`, `limit` (1–200) and `offset` (0–100000). Returns distinct imported history with provenance and quality. |

Ranges contain at most 366 calendar days. Reports are `daily`, `page`, `source`, `campaign` and `conversion`; defaults include all five. At most 50 explicit goal mappings pair `{externalGoalId,nativeGoalId,nativeGoalRevision}`. Both the source goal and target revision must exist. Historical mappings retain their original revision; a definition change cannot silently reinterpret an existing source correction. Source connection identity is a real UUID; source site identity is the actual Matomo numeric site ID.

A run exposes `id`, optimistic edit `version`, `siteId`, `status`, `spec`, `progress`, safe `error`, timestamps and `canRetry`. Status is `queued`, `running`, `retry_scheduled`, `completed`, `partial` or `failed`. Progress includes checkpoint, processed/applied/unchanged/stale row counts and the source count observed at the latest page. A Core run ID differs from `spec.id`, the independent-store import ID. Preview and progress counts describe observed stored facts, not a consistent snapshot of a changing external provider; a new run reconciles later corrections.

Each worker step stages at most 200 sanitized rows and an immutable batch ID in a private Core entity before crossing the database boundary. A transaction writes the enqueue outbox and run intent together. After a lost acknowledgement, the worker replays the exact staged batch, including source revisions and timestamps. The independent database atomically persists rows and advances its checkpoint. Original Core metric versions become monotonic correction versions; identical retries do not duplicate records, older revisions cannot overwrite newer corrections, and changed content under an identical revision fails. Removed source rows carry explicit tombstones; a later source revision can restore visibility. URL labels lose credentials, queries and fragments. No raw provider error, credential or staged row payload is included in public run status.

`ANALYTICS_IMPORT_DATABASE_URL` is mandatory for worker transfer and must use the dedicated `orbit_analytics_import` role. It never falls back to ingestion, provisioning or reporting credentials. History reads use `ANALYTICS_REPORT_DATABASE_URL`. The independent store enforces tenant RLS, target configuration version, suspension and mapped-goal revision constraints; a deliberately disabled target can receive historical imports. Import processing uses the initiating user's current authority, not the worker's owner role. Source/target rights and revisions are checked before and after independent I/O, with no Core project transaction held across that I/O. Revocation after an independent commit can prevent the Core acknowledgement; the exact batch remains recoverable, and revoked readers cannot read transferred history. There is no distributed rollback claim.

History identifies `source: "matomo-import"` and keeps report method, segment, timezone, source metric definition, row identity, goal mapping snapshot, currency and original correction provenance. `sourceUpdatedAt` is the recorded provider fetch timestamp; `sourceReceivedAt` is when Core last wrote that source revision. Missing and unsupported metrics remain null. Imported daily/page unique counts are not added into fabricated range uniques. Revenue preserves signed source adjustments in currency-specific provenance and does not become verified native revenue or Ads cost.

Existing stored completeness flags are preserved. Future connector reads mark only a valid, unsegmented, already closed daily `VisitsSummary.get` singleton as a complete report response: visit/action counts must be present and valid and other present count fields must be valid. This means response coverage, not a visitor census or zero consent loss. Open-day, segmented, nested, malformed and bounded table reports remain unconfirmed. Moving an unchanged open-day observation from unconfirmed to confirmed after a new closed-day fetch changes its content hash and correction revision, retaining the actual new fetch time. Comparison additionally checks report identity and fetch time; old partial snapshots are never promoted merely by transfer.

Local evidence: [Core import tests](../apps/api/src/modules/analytics/imports.integration.test.ts) exercise real tenant-scoped SQL, HTTP authorization, durable outbox state, immutable replay after lost acknowledgement, corrections, source revocation, source-module disablement, retry and version fences using a synthetic independent-store seam. [Independent import SQL tests](../packages/analytics-store/src/import-history.integration.test.ts) cover actual analytics-database atomicity, corrections, replay, grants and RLS. [Connector tests](../packages/connectors/src/matomo.test.ts) use synthetic transport responses. These are local acceptance evidence, not proof of a seven-day production pilot or a live provider switch.

## AP04 comparison and explicit primary selection

These routes use the same site prefix as the import routes, require current Analytics authority and return `Cache-Control: no-store`:

| Method and suffix | Behavior |
| --- | --- |
| `GET /comparison` | Required Core `importId`, inclusive `startDate`/`endDate`, at most31 days. Returns daily native/Matomo values, nullable absolute/relative differences, source methods/timestamps, limitations, review fingerprint and minimum-day gate. No daily visitor totals are synthesized. |
| `GET /provider-selection` | Current version, nullable provider-discriminated selection, review receipt and owner manage capability. |
| `PUT /provider-selection` | Owner-only `{version,selection,review?}`. Native must be the current site and requires `{importId,startDate,endDate,fingerprint,acknowledged:true}` from a current comparison with seven eligible consecutive days. Matomo must be an authorized connection/site. Null removes the selection. Stale versions/fingerprints are rejected. |
| `GET /primary-report` | Uses the stored primary selection with inclusive dates and optional campaign/page/dimension. Unconfigured selection is a409; source/consumer revocation withholds results. |

A paired day qualifies only after local calendar close, with native observations and no known pending/quarantined/retention/configuration gap, one unsegmented complete Matomo daily summary, and an actual provider fetch timestamp at/after day end. A complete singleton response is not a census of people or proof of all traffic delivery. Legacy source `complete:false` remains false. The connector can mark a future closed-day valid unsegmented `VisitsSummary.get` singleton complete; this produces a correction revision rather than silently promoting old history. Midday, missing-fetch and incomplete reports remain visible but cannot satisfy the switch gate. Mapped-goal comparisons require corresponding complete post-close source evidence; otherwise conversion differences remain null. Native versus Matomo sessions/visitors can differ for documented identity/attribution reasons.

The comparison's `providerSwitchApproved:false` means the report never authorizes or performs a switch. Native selection requires an explicit owner submission with the acknowledged current fingerprint. This local feature implements that workflow; no live submission has occurred. The stored selection affects `/primary-report` only. Existing explicit SEO and other consumer bindings must be changed deliberately; neither tracking system is disabled by a selection. The [release plan](plans/orbit-analytics/RELEASE_PLAN.md) separates deployment, real observation and provider activation.

## AP04 attribution and campaigns

Native Analytics can read campaign, source, country and region under the optional `orbit-attribution-v1` definition. Marketing, Social and Ads share a site-owned UTM catalogue and link generator. See the [AP04 report, consent and local GeoIP contract](plans/orbit-analytics/AP04_ATTRIBUTION_CAMPAIGNS.md).
