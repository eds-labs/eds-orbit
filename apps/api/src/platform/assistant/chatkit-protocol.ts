import type { ChatWidgetContribution } from "../../../../../packages/module-contracts/src/index.ts";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ASSISTANT_MESSAGE_MAX_LENGTH } from "../../../../../packages/schemas/src/assistant-chat.ts";
import { pageContextInput } from "./personal-mode.ts";

/** Wire subset pinned to @openai/chatkit 1.9.0. Inference hints never grant authority. */
const messageInput = z
  .object({
    content: z
      .array(
        z
          .object({
            type: z.literal("input_text"),
            text: z
              .string()
              .refine((text) => text.length <= ASSISTANT_MESSAGE_MAX_LENGTH, {
                message: "CHAT_MESSAGE_TOO_LONG",
              }),
          })
          .strict(),
      )
      .min(1)
      .max(1),
    attachments: z.array(z.never()).max(0).default([]),
    quoted_text: z.literal("").nullish(),
    inference_options: z
      .object({ model: z.null().optional(), tool_choice: z.null().optional() })
      .strict()
      .default({}),
  })
  .strict();
const threadId = z.uuid();
const pagination = {
  after: z.string().max(160).nullish(),
  limit: z.number().int().min(1).max(100).optional(),
  order: z.enum(["asc", "desc"]).optional(),
};
const metadata = z
  .object({
    requestId: z.uuid().optional(),
    locale: z.enum(["de", "en"]).default("en"),
    pageContext: pageContextInput.optional(),
    focusProjectId: z.uuid().optional(),
  })
  .strict()
  .default({ locale: "en" });
export const chatKitRequest = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("threads.create"),
      params: z.object({ input: messageInput }).strict(),
      metadata,
    })
    .strict(),
  z
    .object({
      type: z.literal("threads.add_user_message"),
      params: z.object({ thread_id: threadId, input: messageInput }).strict(),
      metadata,
    })
    .strict(),
  z
    .object({
      type: z.literal("threads.get_by_id"),
      params: z.object({ thread_id: threadId }).strict(),
      metadata,
    })
    .strict(),
  z
    .object({
      type: z.literal("items.list"),
      params: z.object({ thread_id: threadId, ...pagination }).strict(),
      metadata,
    })
    .strict(),
  z
    .object({
      type: z.literal("threads.list"),
      params: z.object(pagination).strict(),
      metadata,
    })
    .strict(),
  z
    .object({
      type: z.literal("threads.custom_action"),
      params: z
        .object({
          thread_id: threadId,
          item_id: z.string().max(160).nullish(),
          action: z
            .object({
              type: z.literal("orbit.resume"),
              payload: z.object({}).strict().nullish(),
            })
            .strict(),
        })
        .strict(),
      metadata,
    })
    .strict(),
  z
    .object({
      type: z.literal("input.transcribe"),
      params: z
        .object({
          audio_base64: z
            .string()
            .min(4)
            .max(2796204)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/),
          mime_type: z.string().max(100),
        })
        .strict(),
      metadata,
    })
    .strict(),
]);
export type ChatKitRequest = z.infer<typeof chatKitRequest>;
export type KitItem = {
  id: string;
  thread_id: string;
  created_at: string;
  type: string;
  [key: string]: unknown;
};
export type KitThread = {
  id: string;
  title: string;
  created_at: string;
  status: { type: "active" };
  items: { data: KitItem[]; has_more: boolean; after: string | null };
};
type Card = {
  kind: string;
  label?: string;
  status?: string;
  projectName?: string;
  [key: string]: unknown;
};
export type ChatKitDetail = {
  conversation: { id: string; title: string; createdAt: Date | string };
  messages: Array<{
    id: string;
    role: string;
    text: string;
    createdAt: Date | string;
    cards: unknown;
    [key: string]: unknown;
  }>;
  runs: Array<{
    id: string;
    status: string;
    partialText: string;
    sequence: number;
    errorCode?: string | null;
    createdAt: Date | string;
    [key: string]: unknown;
  }>;
  proposals: Array<{
    id: string;
    groupId: string;
    version: number;
    status: string;
    payload: unknown;
  }>;
  [key: string]: unknown;
};

