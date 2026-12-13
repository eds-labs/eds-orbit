import { createHash } from "node:crypto";
import { z } from "zod";
import {
  type BacklinkProviderInput,
  type BacklinkResult,
  maxBacklinkHistoryDays,
  maxBacklinkRows,
} from "../advanced-backlink-contract.ts";
import type { SeoKeywordCredentials, SeoProviderCost } from "./capabilities.ts";
import {
  DATAFORSEO,
  dataForSeoDomain,
  dataForSeoUpdatedAt,
  invalidDataForSeoInput,
} from "./dataforseo.ts";
import {
  type DataForSeoLiveEndpoint,
  executeDataForSeoRequest,
} from "./dataforseo-transport.ts";

export const DATAFORSEO_BACKLINK_PRICING_VERSION = "backlinks-live-2026-12-13";
const utcDayMs = 86_400_000;
const taskPriceMicros = 24_000;
const returnedRowPriceMicros = 36;

function dateRows(period: BacklinkProviderInput["period"]) {
  if (!period) return invalidDataForSeoInput();
  const result =
    Math.round((Date.parse(period.to) - Date.parse(period.from)) / utcDayMs) +
    1;
  if (
    !Number.isInteger(result) ||
    result < 1 ||
    result > maxBacklinkHistoryDays + 1
  )
    return invalidDataForSeoInput();
  return result;
}

export function estimateDataForSeoBacklinks(input: BacklinkProviderInput) {
  const count = input.mode === "history" ? dateRows(input.period) : input.limit;
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    (input.mode !== "history" && count > maxBacklinkRows)
  )
    return invalidDataForSeoInput();
  return taskPriceMicros + returnedRowPriceMicros * count;
}

function requestPlan(input: BacklinkProviderInput): {
  endpoint: DataForSeoLiveEndpoint;
  payload: Record<string, unknown>;
} {
  const common = { rank_scale: "one_thousand" };
  if (input.mode === "history" && input.period) {
    return {
      endpoint: "backlinks/history/live",
      payload: {
        ...common,
        target: input.target,
        date_from: input.period.from,
        date_to: input.period.to,
      },
    };
  }
  const compact = {
    ...common,
    include_subdomains: false,
    exclude_internal_backlinks: true,
    limit: input.limit,
  };
  if (input.mode === "gap" && input.competitor) {
    return {
      endpoint: "backlinks/domain_intersection/live",
      payload: {
        ...compact,
        targets: { "1": input.competitor },
        exclude_targets: [input.domain],
        order_by: ["1.rank,desc"],
      },
    };
  }
  if (input.mode === "domains") {
    return {
      endpoint: "backlinks/referring_domains/live",
      payload: { ...compact, target: input.target, order_by: ["rank,desc"] },
    };
  }
  if (input.mode === "links") {
    return {
      endpoint: "backlinks/backlinks/live",
      payload: {
        ...compact,
        target: input.target,
        mode: "as_is",
        backlinks_status_type: input.state === "new" ? "live" : input.state,
        ...(input.state === "new" ? { filters: ["is_new", "=", true] } : {}),
        order_by: ["rank,desc"],
      },
    };
  }
  return invalidDataForSeoInput();
}

const count = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER)
  .nullish();
const rank = z.number().int().nonnegative().max(1000).nullish();
const spamScore = z.number().nonnegative().max(100).nullish();
const vendorText = z.string().max(8192).nullish();
const httpStatus = z.number().int().min(100).max(599).nullish();
const domainRow = z.object({
  domain: vendorText,
  target: vendorText,
  first_seen: vendorText,
  lost_date: vendorText,
  backlinks: count,
  rank,
  backlinks_spam_score: spamScore,
});
const gapRow = z.object({ domain_intersection: z.object({ "1": domainRow }) });
const linkRow = z.object({
  url_from: vendorText,
  url_to: vendorText,
  domain_from: vendorText,
  anchor: vendorText,
  attributes: z.array(z.string().max(80)).max(30).nullish(),
  dofollow: z.boolean().nullish(),
  is_new: z.boolean().nullish(),
  is_lost: z.boolean().nullish(),
  is_broken: z.boolean().nullish(),
  first_seen: vendorText,
  last_seen: vendorText,
  rank,
  domain_from_rank: rank,
  backlink_spam_score: spamScore,
  url_to_status_code: httpStatus,
});
const historyRow = z.object({
  date: z.iso.date(),
  backlinks: count,
  referring_domains: count,
  new_backlinks: count,
  lost_backlinks: count,
  new_referring_domains: count,
  lost_referring_domains: count,
});
const response = z.object({
  target: vendorText,
  targets: z.object({ "1": vendorText }).nullish(),
  total_count: count,
  items_count: count,
  date_from: z.iso.date().nullish(),
  date_to: z.iso.date().nullish(),
  items: z
    .array(z.unknown())
    .max(maxBacklinkHistoryDays + 1)
    .nullish(),
});

