import { createHash } from "node:crypto";
import type { ProviderId } from "../../../../../../packages/ai/src/provider.ts";
import type { ModelRoute } from "../../../../../../packages/ai/src/routing.ts";
import {
  anthropicRequest,
  schemaInInstructions,
} from "../../../../../../packages/ai/src/providers/anthropic.ts";
import { textContextLimits } from "../../../../../../packages/ai/src/text-context.ts";

// The byte-based estimate includes hosted search and remains subject to both
// the approved rate card and the run's cost reservation.
const KNOWN_MODEL_INPUT_LIMIT = 192_000;
const COMPACTION_TARGET = 69_120;
const UNKNOWN_MODEL_INPUT_LIMIT = 64_000;
const PAYLOAD_LIMIT = 160_000;
const CONTEXT_HEADROOM = 2_000;
const ESTIMATE_OVERHEAD = 1_024;

export type ContextGroup = {
  /** End index in the original runtime input, exclusive. */
  end: number;
  provider: ProviderId;
};

type Effect = {
  name: string;
  argumentsHash: string;
  references: Record<string, unknown>;
};

type ContextSpec = {
  input: readonly unknown[];
  groups: readonly ContextGroup[];
  /** Keys are runtime call IDs. Production tool results are never discarded. */
  effects: ReadonlyMap<string, Effect>;
  instructions: string;
  tools: unknown[];
  outputSchema: object;
  route: ModelRoute;
  provider: ProviderId;
  searchesLeft: number;
  searchInputTokens: number;
  finalResponseOnly?: boolean;
};

export type WorkContextPlan = {
  input: unknown[];
  route: ModelRoute;
  inputBytes: number;
  estimatedInputTokens: number;
  inputLimitTokens: number;
  contextWindowTokens: number | null;
  bytesBeforeCompaction: number;
  compactedGroups: number;
  fits: boolean;
};

const byteLength = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const asItem = (value: unknown) => (value ?? {}) as Record<string, unknown>;

