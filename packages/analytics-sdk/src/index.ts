export const browserStandardEvents = [
  "registration",
  "download",
  "store_click",
  "lead_created",
  "cart_abandoned",
] as const;
export type BrowserStandardEvent = (typeof browserStandardEvents)[number];
// The standalone browser artifact and vendored source share this wire map with
// the server contract through a parity test.
export const campaignUtmFields = {
  id: "utm_id",
  source: "utm_source",
  medium: "utm_medium",
  name: "utm_campaign",
  term: "utm_term",
  content: "utm_content",
  sourcePlatform: "utm_source_platform",
  creativeFormat: "utm_creative_format",
  marketingTactic: "utm_marketing_tactic",
} as const;

type CampaignField = keyof typeof campaignUtmFields;
type CampaignTags = { id: string } & Partial<Record<Exclude<CampaignField, "id">, string>>;
type CampaignAlias = Omit<CampaignTags, "id" | "name"> & { alias: string; source: string; medium: string };
const legacyCampaignAlias = /^orbit-[a-f0-9]{20}$/;
const campaignFields = Object.keys(campaignUtmFields) as CampaignField[];
const campaignCode = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const campaignId = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

export function readCampaignTags(params: URLSearchParams): CampaignTags | CampaignAlias | "invalid" | undefined {
  const tags: Partial<CampaignTags> = {};
  for (const [parameter, value] of params) {
    const field = campaignFields.find((key) => campaignUtmFields[key] === parameter.toLowerCase());
    if (!field) continue;
    if (
      parameter !== campaignUtmFields[field] || tags[field] !== undefined ||
      !(field === "id" ? campaignId : campaignCode).test(value)
    ) return "invalid";
    tags[field] = value;
  }
  if (tags.id) return { ...tags, id: tags.id };
  const { name, source, medium, ...extra } = tags;
  if (name && legacyCampaignAlias.test(name) && source && medium) {
    return { ...extra, alias: name, source, medium };
  }
  if (Object.keys(tags).length) return "invalid";
}

/** Browser-only, dependency-free native analytics client. */
export type AnalyticsEvent = {
  id: string;
  type: "pageview" | "event" | "outbound";
  timestamp: string;
  observationVersion?: 2;
  sessionSequence?: number;
  conversionEligible?: true;
  url: string;
  referrer?: string;
  name?: string;
  sessionId?: string;
  visitorId?: string;
  device?: DeviceClassification;
  campaign?: { source?: string; medium?: string; name?: string };
  attributionVersion?: 1;
  attributionEntry?: true;
  campaignV2?: CampaignTags | CampaignAlias;
  campaignMalformed?: true;
  geoConsent?: true;
};
export type AnalyticsOptions = {
  /** Publisher-controlled hooks may disable automatic navigation/click capture. */
  automaticPageviews?: boolean;
  /** Optional live publisher policy, checked before capture, transport and retries. */
  captureAllowed?: () => boolean;
  automaticOutbound?: boolean;
  /** Optional stricter referrer minimization. Default retains sanitized URL. */
  referrerPolicy?: "origin" | "url";
  endpoint: string;
  trackingId: string;
  /** Mark new browser observations for versioned reporting. Disabled by default. */
  observationVersion?: 2;
  /** A live, opaque publisher consent-generation token. Never sent to the collector. */
  identityConsent?: () => string | null;
  /** Optional live grant for AP02. Never sent to the collector. */
  conversionConsent?: () => string | null;
  /** Enable versioned acquisition observations with explicit analytics consent. */
  campaignTracking?: boolean;
  /** Disable acquisition on private app surfaces while retaining observation version. */
  observeAcquisition?: boolean;
  /** Separate live grant for geographic enrichment of eligible document entries. */
  geoConsent?: () => boolean;
  /** Accept and canonicalize an approved pathname. Returning null excludes it. */
  normalizePathname?: (pathname: string) => string | null;
  /** Consent is required by default, including in cookieless mode. */
  consentRequired?: boolean;
  /** Enable random, memory-only sessions after consent; defaults to false. */
  sessions?: boolean;
  /** Random memory-only visitor identity; never survives a reload. */
  visitors?: boolean;
  /** Treat #/path as a virtual route under the current pathname. */
  hashRouting?: boolean;
  /** Optional exact sanitized path allowlist; unmatched paths are not captured. */
  pathAllowlist?: readonly string[];
  /** Optional exact approved custom event names. */
  eventAllowlist?: readonly string[];
  /** Publisher-controlled internal traffic exclusion. */
  excluded?: boolean;
  campaignAllowlist?: {
    source?: readonly string[];
    medium?: readonly string[];
    name?: readonly string[];
  };
};

