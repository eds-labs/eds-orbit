# Independent Analytics Collector

Run from repository root with the pinned Node runtime and existing dependencies:

```sh
pnpm analytics:sdk:build
pnpm exec tsx apps/analytics-collector/src/main.ts
pnpm exec tsx apps/analytics-collector/src/worker.ts
pnpm exec vitest run --config apps/analytics-collector/vitest.config.ts
pnpm exec tsc --project apps/analytics-collector/tsconfig.json --noEmit
```

HTTP process requires `ANALYTICS_DATABASE_URL` with the dedicated ingest role. Worker uses a distinct `ANALYTICS_WORKER_DATABASE_URL` role. Both point to the separate Analytics database, never Orbit Core's database. Provision the store migration and site records first. The HTTP process defaults to `127.0.0.1:4401`; `ANALYTICS_COLLECTOR_HOST` and `ANALYTICS_COLLECTOR_PORT` override binding. `ANALYTICS_RATE_LIMIT` defaults to 120 requests per minute per immediate peer IP per process. Proxy headers are deliberately untrusted; deployment must implement an explicit trusted proxy/edge policy before exposing multiple replicas. `ANALYTICS_EXCLUDED_IPS` is a comma-separated exact IP denylist, not CIDR parsing. `ANALYTICS_METRICS_TOKEN` enables protected JSON operational counters at `/metrics` (minimum 32 characters). Liveness and database readiness are `/health/live` and `/health/ready`.

`POST /v1/events` requires JSON, an exact allowed Origin and a body `{trackingId, consent, events}`. Each event has a UUID `id`, `type` (`pageview`, `event`, `outbound`), ISO `timestamp`, page `url` and optional `referrer`, `name`, consented UUID `sessionId`. Custom event names are bounded machine labels. Tenant IDs and arbitrary properties are rejected. Limits: 64 KiB, 50 events, seven-day replay horizon, five-minute future skew. The event page origin must match the request Origin. URL credentials, queries and fragments are removed before enqueueing. Paths can still contain personal data: publishers must avoid sensitive paths. Raw IP/UA/body are not logged or persisted by this process. Obvious bot user agents are rejected; this is not reliable proof of human traffic. Public Origins are forgeable; public events are not authenticated conversion evidence.

202 acknowledges durable input, including idempotent repeats. `received` counts submitted events, including duplicates. A batch consisting exclusively of browser `observationVersion: 2` events also receives `accepted` (new durable entries) and `duplicates` (previously accepted entries). Legacy clients receive `received`. The protected metrics distinguish `acceptedEvents` (acknowledged input), `storedEvents` and `duplicateEvents`. Store failure returns 503 with Retry-After. The expected configuration refresh deadline triggers a stale-configuration alarm; it does not stop capture during Core outages. Explicit disabled or suspended configuration blocks ingestion after synchronization. Worker polls persisted pending scopes and retries independently of Core and new HTTP requests. Store handles event deduplication and recovery.

`POST /v1/server-events` uses the same strict body and a site-specific `Authorization: Bearer <secret>` issued once by Orbit administration. It does not require a browser Origin, but every event URL must still belong to the configured site. Missing, revoked or cross-site credentials fail. The collector stamps `source: server`; public input cannot choose provenance. Store the key only on the backend, never in the browser SDK. Keep each event UUID stable across retries. Successful retries return 202 without duplicate facts. Consent remains explicit and required where site policy requires it.

Optional `visitorId` and `sessionId` require consent. Device classifications accept only coarse enum values, never a raw user agent; campaign fields are bounded labels. SDK safe-route/event allowlists are publisher controls and are documented in its README. Optional local geographic enrichment is disabled by default.

The worker performs bounded automatic retention; partition maintenance has a separate administrative process. Operational counters now include queue depth/age/quarantine and configuration expiry. See [independent installation, monitoring and restore](../../../infra/analytics/OPERATIONS.md) and [local validation](../../../docs/plans/orbit-analytics/VALIDATION.md).

Operational limits: exact-IP exclusions rather than CIDR, per-instance rate limits supplemented by edge limits, a15-minute configuration freshness alarm, and bounded local load evidence rather than a production-capacity guarantee. No production deployment or FamilyPlan provider switch is authorized by these local commands.


## Business conversions

Existing publishers can continue sending legacy conversions to `/v1/server-events`. An event may include `conversion: {key: '<opaque UUID>', amountMinor: 1234, currency: 'EUR'}`; amount/currency must appear together. The key must be generated once and reused for retries, including retries with a new event UUID. Do not send raw order/customer IDs or arbitrary properties. `purchase` and `subscription` server events require the key; monetary conversion metadata requires explicit consent and is rejected on `/v1/events`. The server credential and all monetary authority remain on the publisher backend. The store independently validates provenance and deduplicates within the site. EUR minor units use exponent 2, JPY 0 and KWD 3; report results return the exponent. Refund/reconciliation and commerce workflows are outside this event contract.


