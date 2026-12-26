import { describe, expect, it } from "vitest";
import { effectDigest, planWorkContext } from "./work-context.ts";

function plan(overrides: Partial<Parameters<typeof planWorkContext>[0]> = {}) {
  return planWorkContext({
    input: [
      { role: "user", content: JSON.stringify({ goal: "prepare a draft" }) },
    ],
    groups: [],
    effects: new Map(),
    instructions: "Instructions",
    tools: [],
    outputSchema: {},
    route: { model: "gpt-6-luna", maxOutputTokens: 7_000 },
    provider: "openai",
    searchesLeft: 0,
    searchInputTokens: 0,
    ...overrides,
  });
}

const write = {
  type: "function_call",
  call_id: "create",
  name: "cms_draft_create",
  arguments: JSON.stringify({
    locale: "de",
    text: "Schritt für Schritt. ".repeat(4_000),
  }),
};
const writeResult = {
  type: "function_call_output",
  call_id: write.call_id,
  output: JSON.stringify({
    entryId: "draft-123",
    draftVersion: 4,
    actionRequestId: "approval-12",
  }),
};
const lookup = {
  type: "function_call",
  call_id: "read",
  name: "cms_editorial_context",
  arguments: '{"locale":"de"}',
};
const lookupResult = {
  type: "function_call_output",
  call_id: lookup.call_id,
  output: JSON.stringify({
    facts: [
      {
        factId: "fact-a",
        sourceVersion: 2,
        source: "https://example.com/facts",
      },
    ],
  }),
};
const initial = { role: "user", content: '{"goal":"Review this material"}' };

describe("configured agent context planning", () => {
  it("compacts old completed writes and keeps their receipts and the latest tool pair", () => {
    const transcript = [initial, write, writeResult, lookup, lookupResult];
    const work = plan({
      input: transcript,
      groups: [
        { end: 3, provider: "openai" },
        { end: 5, provider: "openai" },
      ],
      effects: new Map([
        [write.call_id, effectDigest(write.name, write.arguments)],
      ]),
    });
    expect(work).toMatchObject({
      fits: true,
      compactedGroups: 1,
      contextWindowTokens: 1_050_000,
    });
    expect(work.bytesBeforeCompaction).toBeGreaterThan(64_000);
    expect(work.inputBytes).toBeLessThan(5_000);
    expect(work.input.slice(1)).toEqual([lookup, lookupResult]);
    expect(JSON.stringify(work.input[0])).toContain("approval-12");
    expect(JSON.stringify(work.input[0])).toContain("draft-123");
    expect(transcript).toEqual([
      initial,
      write,
      writeResult,
      lookup,
      lookupResult,
    ]);
  });

  it("uses limits tied to a known route, accounts for hosted search and conservatively bounds unknown routes", () => {
    const input = [{ role: "user", content: "я".repeat(35_000) }];
    expect(plan({ input }).fits).toBe(true);
    expect(plan({ input, searchInputTokens: 130_000 }).fits).toBe(false);
    expect(
      plan({
        input,
        route: { model: "verified-custom-text", maxOutputTokens: 3_000 },
      }),
    ).toMatchObject({
      fits: false,
      contextWindowTokens: null,
      inputLimitTokens: 64_000,
    });
  });

  it("admits the recorded FamilyPlan request size with reserved web search input", () => {
    // The failed preflight measured 75,101 serialized bytes and reserved
    // 24,000 input tokens for hosted search. Recreate its size without content.
    const emptyInput = [{ role: "user", content: "" }];
    const framingBytes = plan({ input: emptyInput }).inputBytes;
    const input = [{ role: "user", content: "x".repeat(75_101 - framingBytes) }];
    expect(
      plan({
        input,
        route: { model: "gpt-6.1-sol", maxOutputTokens: 7_000 },
        searchInputTokens: 24_000,
      }),
    ).toMatchObject({
      inputBytes: 75_101,
      estimatedInputTokens: 100_125,
      inputLimitTokens: 192_000,
      fits: true,
    });
    expect(
      plan({
        input,
        provider: "anthropic",
        route: { model: "claude-haiku-5-5", maxOutputTokens: 7_000 },
        searchInputTokens: 24_000,
      }),
    ).toMatchObject({ inputLimitTokens: 100_000, fits: false });
    expect(
      plan({ input: [{ role: "user", content: "x".repeat(160_001) }] }),
    ).toMatchObject({ fits: false });
  });

  it("replays a previous provider's facts as plain data after an approved provider switch", () => {
    const signed = {
      type: "message",
      role: "assistant",
      providerContent: [
        { type: "thinking", signature: "private-native-block" },
      ],
    };
    const work = plan({
      input: [initial, signed, lookup, lookupResult],
      groups: [{ end: 4, provider: "anthropic" }],
    });
    expect(work).toMatchObject({ fits: true, compactedGroups: 1 });
    expect(JSON.stringify(work.input)).toContain("fact-a");
    expect(JSON.stringify(work.input)).toContain("sourceVersion");
    expect(JSON.stringify(work.input)).toContain("https://example.com/facts");
    expect(JSON.stringify(work.input)).not.toContain("private-native-block");
  });

  it("does not drop an unmatched call or shrink the currently active tool round", () => {
    const large = {
      ...write,
      arguments: JSON.stringify({ body: "x".repeat(170_000) }),
    };
    const input = [initial, large, writeResult];
    const work = plan({
      input,
      groups: [{ end: 3, provider: "openai" }],
      effects: new Map([
        [write.call_id, effectDigest(write.name, large.arguments)],
      ]),
    });
    expect(work).toMatchObject({ fits: false, compactedGroups: 0, input });
    const switched = plan({
      input: [initial, lookup],
      groups: [{ end: 2, provider: "anthropic" }],
    });
    expect(switched.fits).toBe(false);
  });
});
