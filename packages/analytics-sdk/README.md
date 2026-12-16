# Orbit Analytics browser SDK (AP01)

Dependency-free TypeScript browser entry: `src/index.ts`. Bundle it with the external website's existing build. Build a standalone browser ES module with `node packages/analytics-sdk/build.mjs`; output is `packages/analytics-sdk/dist/orbit-analytics.js`. Serve it from the website or an approved asset host; no CDN publication is performed. No cookies, localStorage, sessionStorage, fingerprinting, raw user-agent transmission or persistent visitor IDs are used.

```ts
import { createAnalytics } from './analytics-sdk/src/index';
const analytics = createAnalytics({
  endpoint: 'https://analytics.example.com',
  trackingId: 'site-public-tracking-id',
  campaignAllowlist: { source: ['newsletter'], medium: ['email'] },
});
// Connect these to the existing consent manager; do not assume consent.
consentManager.onAnalyticsGranted(() => analytics.grantConsent());
consentManager.onAnalyticsRevoked(() => analytics.revokeConsent());
// Use approved, nonpersonal event names.
analytics.event('registration_completed');
// Before removing the integration:
analytics.destroy();
```

Consent is required by default, including cookieless operation. Explicit `consentRequired: false` is supported only when the site's approved policy and collector agree; subsequent explicit revocation still stops all capture. `sessions: true` opts into random memory-only session IDs after consent, rotating after 30 minutes without a captured event. Reloads start new sessions. These IDs cannot support reliable cross-reload unique visitors. `excluded: true` prevents internal traffic collection; publishers determine that flag without transmitting internal user identity.

Automatic capture: one initial page after consent, pathname changes via history push/replace/popstate, and outbound HTTP(S) link clicks. Query/hash-only transitions are intentionally ignored. Outbound URL remains the source page and name is the destination hostname; no destination query/path is transmitted. Custom events use `event(name)`. `pageview()` records a changed sanitized URL. Hash-router page identity is not supported. No automatic download/conversion classification is claimed.

URLs lose credentials, complete query and fragment. UTM source/medium/campaign are separately retained only as exact values in configured per-dimension allowlists, with 100-character alphanumeric/dot/underscore/hyphen limits. Other UTM dimensions are not collected. Publishers must keep URL **paths**, custom event names, campaign codes and destination hostnames free of personal information. Device/browser/OS classification is not currently emitted; there is no invented classification or fingerprint.

Transport: cross-origin POST `/v1/events`, `{trackingId, consent, events}`; CORS must permit the website's exact origin and Content-Type. Cookies are omitted and referrer headers suppressed. IDs remain stable across retries. The queue is memory-only (100 events, batches of at most 20 and 60,000 UTF-8 bytes); up to four attempts with bounded exponential delay on network failure, timeout, 408, 429 or 5xx. Other HTTP failures are dropped. Overflow and exhausted events are dropped, so this SDK does not promise lossless delivery. Call `flush()` explicitly when useful; page-unload delivery is not guaranteed. Collector acknowledgement establishes durable buffering; browser queueing does not. Revocation clears pending work, aborts in-flight requests and discards identifiers, but cannot undo events the server already received. Destroy also removes event listeners and restores history hooks when still owned by this client.

Backend authenticated conversions must use the server API, never browser-exposed credentials.

Local verification: `pnpm exec vitest run --config packages/analytics-sdk/vitest.config.ts`. This focused unit configuration does not bootstrap unrelated Orbit server providers. The root suite also discovers these tests under its standard configured environment.

Protocol validation (local, 2026-12-16): the built ES module was connected to the real Fastify collector through `app.inject`, with a mock durability store validating each event against `sanitizedEventSchema`. Verified exact-origin/content-type preflight (204), retryable simulated persistence failure (503), stable replay followed by acceptance (202), session/campaign payload compatibility, URL minimization and consent revocation. This is not a real-browser CORS test or database durability acceptance. The collector can return some pre-authorization errors without CORS headers; browsers expose those as network failures, which the SDK retries only within its bounded budget.
