import { createHash } from "node:crypto";
import { z } from "zod";
import {
  SeoKeywordProviderError,
  type SeoKeywordCredentials,
  type SeoKeywordProviderErrorCode,
} from "./capabilities.ts";

const apiOrigin = "https://api.dataforseo.com/v3/";
const maxBodyBytes = 8 * 1024 * 1024;
const requestTimeoutMs = 20_000;
// The paid research ledger persists each receipt in a PostgreSQL integer.
const maxRecordedCostMicros = 2_147_483_647;

export type DataForSeoLiveEndpoint =
  | "serp/google/organic/live/advanced"
  | "serp/google/ai_mode/live/advanced"
  | "ai_optimization/chat_gpt/llm_scraper/live/advanced"
  | `backlinks/${"backlinks" | "referring_domains" | "history" | "domain_intersection"}/live`
  | `dataforseo_labs/google/${"keyword_ideas" | "ranked_keywords" | "keyword_overview" | "competitors_domain" | "domain_intersection" | "relevant_pages"}/live`;

const amount = z
  .number()
  .nonnegative()
  .max(maxRecordedCostMicros / 1_000_000);
const taskSchema = z.object({
  id: z.guid().nullish(),
  status_code: z.number().int(),
  cost: amount.nullish(),
  result: z.array(z.unknown()).max(1).nullish(),
  data: z.record(z.string(), z.unknown()).nullish(),
});
const envelopeSchema = z.object({
  status_code: z.number().int(),
  cost: amount.nullish(),
  tasks: z.array(taskSchema).max(1).nullish(),
});
function costInMicros(value: number | null | undefined): number | null {
  return value == null ? null : Math.round(value * 1_000_000);
}

function providerStatus(
  status: number,
): SeoKeywordProviderErrorCode | undefined {
  switch (status) {
    case 401:
    case 40100:
    case 40207:
      return "SEO_PROVIDER_INVALID_CREDENTIALS";
    case 402:
    case 40200:
    case 40203:
    case 40210:
      return "SEO_PROVIDER_PAYMENT_REQUIRED";
    case 429:
    case 40202:
    case 40209:
      return "SEO_PROVIDER_RATE_LIMITED";
    case 404:
    case 40201:
    case 40205:
    case 40206:
    case 40400:
    case 40501:
    case 40503:
    case 40505:
    case 40506:
    case 40507:
      return "SEO_PROVIDER_REJECTED";
    default:
      return undefined;
  }
}

export const dataForSeoCredentialsSchema = z
  .object({
    login: z
      .string()
      .min(1)
      .max(512)
      .regex(/^[^:\p{Cc}]+$/u),
    password: z
      .string()
      .min(1)
      .max(8192)
      .regex(/^[^\p{Cc}]+$/u),
  })
  .strict();

function basicAuth(credentials: SeoKeywordCredentials): string {
  if (!dataForSeoCredentialsSchema.safeParse(credentials).success) {
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_INVALID_CREDENTIALS",
      "not_sent",
      0,
    );
  }
  return `Basic ${Buffer.from(`${credentials.login}:${credentials.password}`, "utf8").toString("base64")}`;
}

async function parseBody(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing provider response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Provider response is too large");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } finally {
    reader.releaseLock();
  }
}

export async function executeDataForSeoRequest(
  endpoint: DataForSeoLiveEndpoint,
  payload: Record<string, unknown>,
  credentials: SeoKeywordCredentials,
  requestKey?: string,
) {
  const authorization = basicAuth(credentials);
  const tag = requestKey
    ? createHash("sha256").update(requestKey).digest("hex")
    : undefined;
  const response = await fetch(apiOrigin + endpoint, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(endpoint === "ai_optimization/chat_gpt/llm_scraper/live/advanced"
      ? 125_000 : endpoint === "serp/google/ai_mode/live/advanced" || payload.load_async_ai_overview === true
        ? 60_000 : requestTimeoutMs),
    body: JSON.stringify([{ ...payload, tag }]),
  }).catch(() => {
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_REQUEST_UNCERTAIN",
      "ambiguous",
    );
  });

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    const code = providerStatus(response.status);
    if (code) throw new SeoKeywordProviderError(code, "rejected");
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_REQUEST_UNCERTAIN",
      "ambiguous",
    );
  }
  const parsed = envelopeSchema.safeParse(
    await parseBody(response).catch(() => undefined),
  );
  if (!parsed.success) {
    throw new SeoKeywordProviderError(
      "SEO_PROVIDER_INVALID_RESPONSE",
      "ambiguous",
    );
  }

  const body = parsed.data;
  const task = body.tasks?.[0];
  const actualCostMicros = costInMicros(body.cost ?? task?.cost);
  const providerTaskId = task?.id ?? null;
  const status =
    body.status_code === 20000 ? task?.status_code : body.status_code;
  if (status !== 20000 && status !== 40102) {
    const code = status === undefined ? undefined : providerStatus(status);
    throw new SeoKeywordProviderError(
      code ?? "SEO_PROVIDER_REQUEST_UNCERTAIN",
      code ? "rejected" : "ambiguous",
      actualCostMicros,
      providerTaskId,
    );
  }

  const invalidResponse = () =>
    new SeoKeywordProviderError(
      "SEO_PROVIDER_INVALID_RESPONSE",
      "ambiguous",
      actualCostMicros,
      providerTaskId,
    );
  if (status === 20000 && task?.result === undefined) throw invalidResponse();
  return {
    entries: task?.result ?? [],
    metadata: task?.data,
    actualCostMicros,
    providerTaskId,
    observedAt: new Date().toISOString(),
    invalidResponse,
  };
}
