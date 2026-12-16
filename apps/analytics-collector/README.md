# Independent Analytics Collector (AP01 development)

Run from repository root with the pinned Node runtime and existing dependencies:

```sh
pnpm exec tsx apps/analytics-collector/src/main.ts
pnpm exec tsx apps/analytics-collector/src/worker.ts
pnpm exec vitest run --config apps/analytics-collector/vitest.config.ts
pnpm exec tsc --project apps/analytics-collector/tsconfig.json --noEmit
```

HTTP process requires `ANALYTICS_DATABASE_URL` with the dedicated ingest role. Worker uses a distinct `ANALYTICS_WORKER_DATABASE_URL` role. Both point to the separate Analytics database, never Orbit Core's database. Provision the store migration and site records first. The HTTP process defaults to `127.0.0.1:4401`; `ANALYTICS_COLLECTOR_HOST` and `ANALYTICS_COLLECTOR_PORT` override binding. `ANALYTICS_RATE_LIMIT` defaults to 120 requests per minute per immediate peer IP per process. Proxy headers are deliberately untrusted; deployment must implement an explicit trusted proxy/edge policy before exposing multiple replicas. `ANALYTICS_EXCLUDED_IPS` is a comma-separated exact IP denylist, not CIDR parsing. `ANALYTICS_METRICS_TOKEN` enables protected JSON operational counters at `/metrics` (minimum 32 characters). Liveness and database readiness are `/health/live` and `/health/ready`.

`POST /v1/events` requires JSON, an exact allowed Origin and a body `{trackingId, consent, events}`. Each event has a UUID `id`, `type` (`pageview`, `event`, `outbound`), ISO `timestamp`, page `url` and optional `referrer`, `name`, consented UUID `sessionId`. Custom event names are bounded machine labels. Tenant IDs and arbitrary properties are rejected. Limits: 64 KiB, 50 events, seven-day replay horizon, five-minute future skew. The event page origin must match the request Origin. URL credentials, queries and fragments are removed before enqueueing. Paths can still contain personal data: publishers must avoid sensitive paths. Raw IP/UA/body are not logged or persisted by this process. Obvious bot user agents are rejected; this is not reliable proof of human traffic. Public Origins are forgeable; public events are not authenticated conversion evidence.

202 acknowledges durable input, including idempotent repeats; `received` is not a unique-event count. Store failure returns 503 with Retry-After. Configurations expire and ingestion fails closed; the provisioning mechanism must renew or revoke their `validUntil` lease. Worker polls persisted pending scopes and retries independently of Core and new HTTP requests. Store handles event deduplication and recovery.

Development limitations: authenticated server tracking/conversions, full campaign/device classification, CIDR exclusions, horizontally shared rate limits, deployment packaging, provisioning synchronization and operational load/restore evidence are not supplied by this HTTP slice. The public endpoint must never be treated as an authenticated server API. No production deployment or FamilyPlan provider switch is authorized by these local commands.
