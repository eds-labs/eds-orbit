import { describe, expect, it } from "vitest";
import { chatKitRequestBody, chatKitRequestLedger } from "./chatkit-transport";
const send = JSON.stringify({
  type: "threads.create",
  params: { input: { content: [{ type: "input_text", text: "Draft" }] } },
});
describe("ChatKit transport recovery", () => {
  it("retains the first request ID and hints after an ambiguous HTTP failure", () => {
    const ledger = chatKitRequestLedger();
    const first = ledger.prepare(send, {
      locale: "de",
      requestId: "first",
      focusProjectId: "project-a",
    });
    expect(
      ledger.prepare(send, {
        locale: "de",
        requestId: "retry",
        focusProjectId: "project-b",
      }),
    ).toBe(first);
    ledger.acknowledge(send);
    expect(
      JSON.parse(ledger.prepare(send, { locale: "de", requestId: "next" }))
        .metadata.requestId,
    ).toBe("next");
  });
  it("never adds write hints or a request ID to reads and resume operations", () => {
    for (const type of [
      "threads.get_by_id",
      "threads.custom_action",
      "input.transcribe",
    ]) {
      const body = JSON.parse(
        chatKitRequestBody(JSON.stringify({ type, params: {} }), {
          locale: "en",
          requestId: "unused",
          pageContext: { route: "/" },
          focusProjectId: "unused",
        }),
      );
      expect(body.metadata).toEqual({ locale: "en" });
    }
  });
});