export function sanitizedUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return undefined;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.href.length <= 2048 ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export type DeviceClassification = {
  kind: "desktop" | "mobile" | "tablet" | "unknown";
  browser: "firefox" | "edge" | "chrome" | "safari" | "other";
  os: "windows" | "macos" | "linux" | "android" | "ios" | "other";
};
/** Coarse classification only. The input string is never retained or emitted. */
export function classifyDevice(agent = ""): DeviceClassification {
  const os = /Android/i.test(agent)
    ? "android"
    : /iPhone|iPad|iPod/i.test(agent)
      ? "ios"
      : /Windows/i.test(agent)
        ? "windows"
        : /Macintosh|Mac OS X/i.test(agent)
          ? "macos"
          : /Linux/i.test(agent)
            ? "linux"
            : "other";
  const browser = /Edg(?:e|A|iOS)?\//i.test(agent)
    ? "edge"
    : /Firefox|FxiOS/i.test(agent)
      ? "firefox"
      : /Chrome|CriOS/i.test(agent)
        ? "chrome"
        : /Safari/i.test(agent)
          ? "safari"
          : "other";
  const kind =
    /iPad|Tablet/i.test(agent) || (os === "android" && !/Mobile/i.test(agent))
      ? "tablet"
      : /Mobile|iPhone|iPod/i.test(agent)
        ? "mobile"
        : os !== "other"
          ? "desktop"
          : "unknown";
  return { kind, browser, os };
}

export type AnalyticsBrowserContext = { eventId: string; origin: string };
type Pending = {
  event: AnalyticsEvent;
  attempts: number;
  conversionGrant?: string;
  contextRequest?: true;
  geoRevision?: number;
};
const CONVERSION_RECEIPT_WAIT_MS = 750;
const BATCH_SIZE = 20;
const MAX_BATCH_BYTES = 60_000;
const MAX_QUEUE = 100;
const MAX_ATTEMPTS = 4;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const VISITOR_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const IDENTITY_DB = "orbit-analytics";
const IDENTITY_STORE = "identities";
const IDENTITY_WAIT_MS = 300;

type BrowserIdentity = {
  consentGeneration: string;
  expiresAt: number;
  lastActivityAt: number;
  visitorId: string;
  sessionId: string;
  sessionSequence: number;
};

/** A read and its replacement run in the same origin-local transaction across tabs. */
function updateIdentity(
  browser: Window,
  key: string,
  create: boolean,
  update: (previous: BrowserIdentity | undefined) => BrowserIdentity | null | undefined,
): Promise<BrowserIdentity | undefined> {
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      if (!browser.indexedDB) { resolve(undefined); return; }
      request = browser.indexedDB.open(IDENTITY_DB, 1);
    } catch {
      resolve(undefined);
      return;
    }
    let transaction: IDBTransaction | undefined;
    let finished = false;
    const finish = (result?: BrowserIdentity) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => {
      try { transaction?.abort(); } catch { /* The transaction already ended. */ }
      finish();
    }, IDENTITY_WAIT_MS);
    request.onerror = () => finish();
    request.onblocked = () => finish();
    request.onupgradeneeded = () => {
      if (!create || finished) request.transaction?.abort();
      else request.result.createObjectStore(IDENTITY_STORE);
    };
    request.onsuccess = () => {
      const database = request.result;
      if (finished) { database.close(); return; }
      try {
        transaction = database.transaction(IDENTITY_STORE, "readwrite");
        const store = transaction.objectStore(IDENTITY_STORE);
        let result: BrowserIdentity | null | undefined;
        const read = store.get(key);
        read.onsuccess = () => {
          try {
            result = update(read.result);
            if (result === null) store.delete(key);
            else if (result) store.put(result, key);
          } catch {
            transaction?.abort();
          }
        };
        transaction.oncomplete = () => { database.close(); finish(result ?? undefined); };
        transaction.onabort = () => { database.close(); finish(); };
      } catch {
        database.close();
        finish();
      }
    };
  });
}

