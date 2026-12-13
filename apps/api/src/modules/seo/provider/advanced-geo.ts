import { createHash } from "node:crypto";
import { z } from "zod";
import {
  geoLocations,
  geoMaxCitations,
  geoMaxEstimateMicros,
  geoMethod,
  geoObservation,
  geoSchemaVersion,
  isGeoMarket,
  type GeoEntity,
  type GeoObservation,
  type GeoPlatform,
  type GeoPromptWrite,
} from "../advanced-geo-contract.ts";
import { seoPageUrl } from "../recommendation-rules.ts";
import type { SeoKeywordCredentials } from "./capabilities.ts";
import {
  dataForSeoDomain,
  dataForSeoUpdatedAt,
  invalidDataForSeoInput,
} from "./dataforseo.ts";
import {
  executeDataForSeoRequest,
  type DataForSeoLiveEndpoint,
} from "./dataforseo-transport.ts";

export type GeoCaptureInput = Omit<GeoPromptWrite, "active"> & {
  promptId: string;
  websiteUrl: string;
};
const pricedOperators =
  /(?:allinanchor|allintext|allintitle|allinurl|cache|define|definition|filetype|id|inanchor|info|intext|intitle|inurl|link|site)\s*:/iu;
const maxElements = 1_000;
const maxAnswerNodes = 180;
const maxAnswerText = 24_000;
const captureResult = z.object({
  keyword: z.string().max(800),
  location_code: z.int(),
  language_code: z.string().max(20),
  type: z.string().max(40).optional(),
  model: z.string().max(100).nullish(),
  datetime: z.string().max(40).nullish(),
  items: z.array(z.unknown()).max(maxElements).nullish(),
  items_count: z.int().nonnegative().nullish(),
  item_types: z.array(z.string().max(100)).max(256).nullish(),
  sources: z.array(z.unknown()).max(maxElements).nullish(),
  brand_entities: z.array(z.unknown()).max(maxElements).nullish(),
});

type Node = Record<string, unknown>;
type Citation = GeoObservation["citations"][number];
type Captured = z.output<typeof captureResult>;
type CaptureResult = ReturnType<typeof planGeoCapture>;

export const normalizeGeoText = (value: string) =>
  value.normalize("NFKC").replace(/\s+/gu, " ").trim();

const discriminator: Record<GeoPlatform, string | undefined> = {
  google_ai_mode: "ai_mode",
  google_ai_overviews: "organic",
  chatgpt_search: undefined,
};

export function planGeoCapture(input: GeoCaptureInput) {
  const keyword = normalizeGeoText(input.question);
  if (
    !isGeoMarket(input.platform, input.country, input.language) ||
    !keyword ||
    keyword.length > 300 ||
    /\p{C}/u.test(input.question) ||
    (input.platform !== "chatgpt_search" && pricedOperators.test(keyword))
  )
    return invalidDataForSeoInput();

  const locationCode = geoLocations[input.country];
  const base = {
    keyword: keyword.replaceAll("%", "%25").replaceAll("+", "%2B"),
    location_code: locationCode,
    language_code: input.language,
    device: "desktop",
    os: "windows",
  };
  let endpoint: DataForSeoLiveEndpoint;
  let payload: Record<string, unknown> = base;
  switch (input.platform) {
    case "google_ai_mode":
      endpoint = "serp/google/ai_mode/live/advanced";
      break;
    case "google_ai_overviews":
      endpoint = "serp/google/organic/live/advanced";
      payload = { ...base, depth: 10, load_async_ai_overview: true };
      break;
    case "chatgpt_search":
      endpoint = "ai_optimization/chat_gpt/llm_scraper/live/advanced";
      payload = { ...base, force_web_search: true };
      break;
  }
  return {
    endpoint,
    keyword,
    locationCode,
    payload,
    estimateMicros: geoMaxEstimateMicros,
  };
}

function object(value: unknown): Node | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Node)
    : null;
}

function entries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function content(value: unknown) {
  if (typeof value !== "string") return "";
  return normalizeGeoText(
    value
      .replace(/!?\[([^\[\]\n]+)\]\([^()\n]{1,2048}\)/gu, "$1")
      .replace(/https?:\/\/[^\s]+/giu, "")
      .replace(/[\p{C}]/gu, " "),
  );
}

function isDomain(domain: string, observed: string) {
  const normalized = domain.replace(/^www\./, "");
  const target = observed.replace(/^www\./, "");
  return target === normalized || target.endsWith("." + normalized);
}