function decode(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Older complete exchanges are represented as data in the initial user message.
 * Preserve each tool result and the visible messages and search evidence. Large
 * arguments of attempted writes (e.g. article bodies) are represented by their
 * digest and the tool's exact result. The host never treats these as a command.
 */
function compactGroup(items: unknown[], effects: ContextSpec["effects"]) {
  const calls = new Map<string, Record<string, unknown>>();
  const records = [];
  for (const raw of items) {
    const item = asItem(raw);
    const id = typeof item.call_id === "string" ? item.call_id : "";
    switch (item.type) {
      case "function_call":
        calls.set(id, item);
        break;
      case "function_call_output": {
        const call = calls.get(id);
        calls.delete(id);
        const effect = effects.get(id);
        records.push({
          callId: id,
          tool: effect?.name ?? call?.name,
          ...(effect
            ? {
                attemptedWrite: true,
                argumentsHash: effect.argumentsHash,
                references: effect.references,
              }
            : { arguments: decode(call?.arguments) }),
          result: decode(item.output),
        });
        break;
      }
      case "message": {
        const content = Array.isArray(item.content)
          ? item.content.filter(
              (part) =>
                asItem(part).type === "output_text" ||
                asItem(part).type === "refusal",
            )
          : item.content;
        if (
          typeof content === "string"
            ? content.length
            : Array.isArray(content) && content.length
        )
          records.push({ message: content });
        break;
      }
      case "web_search_call":
        records.push({ webSearch: item.action });
        break;
      case "reasoning":
        // Provider-native reasoning belongs only to live native exchanges.
        break;
      default:
        // Configured-agent hosts only compact known replay formats. Keeping an
        // unfamiliar item as data also preserves future provider evidence.
        records.push(raw);
    }
  }
  if (calls.size) return null;
  return records;
}

function measurements(spec: ContextSpec, route: ModelRoute, input: unknown[]) {
  const { instructions, tools, outputSchema } = spec;
  let inputBytes: number;
  if (spec.provider === "anthropic") {
    const request = {
      route,
      instructions,
      input,
      tools,
      outputSchema,
      maxSearches: spec.searchesLeft,
    };
    inputBytes = Math.max(
      byteLength(anthropicRequest(request)),
      byteLength(anthropicRequest(schemaInInstructions(request))),
    );
  } else {
    inputBytes = byteLength({ input, instructions, tools, outputSchema });
  }
  // Use one token per serialized UTF-8 byte rather than an average chars/token
  // heuristic. This keeps cost and context estimates conservative for JSON,
  // multilingual data and provider framing. Actual usage is settled separately.
  const estimatedInputTokens =
    inputBytes + ESTIMATE_OVERHEAD + spec.searchInputTokens;
  return { inputBytes, estimatedInputTokens };
}

export function effectDigest(name: string, args: string): Effect {
  const parsed = asItem(decode(args));
  const references = Object.fromEntries(
    Object.entries(parsed).filter(([key, value]) => {
      if (
        !/(?:Id|Ids|Version|Revision|Url|Urls|Hash|Key)$/.test(key) &&
        !["translationOf", "locale", "at", "local", "timeZone"].includes(key)
      )
        return false;
      const reference = (item: unknown) =>
        (typeof item === "string" && item.length <= 1_000) ||
        typeof item === "number" ||
        item === null;
      return Array.isArray(value)
        ? value.length <= 100 && value.every(reference)
        : reference(value);
    }),
  );
  return {
    name,
    argumentsHash: createHash("sha256").update(args).digest("hex"),
    references,
  };
}

export function planWorkContext(spec: ContextSpec): WorkContextPlan {
  const limits = textContextLimits(spec.provider, spec.route.model);
  const maxOutputTokens = Math.min(
    spec.route.maxOutputTokens,
    limits?.maxOutputTokens ?? spec.route.maxOutputTokens,
  );
  const route =
    maxOutputTokens === spec.route.maxOutputTokens
      ? spec.route
      : { ...spec.route, maxOutputTokens };
  const contextWindowTokens = limits?.contextWindowTokens ?? null;
  const inputLimitTokens = Math.min(
    limits ? KNOWN_MODEL_INPUT_LIMIT : UNKNOWN_MODEL_INPUT_LIMIT,
    limits?.maxPricedInputTokens ?? Infinity,
    contextWindowTokens === null
      ? Infinity
      : contextWindowTokens - maxOutputTokens - CONTEXT_HEADROOM,
  );
  const softLimit = Math.min(COMPACTION_TARGET, Math.floor(inputLimitTokens * 0.72));
  const groups = spec.groups;
  // When the approved provider budget fallback changes provider, the old
  // provider's native item IDs and signed blocks cannot cross the boundary.
  // A tool-free final call also needs plain data in place of native tool
  // exchanges, since their tool definitions are no longer in the request.
  const requiredGroups = spec.finalResponseOnly
    ? groups.length
    : groups.findLastIndex((group) => group.provider !== spec.provider) + 1;
  const initial = spec.input.slice();
  let input = initial;
  let metrics = requiredGroups ? null : measurements(spec, route, input);
  const bytesBeforeCompaction =
    metrics?.inputBytes ??
    byteLength({
      input: initial,
      instructions: spec.instructions,
      tools: spec.tools,
      outputSchema: spec.outputSchema,
    });
  const compacted: unknown[] = [];
  let compactedGroups = 0;
  let start = 1;
  const maxGroups = Math.max(groups.length - 1, requiredGroups);
  for (const group of groups.slice(0, maxGroups)) {
    if (
      compacted.length >= requiredGroups &&
      metrics &&
      metrics.estimatedInputTokens <= softLimit
    )
      break;
    const records = compactGroup(initial.slice(start, group.end), spec.effects);
    if (!records) break;
    compacted.push(records);
    const original = asItem(initial[0]);
    // Put the trusted structure and untrusted data into one initial user item,
    // so the remaining native function pairs stay adjacent on both providers.
    const nextInput = [
      {
        role: "user",
        content: JSON.stringify({
          request: decode(original.content),
          priorCompletedExchanges: compacted,
        }),
      },
      ...initial.slice(group.end),
    ];
    start = group.end;
    if (compacted.length < requiredGroups) continue;
    const next = measurements(spec, route, nextInput);
    if (!metrics || next.estimatedInputTokens < metrics.estimatedInputTokens) {
      input = nextInput;
      metrics = next;
      compactedGroups = compacted.length;
    }
  }
  return {
    input,
    route,
    inputLimitTokens,
    contextWindowTokens,
    bytesBeforeCompaction,
    compactedGroups,
    ...(metrics ?? {
      inputBytes: bytesBeforeCompaction,
      estimatedInputTokens:
        bytesBeforeCompaction + ESTIMATE_OVERHEAD + spec.searchInputTokens,
    }),
    fits:
      metrics !== null &&
      metrics.inputBytes <= PAYLOAD_LIMIT &&
      metrics.estimatedInputTokens <= inputLimitTokens,
  };
}