function matchingDomain(domain: string) {
  return domain.replace(/^www\./, "");
}
function asDomain(value: string | null | undefined) {
  try {
    return value ? dataForSeoDomain(value) : null;
  } catch {
    return null;
  }
}
function safeUrl(value: string | null | undefined) {
  if (!value || value.length > 2048 || /\p{C}/u.test(value)) return null;
  const url = URL.parse(value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !asDomain(url.hostname)
  )
    return null;
  url.search = "";
  url.hash = "";
  return url.href;
}
function boundedText(value: string | null | undefined) {
  return value?.replace(/\p{C}/gu, " ").trim().slice(0, 240) || null;
}
function opportunityKey(parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function normalizedLink(
  row: unknown,
  input: BacklinkProviderInput,
): BacklinkResult["links"][number] | null {
  const parsed = linkRow.safeParse(row);
  if (!parsed.success) return null;
  const data = parsed.data;
  const sourceUrl = safeUrl(data.url_from);
  const targetUrl = safeUrl(data.url_to);
  if (!sourceUrl || !targetUrl) return null;
  const sourceDomain = new URL(sourceUrl).hostname;
  if (
    data.domain_from &&
    matchingDomain(asDomain(data.domain_from) ?? "") !==
      matchingDomain(sourceDomain)
  )
    return null;
  if (
    input.scope === "page"
      ? targetUrl !== input.target
      : matchingDomain(new URL(targetUrl).hostname) !==
        matchingDomain(input.target)
  )
    return null;
  if (
    (input.state === "new" && data.is_new !== true) ||
    (input.state === "lost" && data.is_lost !== true)
  )
    return null;
  return {
    sourceUrl,
    targetUrl,
    sourceDomain,
    anchor: boundedText(data.anchor),
    attributes: [
      ...new Set(
        (data.attributes ?? [])
          .map((attribute) => attribute.toLowerCase())
          .filter((value) => /^[a-z][a-z0-9_-]{0,39}$/.test(value)),
      ),
    ].slice(0, 12),
    doFollow: data.dofollow ?? null,
    isNew: data.is_new ?? null,
    isLost: data.is_lost ?? null,
    isBroken: data.is_broken ?? null,
    firstSeen: dataForSeoUpdatedAt(data.first_seen),
    lastSeen: dataForSeoUpdatedAt(data.last_seen),
    rank: data.rank ?? null,
    sourceDomainRank: data.domain_from_rank ?? null,
    spamScore: data.backlink_spam_score ?? null,
    targetStatus: data.url_to_status_code ?? null,
  };
}

function normalizedDomain(
  row: unknown,
  input: BacklinkProviderInput,
): BacklinkResult["domains"][number] | null {
  const parsed =
    input.mode === "gap" ? gapRow.safeParse(row) : domainRow.safeParse(row);
  if (!parsed.success) return null;
  const data =
    "domain_intersection" in parsed.data
      ? parsed.data.domain_intersection["1"]
      : parsed.data;
  const domain = asDomain(data.domain ?? data.target);
  if (!domain || matchingDomain(domain) === matchingDomain(input.domain))
    return null;
  return {
    domain,
    backlinks: data.backlinks ?? null,
    rank: data.rank ?? null,
    spamScore: data.backlinks_spam_score ?? null,
    firstSeen: dataForSeoUpdatedAt(data.first_seen),
    lostAt: dataForSeoUpdatedAt(data.lost_date),
  };
}
function normalizedHistory(
  row: unknown,
  input: BacklinkProviderInput,
): BacklinkResult["history"][number] | null {
  const parsed = historyRow.safeParse(row);
  if (
    !parsed.success ||
    !input.period ||
    parsed.data.date < input.period.from ||
    parsed.data.date > input.period.to
  )
    return null;
  const data = parsed.data;
  return {
    date: data.date,
    backlinks: data.backlinks ?? null,
    referringDomains: data.referring_domains ?? null,
    newBacklinks: data.new_backlinks ?? null,
    lostBacklinks: data.lost_backlinks ?? null,
    newReferringDomains: data.new_referring_domains ?? null,
    lostReferringDomains: data.lost_referring_domains ?? null,
  };
}

function inferredOpportunities(
  input: BacklinkProviderInput,
  links: BacklinkResult["links"],
  domains: BacklinkResult["domains"],
): BacklinkResult["opportunities"] {
  // Vendor quality scores stay visible separately. Candidate priority reflects the
  // observed loss, broken target, or comparative evidence only.
  const opportunities = new Map<
    string,
    BacklinkResult["opportunities"][number]
  >();
  if (input.mode === "links" && !input.competitor) {
    for (const link of links) {
      const brokenTarget = Boolean(
        link.targetStatus && link.targetStatus >= 400 && link.isLost !== true,
      );
      if (!brokenTarget && !link.isLost) continue;
      const kind = brokenTarget ? "review_target" : "reclaim";
      const key = opportunityKey([kind, link.sourceUrl, link.targetUrl]);
      opportunities.set(key, {
        key,
        kind,
        priority: brokenTarget ? "high" : "medium",
        domain: link.sourceDomain,
        sourceUrl: link.sourceUrl,
        targetUrl: link.targetUrl,
        evidence: brokenTarget
          ? "provider_broken_target"
          : "provider_lost_link",
      });
    }
  } else if (input.mode === "gap") {
    for (const item of domains) {
      if (!item.backlinks || !input.competitor) continue;
      const key = opportunityKey([
        "partner",
        item.domain,
        input.domain,
        input.competitor,
      ]);
      opportunities.set(key, {
        key,
        kind: "partner",
        priority: item.backlinks > 1 ? "medium" : "low",
        domain: item.domain,
        sourceUrl: null,
        targetUrl: null,
        evidence: "provider_competitor_gap",
      });
    }
  }
  const order = { high: 0, medium: 1, low: 2 };
  return [...opportunities.values()]
    .sort((a, b) => order[a.priority] - order[b.priority])
    .slice(0, 24);
}

export async function executeDataForSeoBacklinks(
  input: BacklinkProviderInput,
  credentials: SeoKeywordCredentials,
  requestKey: string,
): Promise<{ receipt: SeoProviderCost; data: BacklinkResult }> {
  estimateDataForSeoBacklinks(input);
  const { endpoint, payload } = requestPlan(input);
  const run = await executeDataForSeoRequest(
    endpoint,
    payload,
    credentials,
    requestKey,
  );
  const entry = run.entries[0];
  const parsed = entry === undefined ? null : response.safeParse(entry);
  if (parsed && !parsed.success) throw run.invalidResponse();
  const data = parsed?.data;
  if (data) {
    const expectedTarget =
      input.mode === "gap" ? input.competitor : input.target;
    const target = input.mode === "gap" ? data.targets?.["1"] : data.target;
    if (
      expectedTarget === null ||
      !target ||
      (input.scope === "page"
        ? safeUrl(target) !== expectedTarget
        : matchingDomain(asDomain(target) ?? "") !== expectedTarget)
    )
      throw run.invalidResponse();
    if (
      input.mode === "history" &&
      (data.date_from !== input.period?.from ||
        data.date_to !== input.period?.to)
    )
      throw run.invalidResponse();
  }
  const raw = data?.items ?? [];
  if (
    raw.length >
      (input.mode === "history" ? dateRows(input.period) : input.limit) ||
    (data?.items_count != null && data.items_count !== raw.length)
  )
    throw run.invalidResponse();
  const links: BacklinkResult["links"] = [];
  const domains: BacklinkResult["domains"] = [];
  const history: BacklinkResult["history"] = [];
  for (const row of raw) {
    if (input.mode === "links") {
      const item = normalizedLink(row, input);
      if (item) links.push(item);
    } else if (input.mode === "history") {
      const item = normalizedHistory(row, input);
      if (item) history.push(item);
    } else {
      const item = normalizedDomain(row, input);
      if (item) domains.push(item);
    }
  }
  history.sort((left, right) => left.date.localeCompare(right.date));
  const returnedCount = links.length + domains.length + history.length;
  const totalCount = data?.total_count ?? null;
  const droppedCount = raw.length - returnedCount;
  const coverage =
    !raw.length && (!totalCount || totalCount === 0)
      ? "no_data"
      : input.mode !== "history" &&
          totalCount === returnedCount &&
          droppedCount === 0
        ? "complete"
        : "bounded";
  return {
    receipt: {
      providerTaskId: run.providerTaskId,
      actualCostMicros: run.actualCostMicros,
      observedAt: run.observedAt,
    },
    data: {
      kind: "backlinks",
      mode: input.mode,
      scope: input.scope,
      domain: input.domain,
      target: input.target,
      competitor: input.competitor,
      state: input.state,
      source: DATAFORSEO,
      observedAt: run.observedAt,
      period: input.period,
      totalCount,
      returnedCount,
      droppedCount,
      coverage,
      qualityMetrics: {
        rank: "dataforseo_rank_0_1000",
        spamScore: "dataforseo_estimated_spam_0_100",
      },
      links,
      domains,
      history,
      opportunities: inferredOpportunities(input, links, domains),
    },
  };
}