function safeCitation(
  value: unknown,
  role: Citation["role"],
  websiteUrl: string,
): Citation | null {
  const source = object(value);
  if (
    !source ||
    typeof source.url !== "string" ||
    source.url.length > 2_048 ||
    /[\p{C}\\]/u.test(source.url) ||
    !/^https?:\/\//i.test(source.url)
  )
    return null;
  const url = URL.parse(source.url);
  if (!url || url.username || url.password || url.port) return null;
  let domain: string;
  try {
    domain = dataForSeoDomain(url.hostname);
  } catch {
    return null;
  }
  url.search = "";
  url.hash = "";
  const href = seoPageUrl(url.href);
  if (!href) return null;
  const title =
    content(source.title ?? source.source_name ?? source.source).slice(
      0,
      300,
    ) || null;
  return {
    url: href,
    domain,
    title,
    landingPage: Boolean(seoPageUrl(href, websiteUrl)),
    role,
  };
}

function mentionMatch(text: string, entity: GeoEntity, language: string) {
  const escaped = normalizeGeoText(entity.name)
    .toLocaleLowerCase(language)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  return new RegExp(
    "(?:^|[^\\p{L}\\p{M}\\p{N}])" + escaped + "(?:$|[^\\p{L}\\p{M}\\p{N}])",
    "u",
  ).test(text.toLocaleLowerCase(language));
}

const googleAnswerChildren = new Set([
  "ai_overview_element",
  "ai_overview_expanded_element",
  "ai_overview_expanded_component",
  "ai_overview_shopping",
  "ai_overview_shopping_element",
  "ai_overview_code_block",
]);
const chatAnswerRoots = new Set([
  "chat_gpt_text",
  "chat_gpt_table",
  "chat_gpt_products",
]);
const chatAnswerChildren = new Set(["chat_gpt_products_element"]);

function evidenceParts(captured: Captured, input: GeoCaptureInput) {
  const isChat = input.platform === "chatgpt_search";
  const roots = (captured.items ?? []).filter((item) => {
    const type = object(item)?.type;
    return (
      typeof type === "string" &&
      (isChat ? chatAnswerRoots.has(type) : type === "ai_overview")
    );
  });
  const queued = [...roots];
  const citationMap = new Map<string, Citation>();
  let citationIncomplete = false;
  let answerIncomplete = false;
  let answerText = "";
  function addSources(rows: unknown, role: Citation["role"]) {
    if (rows != null && !Array.isArray(rows)) {
      citationIncomplete = true;
      return;
    }
    const items = entries(rows);
    if (items.length > geoMaxCitations) citationIncomplete = true;
    for (const raw of items.slice(0, geoMaxCitations)) {
      const row = safeCitation(raw, role, input.websiteUrl);
      if (!row) {
        citationIncomplete = true;
        continue;
      }
      const previous = citationMap.get(row.url);
      if (previous?.role === "citation") continue;
      if (!previous && citationMap.size >= geoMaxCitations) {
        citationIncomplete = true;
        continue;
      }
      citationMap.set(row.url, row);
    }
  }
  addSources(captured.sources, "citation");
  for (let cursor = 0; cursor < queued.length; cursor++) {
    if (cursor >= maxAnswerNodes) {
      answerIncomplete = true;
      citationIncomplete = true;
      break;
    }
    const node = object(queued[cursor]);
    if (!node) continue;
    const candidate = node.markdown || node.text || node.title;
    if (typeof candidate === "string") {
      const remaining = Math.max(0, maxAnswerText - answerText.length - 1);
      if (candidate.length > remaining) answerIncomplete = true;
      if (remaining > 0)
        answerText += " " + content(candidate.slice(0, remaining));
    }
    addSources(node[isChat ? "sources" : "references"], "citation");
    addSources(node.links, "answer_link");
    if (node.type === "chat_gpt_products_element" && node.url)
      addSources([node], "answer_link");
    for (const child of [...entries(node.items), ...entries(node.components)]) {
      const type = object(child)?.type;
      if (
        typeof type !== "string" ||
        !(isChat ? chatAnswerChildren : googleAnswerChildren).has(type)
      )
        continue;
      if (queued.length >= maxAnswerNodes) {
        answerIncomplete = true;
        citationIncomplete = true;
        break;
      }
      queued.push(child);
    }
  }
  if (
    captured.items_count != null &&
    captured.items?.length !== captured.items_count
  ) {
    answerIncomplete = true;
    citationIncomplete = true;
  }
  if (isChat && (captured.brand_entities?.length ?? 0) > maxAnswerNodes)
    answerIncomplete = true;
  return {
    roots,
    answerText,
    citations: [...citationMap.values()],
    answerIncomplete,
    citationIncomplete,
    explicitBrands: isChat
      ? (captured.brand_entities ?? [])
          .slice(0, maxAnswerNodes)
          .map((row) => content(object(row)?.title))
      : [],
  };
}

