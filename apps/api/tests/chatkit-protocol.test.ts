import { describe, expect, it } from "vitest";
import { sendInput } from "../src/platform/assistant/chat.ts";
import {
  chatKitConversationId,
  chatKitItemEvents,
  chatKitRequest,
  chatKitText,
  projectChatKit,
  type ChatKitDetail,
} from "../src/platform/assistant/chatkit-protocol.ts";
const id = "11111111-1111-4111-8111-111111111111";
const now = "2026-11-29T12:00:00Z";
const detail: ChatKitDetail = {
  conversation: { id, title: "Fixture", createdAt: now },
  messages: [
    {
      id: "message",
      role: "assistant",
      text: "## Answer\n\n| A | B |\n|---|---|\n| 1 | 2 |",
      cards: [],
      createdAt: now,
    },
  ],
  runs: [],
  proposals: [],
};
describe("Assistant message length", () => {
  const validators = [
    {
      name: "previous chat view",
      parse: (text: string) =>
        sendInput.safeParse({ text, clientRequestId: id }),
    },
    {
      name: "first ChatKit message",
      parse: (text: string) =>
        chatKitRequest.safeParse({
          type: "threads.create",
          params: { input: { content: [{ type: "input_text", text }] } },
        }),
    },
    {
      name: "ChatKit follow-up",
      parse: (text: string) =>
        chatKitRequest.safeParse({
          type: "threads.add_user_message",
          params: {
            thread_id: id,
            input: { content: [{ type: "input_text", text }] },
          },
        }),
    },
  ];

  it.each(validators)(
    "accepts long briefs and enforces the cap in $name",
    ({ parse }) => {
      expect(parse("x".repeat(6_713)).success).toBe(true);
      expect(parse("x".repeat(12_000)).success).toBe(true);
      expect(parse("x".repeat(12_001)).error?.issues).toEqual([
        expect.objectContaining({
          code: "custom",
          message: "CHAT_MESSAGE_TOO_LONG",
        }),
      ]);
    },
  );
});
describe("ChatKit projection", () => {
  it("neutralizes nested links, entities and malformed fences, but keeps blockquotes", () => {
    const value = chatKitText(
      "> Quote\n[nested [link]](https://bad.test)\n```bad`info\n![pixel](https://bad.test/pixel)\n&lt;img src=x&gt;",
    );
    expect(value).toContain("> Quote");
    expect(value).not.toContain("![pixel]");
    expect(value).toContain("&amp;lt;img");
    expect(value).not.toContain("https://");
  });
  it("makes notices reviewable so personal context Undo remains reachable", () => {
    const thread = projectChatKit(
      {
        ...detail,
        messages: [
          {
            ...detail.messages[0]!,
            role: "notice",
            text: "Remembered",
            notice: { kind: "context_saved" },
          },
        ],
      },
      "en",
    );
    expect(JSON.stringify(thread)).toContain('"messageId":"message"');
    expect(JSON.stringify(thread)).toContain('"type":"orbit.review"');
  });
  it("keeps formatting while neutralizing navigation, HTML and remote images", () => {
    const value = chatKitText(
      '## Heading\n**bold** [link](https://bad.test) ![image](https://bad.test/pixel) <img src=x> https://bad.test\n```html\n<a href="https://example.test">code</a>\n```',
    );
    expect(value).toContain("## Heading\n**bold** link image &lt;img");
    expect(value).toContain("https:\u200b//bad.test");
    expect(value).toContain('<a href="https://example.test">code</a>');
    expect(value).not.toContain("![image]");
  });
  it("binds retry IDs to user, project and organization", () => {
    const scope = { workspaceId: "w", projectId: "p", userId: "u" };
    const result = chatKitConversationId(scope, id);
    expect(result).toBe(chatKitConversationId(scope, id));
    for (const change of [
      { userId: "other" },
      { projectId: "other" },
      { workspaceId: "other" },
    ])
      expect(chatKitConversationId({ ...scope, ...change }, id)).not.toBe(
        result,
      );
  });
  it("replaces changed snapshots and removes the transient answer without duplicates", () => {
    const running = {
      ...detail,
      runs: [
        {
          id: "run",
          status: "running",
          partialText: "Partial",
          sequence: 1,
          createdAt: now,
        },
      ],
    };
    const before = projectChatKit(running, "de").items.data;
    const next = projectChatKit(
      {
        ...running,
        runs: [{ ...running.runs[0]!, partialText: "Rewritten", sequence: 2 }],
      },
      "de",
    ).items.data;
    expect(chatKitItemEvents(before, next)).toEqual([
      expect.objectContaining({
        type: "thread.item.replaced",
        item: expect.objectContaining({ id: "run:run" }),
      }),
    ]);
    expect(
      chatKitItemEvents(next, projectChatKit(detail, "de").items.data),
    ).toEqual(
      expect.arrayContaining([
        { type: "thread.item.removed", item_id: "run:run" },
        { type: "thread.item.removed", item_id: "progress:run" },
      ]),
    );
  });
  it("rejects arbitrary client tools and model overrides", () => {
    expect(
      chatKitRequest.safeParse({
        type: "threads.add_client_tool_output",
        params: {},
      }).success,
    ).toBe(false);
    expect(
      chatKitRequest.safeParse({
        type: "threads.create",
        params: {
          input: {
            content: [{ type: "input_text", text: "hi" }],
            inference_options: { model: "expensive" },
          },
        },
      }).success,
    ).toBe(false);
  });
});
