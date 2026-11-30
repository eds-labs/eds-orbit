import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SeoPeriod } from "./report-contract.ts";
import { resolveSeoPeriods, seoReportInput } from "./report-contract.ts";
import {
  readSeoIndexing,
  readSeoPerformance,
  readSeoSitemaps,
} from "./service.ts";
import type { SeoIdentity } from "./intelligence-store.ts";
import {
  seoBindingKey,
  seoDailyRetentionCutoff,
  shiftSeoDay,
} from "./intelligence-store.ts";
import type { SeoSettings } from "./intelligence-contract.ts";
import type { SeoPerformanceRow } from "./provider/types.ts";
import { z } from "zod";

export function syncWindows(endDate: string, days: number) {
  const earliest = shiftSeoDay(endDate, 1 - days);
  const windows: SeoPeriod[] = [];
  for (let end = endDate; end >= earliest;) {
    const startDate = [earliest, shiftSeoDay(end, -27)].sort()[1]!;
    windows.push({ startDate, endDate: end });
    end = shiftSeoDay(startDate, -1);
  }
  return windows;
}

export function aggregateSeoDays(
  rows: Pick<SeoPerformanceRow, "clicks" | "impressions" | "position">[],
) {
  if (!rows.length) return null;
  let clicks = 0,
    impressions = 0,
    positionSum = 0;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
    positionSum += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: impressions ? positionSum / impressions : null,
  };
}

type SyncSession = {
  actor: Scope;
  identity: SeoIdentity;
  options: { historyDays?: number };
  progress: unknown;
  settings: SeoSettings;
  charge(): Promise<void>;
  persist<T>(fn: (tx: DbTx, settings: SeoSettings) => Promise<T>): Promise<T>;
  checkpoint(progress: Record<string, string | number>): Promise<void>;
};

const syncProgress = z.object({
  plannedEnd: z.iso.date().optional(),
  plannedDays: z.int().min(7).max(488).optional(),
  completedWindows: z.int().min(0).max(18).default(0),
});

export async function syncSeoData(run: SyncSession) {
  const { actor, identity, options, settings } = run;
  const periods = resolveSeoPeriods(seoReportInput.parse({ preset: 7 }));
  const resume = syncProgress.parse(run.progress);
  const endDate = resume.plannedEnd ?? periods.period.endDate;
  const existing = await run.persist((tx) =>
    tx.seoSnapshot.findFirst({
      where: { ...identity, kind: "sync_complete", key: "web" },
    }),
  );
  const retention = settings.retentionDays;
  // Resume the same partition plan. A reduced retention limit still applies at write time.
  const days =
    resume.plannedDays ??
    Math.min(options.historyDays ?? (existing ? 7 : 90), retention);
  const windows = syncWindows(endDate, days);
  const progress = {
    plannedEnd: endDate,
    plannedDays: days,
    completedWindows: resume.completedWindows,
    totalWindows: windows.length,
  };
  await run.checkpoint(progress);
  for (const window of windows.slice(resume.completedWindows)) {
    await run.charge();
    const report = await readSeoPerformance(
      actor,
      identity.websiteId,
      {
        ...window,
        provider: identity.provider,
        searchType: "web",
        dimension: "date",
        limit: 90,
      },
      false,
    );
    const fetchedAt = new Date(report.fetchedAt);
    const rows = report.rows.filter(
      ({ keys }) =>
        keys.length === 1 &&
        z.iso.date().safeParse(keys[0]).success &&
        keys[0]! >= window.startDate &&
        keys[0]! <= window.endDate,
    );
    await run.persist(async (tx, latest) => {
      const cutoff = seoDailyRetentionCutoff(latest.retentionDays);
      for (const {
        keys: [day],
        clicks,
        impressions,
        position,
      } of rows) {
        if (!day || day < cutoff) continue;
        const key = { ...identity, day };
        const values = { clicks, impressions, position, fetchedAt };
        await tx.seoPerformanceDaily.upsert({
          where: {
            workspaceId_projectId_websiteId_bindingId_day: {
              ...seoBindingKey(identity),
              day,
            },
          },
          create: { ...key, ...values },
          update: values,
        });
      }
    });
    progress.completedWindows++;
    await run.checkpoint(progress);
  }

  const lookback = { startDate: shiftSeoDay(endDate, -27), endDate };
  const periodKey = lookback.startDate + ":" + lookback.endDate;
  const snapshot = async (
    kind: string,
    key: string,
    value: unknown,
    fetchedAt: string,
  ) =>
    run.persist(async (tx, latest) => {
      if (kind === "query" && !latest.keywordRetentionDays) return;
      const id = { ...identity, kind, key };
      const content = {
        value: JSON.parse(JSON.stringify(value)),
        fetchedAt: new Date(fetchedAt),
      };
      await tx.seoSnapshot.upsert({
        where: {
          workspaceId_projectId_websiteId_bindingId_kind_key: {
            ...seoBindingKey(identity),
            kind,
            key,
          },
        },
        create: { ...id, ...content },
        update: content,
      });
    });
  await run.charge();
  const pages = await readSeoPerformance(actor, identity.websiteId, {
    ...lookback,
    provider: identity.provider,
    searchType: "web",
    dimension: "page",
    limit: 100,
  });
  await snapshot("page", periodKey, pages.rows, pages.fetchedAt);
  if (settings.keywordRetentionDays) {
    await run.charge();
    const report = await readSeoPerformance(actor, identity.websiteId, {
      ...lookback,
      provider: identity.provider,
      searchType: "web",
      dimension: "query",
      limit: 100,
    });
    await snapshot("query", periodKey, report.rows, report.fetchedAt);
  }
  const warnings: string[] = [];
  try {
    await run.charge();
    const sitemaps = await readSeoSitemaps(
      actor,
      identity.websiteId,
      identity.provider,
    );
    await snapshot(
      "sitemap",
      "latest",
      sitemaps.sitemaps.slice(0, 50),
      sitemaps.fetchedAt,
    );
  } catch {
    warnings.push("SEO_SYNC_SITEMAPS_UNAVAILABLE");
  }
  for (const row of pages.rows.slice(0, 3)) {
    const url = row.keys[0];
    if (!url) continue;
    try {
      await run.charge();
      const inspection = await readSeoIndexing(
        actor,
        identity.websiteId,
        url,
        identity.provider,
      );
      await snapshot(
        "inspection",
        url,
        inspection.inspection.indexStatusResult ?? {},
        inspection.fetchedAt,
      );
    } catch {
      if (!warnings.includes("SEO_SYNC_INSPECTION_PARTIAL"))
        warnings.push("SEO_SYNC_INSPECTION_PARTIAL");
    }
  }
  await snapshot(
    "sync_complete",
    "web",
    {
      requested: { startDate: shiftSeoDay(endDate, 1 - days), endDate },
      warnings,
    },
    new Date().toISOString(),
  );
  return { ...progress, warnings };
}
