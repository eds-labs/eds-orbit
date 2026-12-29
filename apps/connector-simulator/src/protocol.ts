import { setTimeout as sleep } from "node:timers/promises";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type ObjectValue = { [key: string]: Json };
export type Mutation = "POST" | "PUT" | "PATCH" | "DELETE";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super("Orbit ERP API returned " + status + " (" + code + ")");
  }
}

export function asObject(value: Json | undefined): ObjectValue {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an object in the v1 response");
  }
  return value;
}

export function asString(value: Json | undefined): string {
  if (typeof value !== "string" || !value) throw new Error("Expected a non-empty v1 string");
  return value;
}

export function asArray(value: Json | undefined): Json[] {
  if (!Array.isArray(value)) throw new Error("Expected a v1 array");
  return value;
}

function safeCode(payload: Json): string {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return "HTTP_ERROR";
  const error = payload.error;
  const code = error && typeof error === "object" && !Array.isArray(error) ? error.code : payload.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,80}$/.test(code) ? code : "HTTP_ERROR";
}

function retryDelay(header: string | null, attempt: number): number {
  const numeric = header !== null && /^\d+$/.test(header);
  const hinted = header === null ? 0 : numeric ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Math.max(Number.isFinite(hinted) ? hinted : 0, 1000 * (2 ** attempt));
}

export class OrbitClient {
  readonly origin: string;

  constructor(base: string, private readonly credential: string, private readonly request = fetch) {
    const url = new URL(base);
    if (!["http:", "https:"].includes(url.protocol) || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
        || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("The simulator requires an isolated loopback Orbit base URL");
    }
    if (!credential) throw new Error("Missing simulator credential");
    this.origin = url.origin;
  }

  async send(path: string, mutation?: { method: Mutation; body: Json; idempotencyKey: string }): Promise<Json> {
    const url = new URL(path, this.origin);
    if (url.origin !== this.origin || !url.pathname.startsWith("/api/v1/")
        || url.hash || /%2f|%5c/i.test(url.pathname) || !path.startsWith("/api/v1/")) {
      throw new Error("The simulator only calls the public Orbit ERP API v1");
    }
    const headers: Record<string, string> = { authorization: "Bearer " + this.credential, accept: "application/json" };
    if (mutation) {
      headers["idempotency-key"] = mutation.idempotencyKey;
      headers["content-type"] = "application/json";
    }
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      let payload: Json;
      try {
        response = await this.request(url, {
          method: mutation?.method ?? "GET", headers,
          ...(mutation && { body: JSON.stringify(mutation.body) }),
          redirect: "error", signal: AbortSignal.timeout(45_000),
        });
        payload = await response.json() as Json;
      } catch {
        if (attempt >= 2) throw new Error("Orbit ERP API response could not be read");
        await sleep(retryDelay(null, attempt));
        continue;
      }
      if (response.ok) return payload;
      if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
        const retryAfter = response.headers.get("retry-after");
        // The per-key v1 limiter can return 429 without the per-IP limiter's headers.
        const delay = response.status === 429 && retryAfter === null ? 61_000 : retryDelay(retryAfter, attempt);
        if (delay <= 120_000) {
          await sleep(delay);
          continue;
        }
      }
      throw new ApiError(response.status, safeCode(payload));
    }
  }
}

const lifecycle = ["shipping_methods", "payment_methods", "shipments", "payments", "fees", "refunds", "cancellations", "returns"] as const;
export type Feed = "channel-profile" | "article-listing" | "content" | "price" | "stock" | typeof lifecycle[number];
export type Role = "publication" | "stockAndIntake" | "followUp";
export const feeds: readonly Feed[] = ["channel-profile", "article-listing", "content", "price", "stock", ...lifecycle];

export function feedProtocol(feed: Feed) {
  switch (feed) {
    case "channel-profile": return { route: "sync", role: "publication", pages: "/items", pageCursor: "cursor", full: true, deltaStream: true, reconcile: true, pageSize: 100 } as const;
    case "article-listing": return { route: "catalog-sync", role: "publication", pages: "/items", pageCursor: "cursor", full: true, deltaStream: true, reconcile: true, pageSize: 100 } as const;
    case "content": return { route: "content-sync", role: "publication", pages: "/items", pageCursor: "cursor", full: false, deltaStream: true, reconcile: true, pageSize: 100 } as const;
    case "price": return { route: "price-sync", role: "publication", pages: "/items", pageCursor: "cursor", full: true, deltaStream: true, reconcile: true, pageSize: 100 } as const;
    case "stock": return { route: "stock-sync", role: "stockAndIntake", pages: "", pageCursor: "cursor", full: true, deltaStream: false, reconcile: false, pageSize: 25 } as const;
    default: {
      if (!(lifecycle as readonly string[]).includes(feed)) throw new Error("Unknown Commerce stream");
      return { route: "lifecycle-sync/" + feed, role: "followUp", pages: "/items", pageCursor: "after",
        full: true, deltaStream: false, reconcile: true, pageSize: 100 } as const;
    }
  }
}

export function feedResource(feed: Feed, item: ObjectValue) {
  const id = asString(item.resourceId);
  return (feed === "channel-profile" ? feed : asString(item.kind)) + ":" + id;
}
