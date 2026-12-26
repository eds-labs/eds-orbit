# Orbit Analytics browser SDK (AP01)

Dependency-free TypeScript browser entry: `src/index.ts`. Bundle it with the external website's existing build. Build a standalone browser ES module with `node packages/analytics-sdk/build.mjs`; output is `packages/analytics-sdk/dist/orbit-analytics.js`. Serve it from the website or an approved asset host; no CDN publication is performed. The default SDK uses no cookies, localStorage, sessionStorage, fingerprinting, raw user-agent event fields or persistent visitor IDs. Publishers can explicitly enable the consented IndexedDB mode below. Standard browser transport may still send its own HTTP User-Agent header, which the collector must not persist.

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

Automatic capture: one initial page after consent, pathname changes via history push/replace/popstate, and outbound HTTP(S) link clicks. Query-only transitions and, by default, hash-only transitions are intentionally ignored. Outbound URL remains the source page and name is the destination hostname; no destination query/path is transmitted. Custom events use `event(name)`. `pageview()` records a changed sanitized URL. Opt into `hashRouting: true` for `#/path` routing. A route is appended to the host pathname (for example `/app#/settings` becomes `/app/settings`); hash query/fragment data is dropped. Absolute/cross-origin hash routes are not treated as routes. No automatic download/conversion classification is claimed.

URLs lose credentials, complete query and fragment. The legacy campaign fields retain source, medium and campaign only as exact values in configured per-dimension allowlists. Versioned campaign capture has a separate registry-based contract. Publishers must keep URL **paths**, custom event names, campaign codes and destination hostnames free of personal information. Only coarse device kind, browser family and OS family are emitted; the user agent is inspected transiently and never transmitted in an event. Unknown families stay unknown/other. These classifications can be inaccurate when browsers mask their identity; they are not identifiers.

Transport: cross-origin POST `/v1/events`, `{trackingId, consent, events}`; CORS must permit the website's exact origin and Content-Type. Cookies are omitted and referrer headers suppressed. IDs remain stable across retries. The queue is memory-only (100 events, batches of at most 20 and 60,000 UTF-8 bytes); up to four attempts with bounded exponential delay on network failure, timeout, 408, 429 or 5xx. Other HTTP failures are dropped. Overflow and exhausted events are dropped, so this SDK does not promise lossless delivery. Call `flush()` explicitly when useful; page-unload delivery is not guaranteed. Collector acknowledgement establishes durable buffering; browser queueing does not. Revocation clears pending work, aborts in-flight requests and discards identifiers, but cannot undo events the server already received. Destroy also removes event listeners and restores history hooks when still owned by this client.

Backend authenticated conversions must use the server API, never browser-exposed credentials.

Local verification: `pnpm exec vitest run --config packages/analytics-sdk/vitest.config.ts`. This focused unit configuration does not bootstrap unrelated Orbit server providers. The root suite also discovers these tests under its standard configured environment.

Protocol validation (local, 2026-12-16): the built ES module was connected to the real Fastify collector through `app.inject`, with a mock durability store validating each event against `sanitizedEventSchema`. Verified exact-origin/content-type preflight (204), retryable simulated persistence failure (503), stable replay followed by acceptance (202), session/campaign payload compatibility, URL minimization and consent revocation. This is not a real-browser CORS test or database durability acceptance. The collector can return some pre-authorization errors without CORS headers; browsers expose those as network failures, which the SDK retries only within its bounded budget.

Optional safety controls: `pathAllowlist` limits capture to exact sanitized pathnames, and `eventAllowlist` limits custom events to exact approved names. An empty allowlist permits none. These apply before events enter the queue. Use them on pages whose paths may contain personal data. `visitors: true` additionally creates a random memory-only visitor ID after consent. It lives only for this SDK instance, is cleared on revocation, and does not provide cross-page-load unique people counts. Neither legacy identity option writes browser storage.

Use HTTPS (or localhost during development) and a browser with `crypto.randomUUID`. When secure random UUID support is absent, capture stays off; the SDK never substitutes a fingerprint or weak identifier.


Named browser events: `analytics.standardEvent('registration' | 'download' | 'store_click' | 'lead_created' | 'cart_abandoned')` follows the same consent, allowlist and transport controls as `event(name)`. Arbitrary ordinary safe custom event names remain supported. Purchases, payments, orders and subscriptions must be emitted by the authenticated backend integration when the corresponding business operation actually completes; no workflow is inferred from a click and no money/business key is accepted by the browser helper.

Publishers can set `automaticPageviews:false` and `automaticOutbound:false` when an existing application owns approved navigation/event hooks. Call `pageview()` explicitly after consent in that mode. `referrerPolicy:'origin'` minimizes the referring URL to its origin. `captureAllowed:()=>boolean` is an optional live publisher policy checked before capture, transport and retries; a false return or thrown exception fails closed. Publishers must still call `revokeConsent()`/`destroy()` on withdrawal (including cross-tab storage events) to abort active requests and discard pending events. These options preserve previous defaults.

