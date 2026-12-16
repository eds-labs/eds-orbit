export const browserStandardEvents = [
  "registration",
  "download",
  "store_click",
  "lead_created",
  "cart_abandoned",
] as const;
export type BrowserStandardEvent = (typeof browserStandardEvents)[number];
/** Browser-only, dependency-free native analytics client. Never persists browser data. */
export type AnalyticsEvent = {
  id: string;
  type: "pageview" | "event" | "outbound";
  timestamp: string;
  url: string;
  referrer?: string;
  name?: string;
  sessionId?: string;
  visitorId?: string;
  device?: DeviceClassification;
  campaign?: { source?: string; medium?: string; name?: string };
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

type Pending = { event: AnalyticsEvent; attempts: number };
const BATCH_SIZE = 20;
const MAX_BATCH_BYTES = 60_000;
const MAX_QUEUE = 100;
const MAX_ATTEMPTS = 4;
const SESSION_IDLE_MS = 30 * 60 * 1000;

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
  let granted = false;
  let revoked = false;
  let destroyed = false;
  let queue: Pending[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  let sessionId: string | undefined;
  let visitorId: string | undefined;
  let sessionLastSeen = 0;
  let lastPage: string | undefined;
  let generation = 0;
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
  function schedule(delay = 1000) {
    if (!timer && !active && queue.length && allowed())
      timer = setTimeout(() => {
        timer = undefined;
        void flush();
      }, delay);
  }
  function pageUrl() {
    const url = new URL(browser.location.href);
    if (options.hashRouting && /^#\/(?!\/)/.test(url.hash)) {
      const route = new URL(url.hash.slice(1), url.origin);
      if (route.origin !== url.origin) return undefined;
      url.pathname = url.pathname.replace(/\/$/, "") + route.pathname;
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
  function capture(type: AnalyticsEvent["type"], name?: string) {
    if (
      !allowed() ||
      (type === "event" &&
        options.eventAllowlist &&
        !options.eventAllowlist.includes(name ?? ""))
    )
      return;
    const url = pageUrl();
    if (
      !url ||
      (name !== undefined &&
        (!name.trim() ||
          name.length > 100 ||
          !/^[\p{L}\p{N} _.-]+$/u.test(name)))
    )
      return;
    if (queue.length >= MAX_QUEUE) return;
    const now = Date.now();
    if (options.sessions && granted) {
      if (!sessionId || now - sessionLastSeen >= SESSION_IDLE_MS)
        sessionId = uuid();
      sessionLastSeen = now;
    }
    if (options.visitors && granted && !visitorId) visitorId = uuid();
    const params = new URL(browser.location.href).searchParams;
    const campaign: NonNullable<AnalyticsEvent["campaign"]> = {};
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
    const cleanReferrer = sanitizedUrl(browser.document.referrer);
    const referrer = cleanReferrer && options.referrerPolicy === "origin"
      ? new URL(cleanReferrer).origin + "/" : cleanReferrer;
    queue.push({
      attempts: 0,
      event: {
        id: uuid(),
        type,
        timestamp: new Date(now).toISOString(),
        url,
        ...(referrer ? { referrer } : {}),
        ...(Object.keys(campaign).length ? { campaign } : {}),
        ...(name ? { name: name.trim() } : {}),
        ...(sessionId && granted ? { sessionId } : {}),
        ...(visitorId && granted ? { visitorId } : {}),
        device: classifyDevice(browser.navigator?.userAgent),
      },
    });
    schedule();
  }
  function pageview() {
    if (!allowed()) return;
    const url = pageUrl();
    if (!url || url === lastPage) return;
    lastPage = url;
    capture("pageview");
  }
  async function flush(): Promise<void> {
    if (!allowed() || active || !queue.length) return;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    const batch: Pending[] = [];
    // The collector caps bytes as well as event count. Long valid URLs must
    // split into additional batches instead of losing the entire request.
    while (queue.length && batch.length < BATCH_SIZE) {
      const events = [...batch, queue[0]].map((item) => item.event);
      const size = new TextEncoder().encode(
        JSON.stringify({
          trackingId: options.trackingId,
          consent: granted,
          events,
        }),
      ).byteLength;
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
    active = controller;
    let retry = false;
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await browser.fetch(sendUrl, {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          trackingId: options.trackingId,
          consent: granted,
          events: batch.map((item) => item.event),
        }),
      });
      retry =
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500;
    } catch {
      retry = true;
    } finally {
      clearTimeout(timeout);
      if (active === controller) active = undefined;
      if (currentGeneration === generation && allowed()) {
        if (retry)
          queue = [
            ...batch.filter((item) => ++item.attempts < MAX_ATTEMPTS),
            ...queue,
          ].slice(0, MAX_QUEUE);
        schedule(
          retry ? Math.min(30000, 1000 * 2 ** (batch[0]?.attempts ?? 1)) : 1000,
        );
      }
    }
  }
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
  function clear() {
    generation++;
    queue = [];
    if (timer) clearTimeout(timer);
    timer = undefined;
    active?.abort();
    active = undefined;
    sessionId = undefined;
    visitorId = undefined;
    lastPage = undefined;
  }
  if (options.automaticPageviews !== false) pageview();
  return {
    grantConsent() {
      if (destroyed || (granted && !revoked)) return;
      granted = true;
      revoked = false;
      if (options.automaticPageviews !== false) pageview();
    },
    revokeConsent() {
      granted = false;
      revoked = true;
      clear();
    },
    standardEvent(name: BrowserStandardEvent) {
      if (!browserStandardEvents.includes(name))
        throw new Error("BACKEND_OR_UNKNOWN_STANDARD_EVENT");
      capture("event", name);
    },
    event(name: string) {
      capture("event", name);
    },
    pageview,
    flush,
    destroy() {
      destroyed = true;
      clear();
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
