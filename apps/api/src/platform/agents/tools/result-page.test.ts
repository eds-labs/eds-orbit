import { describe, expect, it } from "vitest";
import { jsonBytes, recordsWithinBytes, toolTextPage, workToolOutput } from "./result-page.ts";

describe("model tool pages", () => {
  it("counts UTF-8 bytes and JSON escaping before emitting whole records", () => {
    const records = [
      { id: "one", value: "Grüße ☀️" },
      { id: "two", value: '"quoted"\nvalue' },
      { id: "three", value: "🚀" },
    ];
    const cap = jsonBytes(records.slice(0, 2));
    expect(recordsWithinBytes(records, cap)).toEqual(records.slice(0, 2));
    expect(recordsWithinBytes(records, cap - 1)).toEqual(records.slice(0, 1));
  });

  it("retains complete receipts and refuses a partial UTF-8 response", () => {
    const receipt = { entryId: "article-1", draftVersion: 4, actionRequestId: "request-2" };
    expect(JSON.parse(workToolOutput(receipt).serialized)).toEqual(receipt);
    const huge = workToolOutput({ text: "📄".repeat(4_000), ...receipt });
    expect(huge).toMatchObject({ oversized: true, bytes: expect.any(Number) });
    expect(JSON.parse(huge.serialized)).toEqual({
      error: "AGENT_TOOL_RESULT_TOO_LARGE", bytes: huge.bytes, maxBytes: 12_000,
    });
  });

  it("reconstructs long text with byte-bounded, Unicode-safe offsets", () => {
    const value = 'A🚀"é\nB';
    const cap = 7;
    const first = toolTextPage(value, 0, cap);
    expect(first).toEqual({ text: "A🚀", nextOffset: 2 });
    const second = toolTextPage(value, first.nextOffset!, cap);
    const last = toolTextPage(value, second.nextOffset!, cap);
    expect(first.text + second.text + last.text).toBe(value);
    expect(last.nextOffset).toBeNull();
    for (const page of [first, second, last]) expect(jsonBytes(page.text)).toBeLessThanOrEqual(cap);
  });
});
