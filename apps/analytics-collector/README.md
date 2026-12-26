# Independent Analytics Collector (AP01 development)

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

202 acknowledges durable input, including idempotent repeats. `received` counts submitted events, including duplicates. A batch consisting exclusively of browser `observationVersion: 2` events also receives `accepted` (new durable entries) and `duplicates` (previously accepted entries). The authenticated and legacy response contracts retain `received`. The protected metrics distinguish `acceptedEvents` (acknowledged input), `storedEvents` and `duplicateEvents`. Store failure returns 503 with Retry-After. The expected configuration refresh deadline triggers a stale-configuration alarm; it does not stop capture during Core outages. Explicit disabled or suspended configuration blocks ingestion after synchronization. Worker polls persisted pending scopes and retries independently of Core and new HTTP requests. Store handles event deduplication and recovery.

`POST /v1/server-events` uses the same strict body and a site-specific `Authorization: Bearer <secret>` issued once by Orbit administration. It does not require a browser Origin, but every event URL must still belong to the configured site. Missing, revoked or cross-site credentials fail. The collector stamps `source: server`; public input cannot choose provenance. Store the key only on the backend, never in the browser SDK. Keep each event UUID stable across retries; successful retries return202 without duplicate facts. Consent remains explicit and required where site policy requires it. This endpoint provides authenticated events; conversion goal semantics are owned by AP03.

Optional `visitorId` and `sessionId` require consent. Device classifications accept only coarse enum values, never a raw user agent; campaign fields are bounded labels. SDK safe-route/event allowlists are publisher controls and are documented in its README. Geographic location is not inferred from IP or browser language.

The worker performs bounded automatic retention; partition maintenance has a separate administrative process. Operational counters now include queue depth/age/quarantine and configuration expiry. See [independent installation, monitoring and restore](../../../infra/analytics/OPERATIONS.md) and [local validation](../../../docs/plans/orbit-analytics/VALIDATION.md).

Operational limits: exact-IP exclusions rather than CIDR, per-instance rate limits supplemented by edge limits, a15-minute configuration freshness alarm, and bounded local load evidence rather than a production-capacity guarantee. No production deployment or FamilyPlan provider switch is authorized by these local commands.


AP03 backend conversions use the existing authenticated `/v1/server-events` endpoint. An event may include `conversion: {key: '<opaque UUID>', amountMinor: 1234, currency: 'EUR'}`; amount/currency must appear together. The key must be generated once and reused for retries, including retries with a new event UUID. Do not send raw order/customer IDs or arbitrary properties. `purchase` and `subscription` server events require the key; monetary conversion metadata requires explicit consent and is rejected on `/v1/events`. The server credential and all monetary authority remain on the publisher backend. The store independently validates provenance and deduplicates within the site. EUR minor units use exponent 2, JPY 0 and KWD 3; report results return the exponent. Refund/reconciliation and commerce workflows are outside this event contract.