/** First-send IDs are stable and bound to the authenticated user and project. */
export function chatKitConversationId(
  scope: { workspaceId: string; projectId: string; userId: string },
  requestId: string,
) {
  const bytes = createHash("sha256")
    .update(
      JSON.stringify([
        "orbit-chatkit-v1",
        scope.workspaceId,
        scope.projectId,
        scope.userId,
        requestId,
      ]),
    )
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 80;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Model Markdown cannot navigate or load remote content. Orbit cards own links. */
export function chatKitText(text: string) {
  let fence: { char: string; size: number } | undefined;
  return text
    .split("\n")
    .map((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (
          marker &&
          marker[1]![0] === fence.char &&
          marker[1]!.length >= fence.size &&
          !line.slice(marker[0].length).trim()
        )
          fence = undefined;
        return line;
      }
      if (
        marker &&
        !(marker[1]![0] === "`" && line.slice(marker[0].length).includes("`"))
      ) {
        fence = { char: marker[1]![0]!, size: marker[1]!.length };
        return line;
      }
      return (
        line
          .replace(/!?\[([^\]]*)\]\([^\n]*?\)/g, "$1")
          .replace(/!?\[([^\]]+)\]\[[^\]]*\]/g, "$1")
          .replace(/^\s{0,3}\[[^\]]+\]:.*$/, "")
          // Escaping all remaining brackets also closes nested/shortcut and
          // reference links while retaining lists, tables and emphasis.
          .replace(/\\/g, "\\\\")
          .replace(/([\[\]])/g, "\\$1")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/:\/\//g, ":\u200b//")
          .replace(/\bwww\./gi, "www\u200b.")
          .replace(/@/g, "@\u200b")
      );
    })
    .join("\n");
}
const stamp = (value: Date | string) => new Date(value).toISOString();
const terminal = new Set(["succeeded", "failed", "blocked", "canceled"]);
export const kitTerminal = (status: string) => terminal.has(status);
const textNode = (value: string) => ({
  type: "Text",
  value: value.slice(0, 1200),
});

/** Widgets are constructed by Orbit, never accepted as model-generated JSON. */
export function reviewWidget(
  label: string,
  description: string,
  target: Record<string, string | number>,
  de: boolean,
) {
  return {
    type: "Card",
    size: "md",
    children: [
      { type: "Title", value: label.slice(0, 200), size: "sm" },
      ...(description ? [textNode(description)] : []),
      {
        type: "Button",
        label: de ? "Details und Aktionen" : "Details and actions",
        variant: "outline",
        onClickAction: {
          type: "orbit.review",
          handler: "client",
          payload: target,
        },
      },
    ],
  };
}