For confirmed business outcomes, add `businessVersion: 2` and `consentPurpose: "business-conversion-v2"` to the authenticated batch and explicitly set `consent: true`. Obtain and check the permission at the publisher before submission. The strict event schema accepts `id`, `timestamp`, `url`, `type: "event"`, `name`, `conversion` and optional `browserContext`. Select `registration_completed`, `order_completed`, `payment_completed` or `subscription_activated`. Each outcome requires an opaque `conversion.key` UUID scoped to the site. Payments require a positive integer `amountMinor` and supported currency. Orders may supply both monetary fields. Registrations and subscription activations carry neither. Only the exact configured event origin is retained from the server URL.

A successful v2 submission returns 202 with `received`, `accepted` and `duplicates`. Replaying an outcome with the same key and the same canonical outcome, occurrence time, origin and money returns a duplicate even if the transport UUID differs. A changed canonical outcome under the same key or a reused transport UUID for a different new key returns 409 and rolls back the batch. Keep event timestamps and opaque keys stable when retrying, including retries after a lost response. The eligibility marker and context do not update a previously accepted business outcome.

Optional `browserContext: {eventId, origin, boundAt}` refers to the raw UUID of an acknowledged, identified AP01 v2 observation from the same exact origin and site. That observation must have opted in to use for conversions with `conversionEligible: true`. The worker links only retained and eligible observations, with the observation no more than 30 minutes before binding and the outcome no more than 24 hours after binding. Missing or unusable context still permits the consented business outcome. The publisher must discard context when permission is withdrawn. Do not send browser identity, URL queries, campaign fields or raw business identifiers in the business payload.


## Versioned campaign collection

AP04 browser publishers send `attributionVersion: 1` on consented v2 observations.
Only the observed document entry can carry `attributionEntry: true`, `campaignV2`,
a label-free `campaignMalformed` marker or a separate geographic grant. The
collector validates exact Origin, strips query strings and credentials, and
checks the campaign ID, landing and supplied codes against the synchronized
site catalogue. A registered legacy alias may replace the campaign name on
the configured landing when the supplied source and medium also match. It
resolves to the canonical campaign ID. Only the canonical result or the
limited reason `unknown` or `invalid` crosses the durable boundary. Campaign
observations are browser evidence. Confirmed outcomes still use the
authenticated AP02 protocol and its consented browser reference.

## Optional offline geographic enrichment

Keep `ANALYTICS_GEO_MODE=off` until the data source, update process, network
boundary, log policy and publisher consent have been approved. The collector
runs without a data file or a GeoIP provider connection. Geography is only
looked up on acquisition observations sent within five minutes of their
reported event time, with explicit analytics and separate geographic permission. Legacy geographical values from authorized
server events retain their existing provenance.

### Modes and settings

- `direct` uses the real remote TCP peer address. Use this only when no
  intermediary terminates the client TCP connection. The app ignores all
  forwarded address headers in this mode.
- `proxy` accepts a single `X-Orbit-Client-IP` value only from one of the
  configured immediate TCP peers in `ANALYTICS_GEO_TRUSTED_PEERS`. Configure
  exact addresses, separated by commas. The trusted edge must overwrite that
  header from its independently verified client address and keep direct traffic
  from reaching the collector. Verify the policy for both IPv4 and IPv6 and
  avoid full client IP recording across proxy and runtime logs. Other forwarded
  headers have no effect on geographic enrichment.
- `ANALYTICS_GEO_SITE_IDS` is a comma-separated list of operator-approved
  analytics site UUIDs. An empty or malformed list disables geographic
  lookup for every site. Inventory exactly which sites have the required
  separate publisher consent before adding their IDs.
- `ANALYTICS_GEO_DATABASE_FILE` points to a read-only UTF-8 JSON file, loaded at
  startup from the approved, licensed GeoIP dataset. The collector expects
  `{ "version": "...", "generatedAt": "<ISO date-time>", "networks": [ {
  "cidr": "...", "country": "<ISO country code>", "region": "<optional ISO
  subdivision code>" } ] }`. It limits files to 64 MiB and one million
  networks, rejects ambiguous or invalid entries, and chooses the longest
  matching network prefix. Certify the actual dataset and country/region
  codes before use. Replace the mounted file and restart the collector to
  load an updated edition.

Files dated in the future or older than 45 days yield unknown geography.
Missing, unreadable or uncovered data, nonpublic addresses and untrusted
peer evidence also yield unknown geography. An absent region remains
unknown. Durable data contains the country, optional region, lookup source
and dataset version. The process does not cache client address lookups or
persist an IP or the browser grant. Explicitly disable the mode to roll back
enrichment while preserving collected history.
