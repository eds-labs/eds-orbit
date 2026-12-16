# Architecture and safety decisions

Proposed implementation decisions under the owner brief; not production approval.

## Ownership and deployment

Register an opt-in `analytics` module in the shared catalog, API registry and web registry. Use existing organization entitlement, organization activation, project activation and member module role gates independently. Preserve Marketing's Matomo contributions and existing URLs. No new billing engine.

Retain the existing TypeScript/Fastify/PostgreSQL stack. The analytics collector has its own entrypoint, container lifecycle and PostgreSQL database; the main Orbit process is not on its ingestion path. A separate service is a narrowly scoped extension of ADR 0009 justified by the explicit Core-outage requirement. Alternative: putting ingestion into Orbit API was rejected because Core outages would stop capture. ClickHouse and separate third-party queues are deferred. PostgreSQL durable inbox plus transactional leases can provide at-least-once delivery with deduplicated writes without adding a provider.

## Trust boundaries

Public tracking IDs identify a site; they do not authenticate a caller. Tenant IDs are resolved from collector-local provisioned configuration, never accepted from an event. Persist org/project/site scope, consent policy, exact allowed origins, enabled/revoked status, retention and config version in the analytics database. Authenticated Core administration must propagate changes durably and report convergence. To satisfy independent capture during Core outages, the last confirmed collection policy remains effective beyond the expected refresh deadline. Staleness raises an operational alarm and must never be shown as current synchronization. Explicit site disable or project/module/entitlement suspension propagates through durable synchronization and deactivation cleanup when Core is available; pending revocations cannot be asserted effective before convergence. Read/report authorization remains live in Core. This availability/revocation tradeoff is deliberate and covered by stale-deadline outage tests.

Use a separate non-owner PostgreSQL runtime role, FORCE RLS and composite tenant/site foreign keys. A narrowly scoped lookup maps public ID to tenant context; no cross-tenant read API is public. Reporting sets workspace/project scope transaction-locally. Pool reuse must not retain tenant settings. Provisioning is distinct from collector ingestion and reporting roles.

## Data and reliability

Separate site configuration, durable inbox, deduplication ledger, partitioned events, sessions, visitor identifiers, campaigns, goals, conversions, hourly/daily aggregates and provider import checkpoints. Event-time partitions alone cannot enforce global event-ID deduplication: keep the deduplication ledger independent of partitions and retain it at least through the accepted replay horizon. Enqueue sanitized events transactionally before acknowledging; database unavailability returns retryable failure, never false success. Workers claim leases, retry transient errors and quarantine permanently invalid records without copying raw payloads into logs.

Carry source, definition version, timezone, event time, receive time, processing watermark and completeness in reporting contracts. Imported Matomo aggregates remain separate facts; never synthesize raw events. Configure retention with scheduled deletion across inbox, dedup ledger, raw/session/visitor data and aggregates, including backup expiry documentation.

## Privacy defaults

Consent required by default; cookieless is a configurable measurement mode, not a legal exemption. No IP/UA-derived visitor identity or hidden fingerprinting. Drop raw IP entirely from persistent payloads (stronger minimization than truncation); use it only in ephemeral rate limiting/internal-network exclusion if configured. Strip credentials, query strings and fragments from URLs by default; explicit safe campaign fields need bounded validation. Paths and custom event labels can still contain personal data, so configure safe paths/labels and document publisher responsibilities. Do not retain arbitrary event properties. No raw request body, authorization header, full IP or full user-agent logging.

Browser-origin allowlists reduce accidental misuse but cannot authenticate server clients. Backend conversions require scoped credentials and stable idempotency IDs. Reject unknown fields, oversized/deep bodies, unsupported timestamps, cross-site URLs and invalid identifiers. Cap batch size, rate and worker concurrency. Bot classification is an explainable filter, not a guarantee of human traffic.

## Metrics and integration

Reuse and extend platform analytics contribution registries; avoid module imports across boundaries. SEO needs an explicit provider-discriminated binding; native sites must not require fake Matomo connection UUIDs. Keep historical Matomo binding compatibility. Search Console clicks never become sessions. Read responses distinguish unavailable/null, measured zero, partial and complete.

Sessions use explicit random client session IDs only when policy permits; without a reliable identifier, session/unique/duration metrics are unavailable. No summing daily unique visitors. Measured duration is the span between observed events, not dwell-time estimation. Rebuild affected periods idempotently for late arrivals. Definitions and attribution rules must be versioned before AP02 acceptance.

Studio configurations are versioned: extend allowed period/site/metric contracts with backwards compatibility and published-layout fallback. UI uses Orbit's own skill, not the website styling skill.

## Threat model and rollback

Threats: tenant spoofing, forged public events, replay, resource exhaustion, sensitive URL leakage, stale entitlement/site configuration, pool scope leakage, cross-site server credentials and failed worker acknowledgment. Negative tests must cover each. Public events can be forged even with origin checks; label their trust level separately from authenticated server conversions.

Local rollback: stop collector/worker and disable native module; preserve schemas/data and existing Matomo reads. Never delete existing statistics or automatically switch providers. Migration failures use forward fixes or an explicitly approved restore. Production requires backup/restore proof, bounded load tests, independent alarms and configuration convergence monitoring before approval.