export function projectChatKit(
  detail: ChatKitDetail,
  locale: "de" | "en",
  voice = false,
): KitThread {
  const de = locale === "de";
  const conversation = detail.conversation;
  const base = (
    id: string,
    createdAt: Date | string = conversation.createdAt,
  ) => ({ id, thread_id: conversation.id, created_at: stamp(createdAt) });
  const items: KitItem[] = [];
  for (const message of detail.messages) {
    if (message.role === "user") {
      items.push({
        ...base(message.id, message.createdAt),
        type: "user_message",
        content: [{ type: "input_text", text: message.text }],
        attachments: [],
        inference_options: {},
      });
    } else if (message.role === "notice") {
      items.push({
        ...base(message.id, message.createdAt),
        type: "widget",
        widget: reviewWidget(
          de ? "Hinweis" : "Notice",
          message.text,
          { messageId: message.id },
          de,
        ),
        copy_text: message.text,
      });
    } else {
      items.push({
        ...base(message.id, message.createdAt),
        type: "assistant_message",
        content: [
          {
            type: "output_text",
            text: chatKitText(message.text),
            annotations: [],
          },
        ],
      });
      if (voice)
        items.push({
          ...base(`speech:${message.id}`, message.createdAt),
          type: "widget",
          widget: {
            type: "Basic",
            children: [
              {
                type: "Button",
                label: de ? "Vorlesen" : "Read aloud",
                variant: "ghost",
                onClickAction: {
                  type: "orbit.speak",
                  handler: "client",
                  payload: { messageId: message.id },
                },
              },
            ],
          },
        });
    }
    const cards = Array.isArray(message.cards) ? (message.cards as Card[]) : [];
    cards.forEach((card, index) => {
      items.push({
        ...base(`card:${message.id}:${index}`, message.createdAt),
        type: "widget",
        widget: reviewWidget(
          card.label || card.kind,
          [card.projectName, card.status].filter(Boolean).join(" · "),
          { messageId: message.id, index },
          de,
        ),
      });
    });
  }
  const newest = detail.runs[0];
  if (newest && !kitTerminal(newest.status)) {
    if (newest.partialText)
      items.push({
        ...base(`run:${newest.id}`, newest.createdAt),
        type: "assistant_message",
        content: [
          {
            type: "output_text",
            text: chatKitText(newest.partialText),
            annotations: [],
          },
        ],
      });
    const steps = Array.isArray(newest.steps)
      ? (newest.steps as Array<{
          tool: string;
          state: string;
          projectName?: string;
        }>)
      : [];
    items.push({
      ...base(`progress:${newest.id}`, newest.createdAt),
      type: "widget",
      widget: {
        type: "Card",
        size: "sm",
        children: [
          textNode(de ? "Orbit arbeitet…" : "Orbit is working…"),
          ...steps
            .slice(-8)
            .map((s) =>
              textNode(
                `${s.projectName ? `${s.projectName} · ` : ""}${s.tool.replace(/_/g, " ")} · ${s.state}`,
              ),
            ),
        ],
      },
    });
  } else if (newest && newest.status !== "succeeded") {
    items.push({
      ...base(`error:${newest.id}`, newest.createdAt),
      type: "widget",
      widget: {
        type: "Card",
        size: "md",
        children: [
          textNode(
            de
              ? "Die Antwort wurde beendet. Details stehen unter dem Chat."
              : "The response ended. See the details below the chat.",
          ),
        ],
      },
    });
  }
  for (const proposal of detail.proposals) {
    if (
      detail.proposals.some(
        (p) => p.groupId === proposal.groupId && p.version > proposal.version,
      )
    )
      continue;
    const payload = proposal.payload as {
      mission?: { title?: string; goal?: string };
    };
    items.push({
      ...base(`proposal:${proposal.id}`),
      type: "widget",
      widget: reviewWidget(
        payload.mission?.title || (de ? "Vorschlag" : "Proposal"),
        payload.mission?.goal || "",
        { proposalId: proposal.id },
        de,
      ),
    });
  }
  for (const contribution of (detail.chatWidgets ??
    []) as ChatWidgetContribution[]) {
    items.push({
      ...base(contribution.id),
      type: "widget",
      widget: reviewWidget(
        contribution.title,
        contribution.description,
        { section: contribution.section, resourceId: contribution.resourceId },
        de,
      ),
    });
  }
  return {
    id: conversation.id,
    title: conversation.title,
    created_at: stamp(conversation.createdAt),
    status: { type: "active" },
    items: { data: items, has_more: false, after: null },
  };
}

/** Replacements tolerate non-prefix snapshots; stable IDs prevent duplicates. */
export function chatKitItemEvents(previous: KitItem[], next: KitItem[]) {
  const old = new Map(previous.map((item) => [item.id, item]));
  const current = new Set(next.map((item) => item.id));
  const events: Array<Record<string, unknown>> = [];
  for (const item of previous)
    if (!current.has(item.id))
      events.push({ type: "thread.item.removed", item_id: item.id });
  for (const item of next) {
    if (!old.has(item.id)) events.push({ type: "thread.item.done", item });
    else if (JSON.stringify(old.get(item.id)) !== JSON.stringify(item))
      events.push({ type: "thread.item.replaced", item });
  }
  return events;
}