function retryAfterMs(header: string | null, now: number): number {
  if (!header) return 0;
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isNaN(delay) ? 0 : Math.min(30_000, Math.max(0, delay));
}

const isolatableErrors = new Set([
  "INVALID_BATCH",
  "TIMESTAMP_OUT_OF_RANGE",
  "EVENT_NAME_REQUIRED",
  "URL_INVALID",
]);

/** Instantiate once per page. Call destroy before replacing the client. */
export function createAnalytics(
  options: AnalyticsOptions,
  browser: Window = window,
) {
  const endpoint = new URL(options.endpoint);
  if (
    !/^https?:$/.test(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new Error("Invalid analytics collector endpoint");
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(options.trackingId))
    throw new Error("Invalid tracking ID");
  const sendUrl = new URL("/v1/events", endpoint).href;
  const identityKey = JSON.stringify([endpoint.origin, options.trackingId]);
  let granted = false;
  let revoked = false;
  let destroyed = false;
  let queue: Pending[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  let activeBatchSize = 0;
  let activeWithGeo = false;
  let sessionId: string | undefined;
  let visitorId: string | undefined;
  let sessionLastSeen = 0;
  let lastPage: string | undefined;
  let lastPageEventId: string | undefined;
  let lastPageSent = false;
  let generation = 0;
  let geoRevision = 0;
  let consentGeneration: string | null = null;
  let preparing = Promise.resolve();
  let preparingCount = 0;
  let latestRoute: string | undefined;
  let deferredPage = false;
  let retryNotBefore = 0;
  const conversionReceipts = new Map<string, (receipt: AnalyticsBrowserContext | null) => void>();
  const versionTwo = options.observationVersion === 2;
  const publisherAllowed = () => {
    try { return options.captureAllowed?.() !== false; } catch { return false; }
  };
  const allowed = () =>
    publisherAllowed() &&
    !destroyed &&
    !revoked &&
    !options.excluded &&
    typeof browser.crypto?.randomUUID === "function" &&
    (granted || options.consentRequired === false);
  const uuid = () => browser.crypto.randomUUID();
  const hasSpace = () => queue.length + preparingCount + activeBatchSize < MAX_QUEUE;
  const publisherIdentityToken = () => {
    try {
      const token = versionTwo && publisherAllowed() ? options.identityConsent?.() : null;
      return typeof token === "string" && token.length > 0 && token.length <= 128 ? token : null;
    } catch { return null; }
  };
  const identityToken = () => granted && allowed() ? publisherIdentityToken() : null;
  function conversionToken(): string | null {
    if (!identityToken()) return null;
    try {
      const token = options.conversionConsent?.();
      return typeof token === "string" && token.length > 0 && token.length <= 128 ? token : null;
    } catch { return null; }
  }
  function geographyAllowed() {
    if (!granted || !allowed()) return false;
    try { return options.geoConsent?.() === true; } catch { return false; }
  }
  function revokeGeography() {
    geoRevision++;
    for (const { event } of queue) delete event.geoConsent;
    if (activeWithGeo) active?.abort();
  }
  function resetIdentity(force = true, revokedGeneration?: string | null) {
    if (!versionTwo) return;
    const current = identityToken();
    if (!force && current === consentGeneration) return;
    consentGeneration = current;
    clear(granted && allowed() && lastPageSent);
    void updateIdentity(browser, identityKey, false, (previous) =>
      previous && (previous.consentGeneration !== publisherIdentityToken() ||
        previous.consentGeneration === revokedGeneration)
        ? null
        : undefined,
    );
  }
  function schedule(delay = 1000) {
    if (!timer && !active && queue.length && allowed())
      timer = setTimeout(() => {
        timer = undefined;
        void flush();
      }, Math.max(delay, retryNotBefore - Date.now()));
  }
  function pageUrl() {
    const url = new URL(browser.location.href);
    if (options.hashRouting && /^#\/(?!\/)/.test(url.hash)) {
      const route = new URL(url.hash.slice(1), url.origin);
      if (route.origin !== url.origin) return undefined;
      url.pathname = url.pathname.replace(/\/$/, "") + route.pathname;
    }
    if (options.normalizePathname) {
      const pathname = options.normalizePathname(url.pathname);
      if (!pathname || !pathname.startsWith("/") || /^\/[/\\]/.test(pathname)) return undefined;
      url.pathname = pathname;
    }
    const clean = sanitizedUrl(url.href);
    if (
      !clean ||
      (options.pathAllowlist &&
        !options.pathAllowlist.includes(new URL(clean).pathname))
    )
      return undefined;
    return clean;
  }
  const documentEntry = versionTwo ? pageUrl() : undefined;
  const navigation = browser.performance?.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  let entryAvailable =
    versionTwo && documentEntry !== undefined &&
    navigation?.type !== "reload" && navigation?.type !== "back_forward";
  function currentDocumentEntry(location: URL) {
    // A publisher may initialize the SDK after an SPA query or route change.
    // Compare with the real document navigation without retaining the query.
    if (!navigation?.name || navigation.type !== "navigate") return false;
    try {
      const initial = new URL(navigation.name);
      return initial.origin === location.origin && initial.pathname === location.pathname &&
        initial.search === location.search;
    } catch { return false; }
  }

  function capture(type: AnalyticsEvent["type"], name?: string, url = pageUrl(), conversionGrant?: string): string | undefined {
    resetIdentity(false);
    if (
      !allowed() ||
      (conversionGrant !== undefined && conversionGrant !== conversionToken()) ||
      (type === "event" && options.eventAllowlist && !options.eventAllowlist.includes(name ?? "")) ||
      !url ||
      (name !== undefined &&
        (!name.trim() ||
          name.length > 100 ||
          !/^[\p{L}\p{N} _.-]+$/u.test(name))) ||
      !hasSpace()
    )
      return undefined;
    const now = Date.now();
    const entry = !versionTwo || (entryAvailable && url === documentEntry);
    const attributionVersion = versionTwo && options.campaignTracking === true && granted;
    const location = new URL(browser.location.href);
    const attributionEntry =
      attributionVersion && options.observeAcquisition !== false && entry && currentDocumentEntry(location);
    const entryGeoRevision = attributionEntry && geographyAllowed() ? geoRevision : undefined;
    entryAvailable = false;
    const campaign: NonNullable<AnalyticsEvent["campaign"]> = {};
    if (entry) {
      const params = location.searchParams;
      for (const [key, parameter] of [
        ["source", "utm_source"],
        ["medium", "utm_medium"],
        ["name", "utm_campaign"],
      ] as const) {
        const value = params.get(parameter);
        if (
          value &&
          value.length <= 100 &&
          /^[a-zA-Z0-9._-]+$/.test(value) &&
          options.campaignAllowlist?.[key]?.includes(value)
        )
          campaign[key] = value;
      }
    }
    const tags = attributionEntry ? readCampaignTags(location.searchParams) : undefined;
    const cleanReferrer = entry ? sanitizedUrl(browser.document.referrer) : undefined;
    const referrer = cleanReferrer && options.referrerPolicy === "origin"
      ? new URL(cleanReferrer).origin + "/" : cleanReferrer;
    const event: AnalyticsEvent = {
      id: uuid(),
      type,
      timestamp: new Date(now).toISOString(),
      url,
      ...(referrer ? { referrer } : {}),
      ...(Object.keys(campaign).length ? { campaign } : {}),
      ...(attributionVersion ? { attributionVersion: 1 as const } : {}),
      ...(attributionEntry ? { attributionEntry: true as const } : {}),
      ...(tags === "invalid" ? { campaignMalformed: true as const } : tags ? { campaignV2: tags } : {}),
      ...(entryGeoRevision !== undefined ? { geoConsent: true as const } : {}),
      ...(name ? { name: name.trim() } : {}),
      device: classifyDevice(browser.navigator?.userAgent),
    };
    if (versionTwo) {
      event.observationVersion = 2;
      const token = consentGeneration;
      if (token) {
        const eligibility = conversionGrant ?? conversionToken();
        const currentGeneration = generation;
        preparingCount++;
        preparing = preparing.then(async () => {
          const current = () => currentGeneration === generation && allowed() && identityToken() === token;
          if (!current()) return;
          const identity = await updateIdentity(browser, identityKey, true, (previous) => {
            if (!current()) return undefined;
            const visitor =
              previous?.consentGeneration === token &&
              previous.expiresAt > now &&
              previous.expiresAt <= now + VISITOR_TTL_MS + 300_000
                ? previous
                : undefined;
            const session = visitor && now - visitor.lastActivityAt < SESSION_IDLE_MS ? visitor : undefined;
            return {
              consentGeneration: token,
              expiresAt: visitor?.expiresAt ?? now + VISITOR_TTL_MS,
              lastActivityAt: Math.max(now, session?.lastActivityAt ?? now),
              visitorId: visitor?.visitorId ?? uuid(),
              sessionId: session?.sessionId ?? uuid(),
              sessionSequence: (session?.sessionSequence ?? 0) + 1,
            };
          });
          if (!current() || (conversionGrant && (!identity || conversionToken() !== conversionGrant))) return;
          if (identity) {
            event.visitorId = identity.visitorId;
            event.sessionId = identity.sessionId;
            event.sessionSequence = identity.sessionSequence;
          }
          if (identity && eligibility && conversionToken() === eligibility) {
            event.conversionEligible = true;
          }
          queue.push({
            attempts: 0,
            event,
            geoRevision: entryGeoRevision,
            ...(event.conversionEligible && { conversionGrant: eligibility! }),
            ...(conversionGrant && { contextRequest: true }),
          });
          schedule();
        }).finally(() => {
          if (currentGeneration === generation) preparingCount--;
        });
        return event.id;
      }
    } else {
      if (options.sessions && granted) {
        if (!sessionId || now - sessionLastSeen >= SESSION_IDLE_MS) sessionId = uuid();
        sessionLastSeen = now;
        event.sessionId = sessionId;
      }
      if (options.visitors && granted) {
        visitorId ??= uuid();
        event.visitorId = visitorId;
      }
    }
    queue.push({ attempts: 0, event, geoRevision: entryGeoRevision });
    schedule();
    return event.id;
  }
  function pageview() {
    if (versionTwo) {
      resetIdentity(false);
      const url = pageUrl();
      if (url !== documentEntry) entryAvailable = false;
      if (latestRoute !== url) {
        latestRoute = url;
        lastPage = undefined;
        lastPageEventId = undefined;
        lastPageSent = false;
        deferredPage = false;
      }
      if (!url || !allowed() || url === lastPage) return;
      const captured = capture("pageview", undefined, url);
      if (captured) {
        lastPage = url;
        lastPageEventId = captured;
      }
      deferredPage = !captured;
      return;
    }
    if (!allowed()) return;
    const url = pageUrl();
    if (!url || url === lastPage) return;
    lastPage = url;
    capture("pageview", undefined, url);
  }
  async function flush(): Promise<void> {
    resetIdentity(false);
    if (versionTwo && preparingCount) await preparing;
    if (!allowed() || active || !queue.length || retryNotBefore > Date.now()) return;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    const batch: Pending[] = [];
    const bodyFor = (items: Pending[]) => JSON.stringify({
      trackingId: options.trackingId,
      consent: granted,
      events: items.map((item) => item.event),
    });
    // The collector caps bytes as well as event count.
    while (queue.length && batch.length < BATCH_SIZE) {
      const size = new TextEncoder().encode(bodyFor([...batch, queue[0]])).byteLength;
      if (size > MAX_BATCH_BYTES) break;
      batch.push(queue.shift()!);
    }
    if (!batch.length) {
      queue.shift();
      schedule();
      return;
    }
    const controller = new AbortController();
    const currentGeneration = generation;
    const current = () =>
      currentGeneration === generation && allowed() && (!versionTwo || identityToken() === consentGeneration);
    active = controller;
    activeBatchSize = versionTwo ? batch.length : 0;
    let retryDelay = 0;
    let transportPaused = false;
    async function send(items: Pending[]): Promise<Pending[]> {
      if (!current()) return [];
      const grant = conversionToken();
      items = items.filter(({ contextRequest, conversionGrant }) => !contextRequest || conversionGrant === grant);
      for (const item of items) {
        if (item.conversionGrant !== grant) delete item.event.conversionEligible;
        if (item.event.geoConsent && (item.geoRevision !== geoRevision || !geographyAllowed()))
          delete item.event.geoConsent;
      }
      if (!items.length) return [];
      if (controller.signal.aborted || transportPaused) return items;
      try {
        activeWithGeo = items.some(({ event }) => event.geoConsent);
        if (items.some(({ event }) => event.id === lastPageEventId)) lastPageSent = true;
        const response = await browser.fetch(sendUrl, {
          method: "POST",
          mode: "cors",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          headers: { "Content-Type": "application/json" },
          ...(versionTwo && { keepalive: true }),
          signal: controller.signal,
          body: bodyFor(items),
        });
        if (response.status === 202 && current()) {
          const activeGrant = conversionToken();
          for (const { contextRequest, conversionGrant, event } of items) {
            if (contextRequest && conversionGrant === activeGrant) {
              conversionReceipts.get(event.id)?.({ eventId: event.id, origin: new URL(event.url).origin });
            }
          }
        }
        if (response.status === 408 || response.status === 429 || response.status >= 500) {
          transportPaused = true;
          if (versionTwo) retryDelay = Math.max(retryDelay, retryAfterMs(response.headers?.get("retry-after"), Date.now()));
          return items.filter((item) => ++item.attempts < MAX_ATTEMPTS);
        }
        // Permanent per-item failures can reject the whole batch. Bisect only the
        // recognized responses, stopping at one item without consuming transient retries.
        const error = versionTwo && items.length > 1 && response.status === 400
          ? (await response.json?.().catch(() => undefined))?.error
          : undefined;
        if (versionTwo && current() && items.length > 1 && (
          response.status === 413 || isolatableErrors.has(error)
        )) {
          const middle = Math.floor(items.length / 2);
          const left = await send(items.slice(0, middle));
          const right = await send(items.slice(middle));
          return [...left, ...right];
        }
        return [];
      } catch {
        transportPaused = true;
        return items.filter((item) => ++item.attempts < MAX_ATTEMPTS);
      } finally {
        if (active === controller) activeWithGeo = false;
      }
    }
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const retries = await send(batch);
      if (!current()) return;
      const delay = transportPaused
        ? Math.max(retryDelay, Math.min(30000, 1000 * 2 ** (retries[0]?.attempts || 1)))
        : 1000;
      if (versionTwo && transportPaused) retryNotBefore = Date.now() + delay;
      queue = [...retries, ...queue].slice(0, MAX_QUEUE);
      active = undefined;
      activeBatchSize = 0;
      if (deferredPage && hasSpace()) pageview();
      const awaitingContext = queue.some(({ event }) => conversionReceipts.has(event.id));
      schedule(awaitingContext && !transportPaused ? 0 : delay);
    } finally {
      clearTimeout(timeout);
      if (active === controller) {
        active = undefined;
        activeBatchSize = 0;
      }
    }
  }
  const pagehide = () => { void flush(); };
  if (versionTwo) browser.addEventListener("pagehide", pagehide);
  const originalPush = browser.history.pushState;
  const originalReplace = browser.history.replaceState;
  const push: History["pushState"] = function (data, unused, url) {
    originalPush.call(browser.history, data, unused, url);
    pageview();
  };
  const replace: History["replaceState"] = function (data, unused, url) {
    originalReplace.call(browser.history, data, unused, url);
    pageview();
  };
  if (options.automaticPageviews !== false) {
    browser.history.pushState = push;
    browser.history.replaceState = replace;
    browser.addEventListener("popstate", pageview);
    if (options.hashRouting) browser.addEventListener("hashchange", pageview);
  }
  const click = (event: Event) => {
    const target = event.target as Element | null;
    const link =
      target && typeof target.closest === "function"
        ? target.closest("a[href]")
        : null;
    if (!link || !allowed()) return;
    try {
      const destination = new URL(
        link.getAttribute("href")!,
        browser.location.href,
      );
      if (
        /^https?:$/.test(destination.protocol) &&
        destination.origin !== browser.location.origin
      )
        capture("outbound", destination.hostname);
    } catch {
      /* Invalid links are not analytics events. */
    }
  };
  if (options.automaticOutbound !== false) browser.document.addEventListener("click", click);
  function clear(preservePageview = false) {
    generation++;
    queue = [];
    preparing = Promise.resolve();
    preparingCount = 0;
    retryNotBefore = 0;
    for (const resolve of conversionReceipts.values()) resolve(null);
    deferredPage = false;
    if (timer) clearTimeout(timer);
    timer = undefined;
    active?.abort();
    active = undefined;
    activeBatchSize = 0;
    activeWithGeo = false;
    sessionId = undefined;
    visitorId = undefined;
    if (!preservePageview) {
      latestRoute = undefined;
      lastPage = undefined;
      lastPageEventId = undefined;
      lastPageSent = false;
    }
  }
  if (options.automaticPageviews !== false) pageview();
  return {
    grantConsent() {
      if (destroyed || (granted && !revoked)) return;
      granted = true;
      revoked = false;
      resetIdentity(false);
      if (options.automaticPageviews !== false) pageview();
    },
    revokeConsent() {
      const previous = consentGeneration;
      granted = false;
      revoked = true;
      if (versionTwo) resetIdentity(true, previous);
      else clear();
    },
    revokeGeography,
    resetIdentity() { resetIdentity(); },
    standardEvent(name: BrowserStandardEvent) {
      if (!browserStandardEvents.includes(name))
        throw new Error("BACKEND_OR_UNKNOWN_STANDARD_EVENT");
      capture("event", name);
    },
    event(name: string) {
      capture("event", name);
    },
    pageview,
    async captureConversionContext(name: string): Promise<AnalyticsBrowserContext | null> {
      const grant = conversionToken();
      if (!grant) return null;
      const eventId = capture("event", name, pageUrl(), grant);
      if (!eventId) return null;
      const receipt = await new Promise<AnalyticsBrowserContext | null>((resolve) => {
        const finish = (result: AnalyticsBrowserContext | null) => {
          clearTimeout(timeout);
          conversionReceipts.delete(eventId);
          resolve(result);
        };
        const timeout = setTimeout(() => finish(null), CONVERSION_RECEIPT_WAIT_MS);
        conversionReceipts.set(eventId, finish);
        void flush().catch(() => finish(null));
      });
      return conversionToken() === grant ? receipt : null;
    },
    flush,
    destroy() {
      destroyed = true;
      clear();
      browser.removeEventListener("pagehide", pagehide);
      browser.removeEventListener("popstate", pageview);
      browser.removeEventListener("hashchange", pageview);
      browser.document.removeEventListener("click", click);
      if (browser.history.pushState === push)
        browser.history.pushState = originalPush;
      if (browser.history.replaceState === replace)
        browser.history.replaceState = originalReplace;
    },
  };
}
