/** Serialized sizes, including JSON escaping, for model-facing tool pages. */
export const jsonBytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value) ?? "null");

/** Prefix of complete records. Callers must bound individual record sizes. */
export function recordsWithinBytes<T>(items: readonly T[], maxBytes: number): T[] {
  const page: T[] = [];
  let bytes = 2;
  for (const item of items) {
    const size = jsonBytes(item) + Number(page.length > 0);
    if (bytes + size > maxBytes) break;
    page.push(item);
    bytes += size;
  }
  return page;
}

/** A recoverable page of a long text field, with offsets in Unicode code points. */
export function toolTextPage(value: string, offset: number, maxBytes: number) {
  const chars = [...value];
  const chunk: string[] = [];
  let bytes = 2;
  for (let index = offset; index < chars.length; index += 1) {
    const char = chars[index]!;
    const size = jsonBytes(char) - 2;
    if (bytes + size > maxBytes) break;
    chunk.push(char);
    bytes += size;
  }
  const next = offset + chunk.length;
  return { text: chunk.join(""), nextOffset: next < chars.length ? next : null };
}

const WORK_TOOL_RESULT_BYTES = 12_000;
export const WORK_TOOL_RESULT_LIMIT_CODE = "AGENT_TOOL_RESULT_TOO_LARGE";

/** Keep a complete result or a size error. A JSON prefix can hide action receipts. */
export function workToolOutput(value: unknown) {
  const serialized = JSON.stringify(value) ?? "null";
  const bytes = Buffer.byteLength(serialized);
  const oversized = bytes > WORK_TOOL_RESULT_BYTES;
  return {
    bytes,
    oversized,
    serialized: oversized
      ? JSON.stringify({ error: WORK_TOOL_RESULT_LIMIT_CODE, bytes, maxBytes: WORK_TOOL_RESULT_BYTES })
      : serialized,
  };
}
