import { useCallback, useEffect, useRef, useState } from "react";
import type { EntityView } from "../../../../packages/schemas/src/index";
import type { Locale } from "./i18n";
export type Entity = EntityView;
export type Project = {
  setupPath?: string;
  id: string;
  workspaceId: string;
  name: string;
  timezone: string;
  /** The default content language (a language tag), one of contentLanguages. */
  language: string;
  /** The project's content languages; absent from an API before 2026-10-25. */
  contentLanguages?: string[];
  /** Public profile links [{type,label,url}]; not publishing channels. */
  links?: unknown;
  mode: string;
  paused: boolean;
  archivedAt?: string | null;
  generation: number;
  role?: "owner" | "editor" | "viewer";
};
export type Identity = {
  user: { id: string; name: string; email: string; locale?: Locale | null };
  projects: Project[];
  workspaces: Array<{
    id: string;
    name: string;
    role?: string;
    /** May open the organization settings (ADR 0013). */
    canManage?: boolean;
  }>;
  /** A system administrator (ADR 0013); false while the feature is off. */
  systemAdmin?: boolean;
  /** Whether the account pages exist (ORBIT_ACCOUNT). */
  account?: boolean;
  /** Whether administration and invitations exist (ORBIT_ADMINISTRATION). */
  administration?: boolean;
  /** Central connections and AI profiles (ORBIT_CONNECTIONS, ADR 0014). */
  connections?: boolean;
  /** Organization knowledge libraries (ORBIT_KNOWLEDGE_SHARES). */
  knowledgeShares?: boolean;
};
export type Dashboard = {
  project: Project;
  counts: Record<string, number>;
  exceptions: Entity[];
  publications: Entity[];
  jobs: Entity[];
  /**
   * This UTC month's AI reservations (since plan 2026-11-10 WP2 C; before,
   * all months): settled spend and what is still open, split into live
   * calls in flight, stale ones and unclear outcomes.
   */
  budget: {
    periodStart?: string;
    /** Open this month: in flight + stale + unclear. */
    reservedMicros: number;
    /** Settled this month. */
    spentMicros: number;
    inFlightMicros?: number;
    staleMicros?: number;
    unknownMicros?: number;
    dailyLimitMicros: number | null;
    monthlyLimitMicros: number | null;
  };
  readiness: {
    state: string;
    blockers: string[];
    capabilities?: Record<string, { state: string; liveBlocker?: string }>;
    actions?: Record<
      string,
      {
        state: "ready" | "blocked" | "not_configured";
        effect: "internal" | "external";
        blockers: string[];
      }
    >;
  };
};
/**
 * One thing that needs attention (UI restructure §4.1), as
 * GET /api/projects/:id/attention returns it. Hand-written like `Dashboard`;
 * the server type is apps/api/src/platform/attention/types.ts.
 */
export type AttentionItem = {
  /** Stable per object, such as "support:sla:<ticketId>". */
  id: string;
  /** The owning module, or "platform". */
  moduleId: string;
  /** Such as "support_sla_at_risk"; the web renders the text. */
  kind: string;
  severity: "critical" | "warning" | "info";
  /** For aggregated items ("2 unassigned tickets"). */
  count?: number;
  /** ISO time the item becomes worse or expires. */
  dueAt?: string;
  /** ISO time the item started waiting. */
  since?: string;
  params: Record<string, string | number | boolean>;
  /** The nav entry (route key) the item belongs to, for badges. */
  navKey: string;
  /** In-app path below /p/:id, such as "/support/tickets?ticket=<id>". */
  link: string;
};
export type AttentionResponse = {
  /** Sorted, at most 50. */
  items: AttentionItem[];
  /** Per navKey: `count ?? 1` summed over all items before the cap. */
  counts: Record<string, number>;
  status: {
    paused: boolean;
    /** The project's mode, while marketing is usable. */
    mode?: string;
    /**
     * The UTC month's AI spend and the active policy's monthly limit, for
     * owners and editors only. `limitMicros` is null without a limit and
     * absent while the policies are hidden from the member.
     */
    aiMonth?: { spentMicros: number; limitMicros?: number | null };
  };
};
export { ApiError } from "@orbit/api-client";
import { request, ApiError } from "@orbit/api-client";
/**
 * What an API answer tells the shell's session cache
 * (platform/shell/session.ts): a write may have changed the identity, and a
 * 401 means the session is gone.
 */
export type ApiEvent =
  { type: "write"; path: string } | { type: "unauthenticated" };
