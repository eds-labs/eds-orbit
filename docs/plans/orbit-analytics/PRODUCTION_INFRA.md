# Independent Analytics production infrastructure — 2026-12-16

Mario authorized deployment and activation in this session. This records the independent service deployment; [PRODUCTION_RELEASE.md](PRODUCTION_RELEASE.md) records Core and FamilyPlan activation. Matomo remains active. No primary-provider switch was performed here.

## Actual owner and artifact

The active host is Hostinger `srv1269962`, `76.13.0.237`, Coolify server `i1ghvwqjsrzwv7ubpcdkkw5z`. Older VM102 ownership documentation is stale. VM102 was used only as an isolated AMD64 builder; its retired Core was never started. Local Docker was not restarted or pruned after the disk-space incident.

The independent Coolify service is `pfejjj8quxssxnl3uqlrdk82` (Orbit Native Analytics), in EDS Orbit production. Image `orbit-analytics:b749b896`, built from reviewed commit `b749b896`, is Linux AMD64:

```
sha256:581522c0e2608661d354442290131bf8030f4209122b084725316898098cb3d7
```

The image was streamed directly from VM102 to the active host and loaded locally. No production image build was needed. Collector/worker availability is independent of the Core process, while the host, Docker and reverse proxy remain shared infrastructure.

## Runtime separation

Managed Compose is at `/data/coolify/services/pfejjj8quxssxnl3uqlrdk82/docker-compose.yml`. Role-specific environment files are under root-only `/etc/eds-orbit-analytics/` with mode0600. Coolify service-global secret environment entries were removed: Coolify otherwise injects them into every service container. The final running container environments were inspected by **key only** to verify isolation.

| Component | Credential boundary | Memory cap |
|---|---|---:|
| analytics-postgres | Dedicated `orbit_analytics` database and volume; no host ports | 512MiB |
| collector | Ingest URL and metrics bearer only | 256MiB |
| worker | Worker URL only | 256MiB |
| partition-maintenance | Separate admin maintenance process, hourly partition preparation | 128MiB |
| monitor | Internal metrics URL and bearer only; no database URL | 128MiB |
| backup | Dedicated SELECT backup login, encryption public recipient and restricted archive access | 192MiB |
| migrate | Admin URL plus five role passwords; exited successfully, excluded from status | 256MiB |

Core receives only the independent provision/report/import URLs plus public setup URLs. Its existing network `q9xduufgytnsqmk6wurfvb4l` has unique aliases `orbit-analytics-db` and `orbit-analytics-collector`; the Analytics database service is deliberately not named `postgres`, avoiding collision with Core. There is also an independent service network. Collector receives no Core database credential.

All five runtime logins are NOSUPERUSER, NOCREATEDB, NOCREATEROLE and NOBYPASSRLS. Dedicated backup login is NOSUPERUSER/NOCREATEDB/NOCREATEROLE, with BYPASSRLS and SELECT grants solely to allow a complete dump of this dedicated database. Default privileges cover future analytics tables. Verification found zero analytics tables without FORCE RLS; ingest cannot SELECT raw events, report cannot UPDATE sites, and import cannot SELECT native events.

## Public routing and privacy

No DNS change was required. Existing `https://orbit.eds-labs.io` has separate high-priority exact-path routers in `/data/coolify/proxy/dynamic/eds-orbit-analytics.yaml`:

- `/v1/events` and `/v1/server-events` → independent collector.
- `/orbit-analytics.js` → independent SDK, separate router.
- `/analytics-health/live` and `/analytics-health/ready` → collector `/health/live` and `/health/ready`.

All other paths remain with Core. `/metrics` has no public collector route and requires a separate bearer internally. HTTPS certificate verification passed. Public health returned200 JSON, SDK200 JavaScript, and an invalid browser batch400. `/metrics` and `/v1/events-extra` continued to return Core HTML, not collector output.

