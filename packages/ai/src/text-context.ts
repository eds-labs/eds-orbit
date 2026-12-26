import type { ProviderId } from "./provider.ts";

export type TextContextLimits = {
  contextWindowTokens: number;
  maxOutputTokens: number;
  /** Stop within the input range covered by the standard rate card. */
  maxPricedInputTokens: number | null;
};

// OpenAI model specifications: https://developers.openai.com/api/docs/models
const openAiLimits = {
  contextWindowTokens: 1_050_000,
  maxOutputTokens: 128_000,
  maxPricedInputTokens: 272_000,
} satisfies TextContextLimits;
const openAiModels = new Set([
  "gpt-6-astra",
  "gpt-6.1-sol",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
]);

// Claude model specifications: https://platform.claude.com/docs/en/models/overview
const claudeLimits = {
  contextWindowTokens: 1_000_000,
  maxOutputTokens: 128_000,
  maxPricedInputTokens: null,
} satisfies TextContextLimits;

/** Capacity metadata is independent of route verification and price approval. */
export function textContextLimits(
  provider: ProviderId,
  model: string,
): TextContextLimits | null {
  if (provider === "openai" && openAiModels.has(model)) return openAiLimits;
  if (provider === "anthropic" && model === "claude-haiku-5-5")
    return { ...claudeLimits, maxPricedInputTokens: 100_000 };
  if (
    provider === "anthropic" &&
    ["claude-sonnet-5-5", "claude-opus-5-5"].includes(model)
  )
    return claudeLimits;
  return null;
}