## Version 2 browser observations

Publishers can set `observationVersion: 2` after the receiving collector and worker support v2. Without `identityConsent`, v2 events contain no session or visitor identifiers. The legacy `sessions` and `visitors` options only apply to unversioned observations.

Connect `identityConsent` to a separate, live publisher decision. Return an opaque random token for each new grant, or `null` for absent, withdrawn or unreadable consent. Use a fresh token after any revocation. Never use a person or account identifier as this token. Store the preference before calling `resetIdentity()`, including in tabs notified of changes. On complete analytics withdrawal, update the publisher preference and call `revokeConsent()`. This stops capture, clears pending work, aborts in-flight transport where possible and removes the old identity record. Ordinary `destroy()` tears down hooks and queues while preserving an authorized identity. The consent-generation token is never transmitted. Previously acknowledged events are subject to the site's data retention policy.

With both consents and working IndexedDB, a single browser-origin-local record per collector origin and public site ID holds random IDs, their consent generation, expiry, last activity and the session sequence. A visitor expires 30 days after creation. An eligible observation at or after 30 minutes idle starts a new session. One read-write transaction serializes changes across tabs. If identity storage is unavailable, the SDK still emits permitted v2 observations without IDs and does not try alternate identity storage. Events, URLs, referrers and campaign values are never written to IndexedDB.

In manual route mode, call `pageview()` for each committed pathname, including excluded routes, so returning from an excluded route is a new view. `normalizePathname` can return an approved canonical path or `null`, before `pathAllowlist` is checked. A full queue defers only the current route's pending pageview while it remains eligible. In v2 the original referrer and allowed campaign fields are used once, for an observed document entrance. An internal navigation, reload, history restoration or inactivity timeout does not replay the original entrance.

Version 2 sends bounded credentialless `keepalive` requests and tries a flush on `pagehide`. Delivery at unload remains best effort. A transient retry reuses event IDs and respects a bounded `Retry-After` delay. Only recognized per-item validation and size failures split a batch to isolate bad entries. Policy rejections are final. The browser queue remains bounded and memory-only.

To exercise browser storage across real Chromium and WebKit contexts, run `ORBIT_ANALYTICS_ACCEPTANCE=1 pnpm exec vitest run --config packages/analytics-sdk/vitest.config.ts` with both Playwright browsers installed.

## Browser context for confirmed outcomes

A publisher that enables server-confirmed conversion measurement can pass a live
`conversionConsent: () => string | null` callback. Use a fresh opaque generation for each
grant and return null on withdrawal. The generation stays in memory. An identified
v2 observation may carry `conversionEligible: true` under that grant.

`captureConversionContext(name)` captures one approved interaction and waits up to 750 ms
for collector acknowledgement. The receipt contains its random event ID and browser
origin. Hand it only to the same publisher's authorized backend with a valid purpose.
If the receipt is absent, unavailable, or no longer permitted, continue the product
flow without attribution. A receipt carries no order, payment, account or campaign data
and does not authorize or confirm a business outcome.


## Campaign and geographic observation

Use `campaignTracking: true` together with `observationVersion: 2` after the
compatible collector and worker are running. The SDK requires explicit
analytics consent. It includes the AP04 acquisition fields only for the first
eligible observation at a verified document navigation. A reload, restored
history entry or SPA route/query update does not replay the campaign. If browser
navigation evidence is unavailable, the SDK still measures the permitted
interaction without labelling it as an acquisition.

Supported tags are `utm_id`, `utm_source`, `utm_medium`, `utm_campaign`,
`utm_term`, `utm_content`, `utm_source_platform`, `utm_creative_format` and
`utm_marketing_tactic`. Use a registered Orbit campaign ID and public campaign
codes generated for the registered landing. Exact legacy aliases require
their source and medium. The SDK drops duplicate or malformed values, leaving
only an invalid-evidence marker. The collector confirms eligible labels against
the site's campaign catalogue before storage. URLs are stripped of their query
and fragment before transport. Use `observeAcquisition: false` on private
application surfaces whose fixed events may still share an authorized,
same-origin AP01 identity or session. Do not copy campaign parameters or
browser identifiers into internal application links.

Optional `geoConsent: () => boolean` reflects a live, separate publisher
decision for an eligible document entry. Keep it unset unless the approved
collector runs a trusted local lookup. Persist a user's updated choice before
calling `revokeGeography()` when geographic permission is withdrawn, including
changes made in another tab. The SDK strips geographic permission from pending
work and attempts to abort a request carrying it. A retry can still deliver
the consented event without that permission. Already accepted entries remain
subject to retention. The browser never supplies a geographic value or IP
address in the event.
