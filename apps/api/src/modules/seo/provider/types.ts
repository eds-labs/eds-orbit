import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";

export const seoDimensions = [
  "date",
  "page",
  "query",
  "country",
  "device",
] as const;
export type SeoDimension = (typeof seoDimensions)[number];

export type SeoProperty = { externalId: string; label: string };
export type SeoPerformanceRow = {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};
export type SeoPerformance = { rows: SeoPerformanceRow[] };
export type SeoPerformanceInput = {
  connectionId: string;
  externalId: string;
  startDate: string;
  endDate: string;
  dimension?: SeoDimension;
  limit?: number;
  startRow?: number;
  searchType?: "web" | "image" | "video" | "news" | "discover" | "googleNews";
  country?: string;
  device?: "DESKTOP" | "MOBILE" | "TABLET";
  query?: string;
  page?: string;
};
export type SeoPreparedRead<T> = (() => Promise<T>) & { cacheKey?: string };
export type SeoSitemap = {
  path: string;
  lastSubmitted?: string;
  lastDownloaded?: string;
  isPending?: boolean;
  isSitemapsIndex?: boolean;
  type?: string;
  warnings?: string;
  errors?: string;
  contents?: Array<{ type?: string; submitted?: string; indexed?: string }>;
};
export type SeoInspection = {
  inspectionResultLink?: string;
  indexStatusResult?: {
    verdict?: string;
    coverageState?: string;
    robotsTxtState?: string;
    indexingState?: string;
    lastCrawlTime?: string;
    pageFetchState?: string;
    googleCanonical?: string;
    userCanonical?: string;
    sitemap?: string[];
    referringUrls?: string[];
    crawledAs?: string;
  };
};
export type SeoProviderStatus = {
  appReady: boolean;
  connections: Array<{ id: string; label: string; unavailable: boolean }>;
};

export type SeoSearchPerformanceCapability = {
  preparePerformance(
    tx: DbTx,
    scope: Scope,
    input: SeoPerformanceInput,
  ): Promise<SeoPreparedRead<SeoPerformance>>;
};

/**
 * The module resolves provider calls in the project's authorized transaction.
 * The prepared work runs after commit so the project lock is never held
 * while waiting for a provider.
 */
export type SeoProvider = SeoSearchPerformanceCapability & {
  id: string;
  status(tx: DbTx, scope: Scope): Promise<SeoProviderStatus>;
  disconnect(tx: DbTx, scope: Scope, connectionId: string): Promise<void>;
  preparePropertyListing(
    tx: DbTx,
    scope: Scope,
    connectionId: string,
  ): Promise<() => Promise<SeoProperty[]>>;
  prepareSitemaps?(
    tx: DbTx,
    scope: Scope,
    input: { connectionId: string; externalId: string },
  ): Promise<SeoPreparedRead<{ sitemaps: SeoSitemap[] }>>;
  prepareInspection?(
    tx: DbTx,
    scope: Scope,
    input: { connectionId: string; externalId: string; url: string },
  ): Promise<SeoPreparedRead<{ inspection: SeoInspection }>>;
};

/** An optional connection flow for providers that authorize through a browser. */
export type SeoOAuthProvider<Attempt> = SeoProvider & {
  beginConnect(
    tx: DbTx,
    scope: Scope,
    accountConnectionId?: string,
  ): Promise<{ authorizeUrl: string }>;
  consumeState(tx: DbTx, scope: Scope, state: string): Promise<Attempt>;
  finishConnect(
    scope: Scope,
    input: { code: string; attempt: Attempt },
  ): Promise<{ connectionId: string }>;
};