const apiListeners = new Set<(event: ApiEvent) => void>();
/** Hears every write and every 401 of `api`, `remove` and `patchNoContent`. */
export function onApiEvent(listener: (event: ApiEvent) => void): () => void {
  apiListeners.add(listener);
  return () => apiListeners.delete(listener);
}
function answered(path: string, method: string | undefined, status?: number) {
  const events: ApiEvent[] = [];
  if (status === 401) events.push({ type: "unauthenticated" });
  if (method && !["GET", "HEAD"].includes(method.toUpperCase()))
    events.push({ type: "write", path });
  for (const event of events)
    for (const listener of apiListeners) listener(event);
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let status: number | undefined;
  try {
    return await request<T>(`/api${path}`, options);
  } catch (e) {
    if (e instanceof ApiError) status = e.status;
    throw e;
  } finally {
    answered(path, options.method, status);
  }
}
export function post<T>(path: string, data: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: JSON.stringify(data) });
}
export function put<T>(path: string, data: unknown): Promise<T> {
  return api<T>(path, { method: "PUT", body: JSON.stringify(data) });
}
export function patch<T>(path: string, data: unknown): Promise<T> {
  return api<T>(path, { method: "PATCH", body: JSON.stringify(data) });
}
export function useResource<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [loading, setLoading] = useState(true),
    [revision, setRevision] = useState(0),
    // The path `data` was loaded for: on the first render of a new path,
    // `data` is still the previous path's until the effect clears it.
    [loadedPath, setLoadedPath] = useState<string | null>(null),
    // The path `error` belongs to; null while no request of the current
    // path has failed (`error` itself outlives a path change until the
    // effect runs, and a disabled resource keeps it).
    [errorPath, setErrorPath] = useState<string | null>(null);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    setErrorPath(null);
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    setError(null);
    api<T>(path, { signal: controller.signal })
      .then((value) => {
        setData(value);
        setLoadedPath(path);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(e);
        setErrorPath(path);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, revision]);
  return { data, error, loading, refresh, path: loadedPath, errorPath };
}
/**
 * Thrown inside a `useMutation` task to stop it without a request having
 * failed (the person cancelled a confirmation): no error, no success.
 */
export class MutationCanceled extends Error {
  constructor() {
    super("MUTATION_CANCELED");
    this.name = "MutationCanceled";
  }
}
export function useMutation(onSuccess?: () => void) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null),
    [success, setSuccess] = useState(false);
  const lock = useRef(false);
  async function run<T>(task: () => Promise<T>): Promise<T | undefined> {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError(null);
    setSuccess(false);
    try {
      const result = await task();
      setSuccess(true);
      onSuccess?.();
      return result;
    } catch (e) {
      if (e instanceof MutationCanceled) return undefined;
      setError(e instanceof Error ? e.message : "Request failed.");
      return undefined;
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return {
    run,
    pending,
    error,
    success,
    clear: () => {
      setError(null);
      setSuccess(false);
    },
  };
}
export const collectionPath = (projectId: string, name: string) =>
  `/projects/${encodeURIComponent(projectId)}/${name}`;
export const action = <T>(projectId: string, name: string, data: unknown) =>
  post<T>(collectionPath(projectId, `actions/${name}`), data);
export const value = (entity: Entity, key: string, fallback = "—") =>
  entity.data[key] === null || entity.data[key] === undefined
    ? fallback
    : String(entity.data[key]);
export const when = (
  input: unknown,
  locale = "en",
  timezone = "Europe/Berlin",
) =>
  typeof input === "string" && !Number.isNaN(Date.parse(input))
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: timezone,
      }).format(new Date(input))
    : "—";
export const usd = (micros: number | null | undefined) =>
  micros === null || micros === undefined
    ? "—"
    : new Intl.NumberFormat("en", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 2,
      }).format(micros / 1_000_000);

/**
 * Assets for the library and the pickers: without composed assignment
 * banners (R78), which are bound to their reviewed post (`boundTo`).
 */
export const libraryAssets = (items: Entity[] | undefined) =>
  (items ?? []).filter((asset) => !asset.data.boundTo);
/**
 * The types an uploaded brand asset may have: with the Creative Studio on
 * also product screenshots and images for its brand kit (R61).
 */
export const uploadAssetTypes = (creativeStudio: boolean) => [
  "logo",
  "photo",
  "background",
  "banner",
  "icon",
  ...(creativeStudio ? ["screenshot", "product"] : []),
];
/** A request whose answer the caller reads itself, told to `onApiEvent`. */
async function send(path: string, init: RequestInit): Promise<Response> {
  let status: number | undefined;
  try {
    const response = await fetch(`/api${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
    });
    status = response.status;
    return response;
  } finally {
    answered(path, init.method, status);
  }
}

/**
 * A DELETE whose success answers 204 with no body, which `api` would fail to
 * parse as JSON. Sends no Content-Type: there is no body to describe.
 */
export async function remove(path: string): Promise<void> {
  const response = await send(path, { method: "DELETE" });
  if (response.ok) return;
  const value = await response.json().catch(() => null);
  throw new ApiError(value?.error?.code ?? "REQUEST_FAILED", response.status);
}

/**
 * A PATCH whose success answers 204 with no body (`remove`'s counterpart for
 * changing a resource), so `api` cannot be used: it parses JSON.
 */
export async function patchNoContent(
  path: string,
  data: unknown,
): Promise<void> {
  const response = await send(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (response.ok) return;
  const value = await response.json().catch(() => null);
  throw new ApiError(value?.error?.code ?? "REQUEST_FAILED", response.status);
}

/** Downloads a scoped export while retaining session and API error handling. */
export async function postFile(
  path: string,
  data: unknown,
): Promise<{ blob: Blob; filename?: string }> {
  const response = await send(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/csv" },
    body: JSON.stringify(data),
  });
  if (response.ok) {
    const disposition = response.headers.get("content-disposition");
    const filename = disposition?.match(/filename="([a-z0-9._-]+\.csv)"/i)?.[1];
    return { blob: await response.blob(), filename };
  }
  const value = await response.json().catch(() => null);
  throw new ApiError(value?.error?.code ?? "REQUEST_FAILED", response.status);
}