function seriesKey(
  input: GeoCaptureInput,
  plan: CaptureResult,
  model: string | null,
) {
  const entities = input.entities
    .map((entity) => [
      entity.kind,
      normalizeGeoText(entity.name).toLocaleLowerCase(input.language),
      entity.domain ?? null,
    ])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), "en"));
  return createHash("sha256")
    .update(
      JSON.stringify([
        geoSchemaVersion,
        geoMethod,
        "dataforseo",
        input.websiteUrl,
        input.promptId,
        plan.keyword,
        input.platform,
        input.country,
        plan.locationCode,
        input.language,
        "desktop",
        model,
        entities,
      ]),
    )
    .digest("hex");
}

export function normalizeGeoObservation(
  input: GeoCaptureInput,
  plan: CaptureResult,
  receipt: Awaited<ReturnType<typeof executeDataForSeoRequest>>,
): GeoObservation {
  const raw = receipt.entries[0];
  const parsed = raw === undefined ? null : captureResult.safeParse(raw);
  if (
    parsed &&
    (!parsed.success ||
      normalizeGeoText(parsed.data.keyword) !== plan.keyword ||
      parsed.data.location_code !== plan.locationCode ||
      parsed.data.language_code.toLowerCase() !== input.language ||
      (parsed.data.type &&
        discriminator[input.platform] &&
        parsed.data.type !== discriminator[input.platform]))
  ) {
    throw receipt.invalidResponse();
  }

  const captured = parsed?.data;
  const model = captured?.model
    ? content(captured.model).slice(0, 100) || null
    : null;
  const parts = captured ? evidenceParts(captured, input) : null;
  const fullResult = Boolean(captured?.items);
  const knownNoAnswer =
    Boolean(captured?.items?.length) &&
    !parts?.roots.length &&
    input.platform === "google_ai_overviews" &&
    !captured?.item_types?.includes("ai_overview") &&
    !parts?.answerIncomplete &&
    !parts?.citationIncomplete;
  const hasText = Boolean(parts?.answerText.trim());
  const quality: GeoObservation["quality"] = knownNoAnswer
    ? "no_answer"
    : !fullResult
      ? "unavailable"
      : !hasText || parts?.answerIncomplete || parts?.citationIncomplete
        ? "partial"
        : "answer";
  const sampleCount = quality === "answer" || quality === "no_answer" ? 1 : 0;
  const limitations: GeoObservation["limitations"] = ["sample_only"];
  if (!model) limitations.push("model_not_disclosed");
  if (quality === "unavailable") limitations.push("capture_unavailable");
  if (quality === "no_answer") limitations.push("generated_answer_missing");
  if (quality === "partial" && (!hasText || parts?.answerIncomplete))
    limitations.push("answer_coverage_incomplete");
  if (parts?.citationIncomplete)
    limitations.push("citation_coverage_incomplete");

  const mentions = input.entities.map((entity) => {
    const domain = entity.domain ?? null;
    const directMention = Boolean(
      parts &&
      (mentionMatch(parts.answerText, entity, input.language) ||
        (entity.kind === "brand" &&
          parts.explicitBrands.some(
            (candidate) =>
              candidate.toLocaleLowerCase(input.language) ===
              normalizeGeoText(entity.name).toLocaleLowerCase(input.language),
          ))),
    );
    const sourceMention = Boolean(
      domain &&
      parts?.citations.some(
        (row) => row.role === "citation" && isDomain(domain, row.domain),
      ),
    );
    return {
      kind: entity.kind,
      name: entity.name,
      domain,
      mentioned: directMention ? true : sampleCount ? false : null,
      cited: !domain ? null : sourceMention ? true : sampleCount ? false : null,
    };
  });

  return geoObservation.parse({
    kind: "geo",
    schemaVersion: geoSchemaVersion,
    promptId: input.promptId,
    question: plan.keyword,
    groupName: input.groupName,
    keywordClusterId: input.keywordClusterId ?? null,
    platform: input.platform,
    country: input.country,
    language: input.language,
    locationCode: plan.locationCode,
    device: "desktop",
    method: geoMethod,
    provider: "dataforseo",
    model,
    observedAt: receipt.observedAt,
    sourceUpdatedAt: dataForSeoUpdatedAt(captured?.datetime),
    sampleCount,
    quality,
    comparisonKey: seriesKey(input, plan, model),
    mentions,
    citations: parts?.citations ?? [],
    limitations,
  });
}

export async function executeGeoCapture(
  input: GeoCaptureInput,
  plan: CaptureResult,
  credentials: SeoKeywordCredentials,
  requestKey: string,
) {
  const response = await executeDataForSeoRequest(
    plan.endpoint,
    plan.payload,
    credentials,
    requestKey,
  );
  const data = normalizeGeoObservation(input, plan, response);
  return {
    receipt: {
      actualCostMicros: response.actualCostMicros,
      providerTaskId: response.providerTaskId,
      observedAt: response.observedAt,
    },
    data,
  };
}