Only ingestion routes have an edge source-IP bucket: average120 requests/minute, burst60. SDK and health routes are excluded. Collector keeps `trustProxy=false` and a supplemental6000 requests/minute ceiling. A persistent local TLS probe sent120 invalid batches with120 different spoofed `X-Forwarded-For` values in1.78seconds:63 returned400 and57 returned429. No synthetic events were persisted. SDK and health remained200.

Access logs are disabled for the three new routers, preserving existing Core logging settings. This uses Traefik's [per-router access-log setting](https://doc.traefik.io/traefik/observe/logs-and-access-logs/) on installed Traefik3.7.16. A synthetic request probe containing a private-looking Referer produced zero new Analytics access-log rows. Collector logging remains disabled; metrics contain no event bodies or raw URLs. Existing edge infrastructure outside these routers is not a new Analytics data store.

## Migration, monitoring and backup evidence

All six immutable migrations succeeded; the production ledger matches source checksums. Migration006 remains:

```
02de0ac46832e4e9102bdb06e439379a07867d9052c68f3752faf4425ad9363b
```

Collector, PostgreSQL, monitor and backup healthchecks passed; worker and maintenance processes remained running. The monitor executes every60seconds against `http://collector:4401/metrics` with its bearer and returned `{"status":"ok","alerts":[]}`. Existing Coolify Telegram status-change notifications are enabled. Actual notification delivery was not tested, and no new test message was sent.

The independent backup process uses the existing approved age-encrypted off-host archive mechanism, a distinct process/state and prefix `orbit/native-analytics/`, with a daily04:00UTC schedule. Core's heartbeat URL is deliberately not reused. The first upload on2026-12-16 at18:07UTC succeeded after the existing storage backend's retried501 responses; archive and checksum-sidecar upload plus remote-size verification completed:

```
object: orbit-20261216T180704Z.dump.age
bytes: 148013
sha256: 8583d7e0d3e80faf5b53191b3d5cc1fd38aa5ec251a9b968da57073567e97732
```

A fresh147781-byte custom-format dump was restored into the new isolated database `orbit_analytics_restorecheck_20261216`. Source/restored metadata matched: six migrations, zero sites/events at this pre-activation moment, zero tables missing FORCE RLS. The temporary restore database was then removed. Production was never overwritten. This verifies database dump/restore, **not decryption of the off-host encrypted archive**; the private age key is intentionally absent from the host. The standalone acceptance suite separately restored populated native and imported-history fixtures (98 tests passed).

Site retention is configured through Core (FamilyPlan pilot intent:90days). Backup documentation describes an intended30-day lifecycle under `orbit/`, inherited by this prefix, but actual bucket expiration remains **unverified**: a signed read-only lifecycle request using existing archive credentials returned403. No global bucket policy was changed. Verify the existing lifecycle through an authorized bucket administrator; do not claim confirmed archive expiry until then.

## Recovery and operational limits

Keep `/etc/eds-orbit-analytics/` credentials in the operator's secure configuration recovery process. Do not copy secret values into Git, logs or deployment evidence. Recreating through Coolify must preserve the external role-specific env files and must not reintroduce global service secrets. The private local handoff is `.runtime/analytics-production/core.env`; only its five intended Core keys should be injected.

To roll back capture, remove only the dedicated Analytics proxy file and stop the new service while retaining its volume and encrypted archives. Disable the Core Analytics flag/site as appropriate. Do not alter Matomo, restore over Core, delete measurements or start retired VM102 Core. A future host outage still affects both services; this deployment establishes process/database independence, not host-level high availability.

At verification the independent runtime used about115MiB combined resident container memory, but the4GiB host was also building Core and using swap. This is observation, not a capacity SLA. Keep builds serialized and monitor host memory, disk, queue age, quarantine and stale configuration. The unchanged standalone acceptance log is `.runtime/analytics-ap04-acceptance.log`.
