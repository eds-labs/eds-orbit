import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { RoutesContribution } from "../http/routes.ts";
import { scopeFor } from "../tenancy/auth.ts";
import { DomainError } from "../shared.ts";
import {
  getConversation,
  listConversations,
  sendMessage,
  getRun,
  chatScoped,
} from "./chat.ts";
import { assertPersonalTurnAllowed, projectKind } from "./personal-mode.ts";
import {
  transcribe,
  voiceEnabled,
  voiceRefusal,
  voiceReadiness,
} from "./voice.ts";
import {
  SPEECH_MAX_BYTES,
  speechMimeOf,
} from "../../../../../packages/ai/src/index.ts";
import {
  chatKitRequest,
  chatKitConversationId,
  projectChatKit,
  chatKitItemEvents,
  kitTerminal,
  type KitItem,
  type ChatKitDetail,
} from "./chatkit-protocol.ts";

export const chatKitEnabled = () => process.env.ORBIT_CHATKIT === "true";
export function chatKitDomainKey() {
  const key = process.env.ORBIT_CHATKIT_DOMAIN_KEY?.trim();
  if (key) return key;
  try {
    const origin = new URL(process.env.APP_ORIGIN || "");
    if (["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
      return "domain_pk_localhost_dev";
  } catch {
    /* An invalid or absent origin must not enable the embed. */
  }
  return null;
}

export const chatKitRoutes: RoutesContribution = ({ app, auth }) => {
  const path = "/api/projects/:projectId/chatkit";
  const voiceRate = app.createRateLimit({
    max: 20,
    timeWindow: "1 minute",
    keyGenerator: (req) => `chatkit-voice:${req.ip}`,
  });
  app.get(`${path}/config`, async (req, reply) => {
    const { projectId } = z.object({ projectId: z.uuid() }).parse(req.params);
    const scope = await scopeFor(auth, req, projectId);
    const project = await projectKind(projectId);
    if (project) await assertPersonalTurnAllowed(scope, project);
    const domainKey = chatKitDomainKey();
    return reply.header("cache-control", "no-store").send({
      enabled: chatKitEnabled() && Boolean(domainKey),
      ...(chatKitEnabled() && domainKey ? { domainKey } : {}),
    });
  });
  app.post(
    path,
    {
      bodyLimit: 3 * 1024 * 1024,
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
      onRequest: async () => {
        if (!chatKitEnabled() || !chatKitDomainKey())
          throw new DomainError("NOT_FOUND", 404);
      },
    },
    async (req, reply) => {
      const { projectId } = z.object({ projectId: z.uuid() }).parse(req.params);
      const authorize = async () => {
        if (!chatKitEnabled()) throw new DomainError("NOT_FOUND", 404);
        const scope = await scopeFor(auth, req, projectId);
        const project = await projectKind(projectId);
        if (project) await assertPersonalTurnAllowed(scope, project);
        return { scope, personal: project?.kind === "personal" };
      };
      const { scope, personal } = await authorize();
      const input = chatKitRequest.parse(req.body);
      const locale = input.metadata.locale;
      const voice =
        personal &&
        voiceEnabled() &&
        !(await voiceRefusal(scope.workspaceId, scope.userId));
      const canSpeak =
        voice &&
        input.type !== "input.transcribe" &&
        (await chatScoped(scope, (tx) => voiceReadiness(tx, scope)))
          .textToSpeech.ready;
      const read = async (id: string) => {
        const current = await authorize();
        const detail = (await getConversation(
          current.scope,
          id,
        )) as ChatKitDetail;
        const latest = detail.runs[0];
        if (latest && !kitTerminal(latest.status))
          detail.runs[0] = await getRun(current.scope, latest.id);
        return detail;
      };
      reply.header("cache-control", "no-store");
      if (input.type === "input.transcribe") {
        if (!voice) throw new DomainError("VOICE_DISABLED", 403);
        const rate = await voiceRate(req);
        if (!rate.isAllowed && rate.isExceeded) {
          reply.header("retry-after", rate.ttlInSeconds);
          throw new DomainError("RATE_LIMITED", 429);
        }
        const mime = speechMimeOf(input.params.mime_type.split(";")[0]);
        const audio = Buffer.from(input.params.audio_base64, "base64");
        if (!mime) throw new DomainError("SPEECH_FORMAT_UNSUPPORTED", 415);
        if (!audio.length || audio.length > SPEECH_MAX_BYTES)
          throw new DomainError("SPEECH_TOO_LARGE", 413);
        const controller = new AbortController();
        const abort = () => {
          if (!reply.raw.writableFinished) controller.abort();
        };
        reply.raw.once("close", abort);
        try {
          return {
            text: (await transcribe(scope, { audio, mime }, controller.signal))
              .text,
          };
        } finally {
          reply.raw.off("close", abort);
        }
      }
      if (input.type === "threads.list") {
        // Orbit owns the archive/history controls. This read supports SDK sync.
        const page = await listConversations(
          scope,
          input.params.after || undefined,
        );
        return {
          data: page.items.map((row) => ({
            id: row.id,
            title: row.title,
            created_at: row.createdAt.toISOString(),
            status: { type: "active" },
            items: { data: [], has_more: false, after: null },
          })),
          has_more: Boolean(page.nextCursor),
          after: page.nextCursor,
        };
      }
      if (input.type === "threads.get_by_id" || input.type === "items.list") {
        const thread = projectChatKit(
          await read(input.params.thread_id),
          locale,
          voice,
        );
        if (input.type === "threads.get_by_id") return thread;
        const all =
          input.params.order === "desc"
            ? [...thread.items.data].reverse()
            : thread.items.data;
        const after = input.params.after;
        const offset = after
          ? all.findIndex((item) => item.id === after) + 1
          : 0;
        if (after && offset === 0) throw new DomainError("NOT_FOUND", 404);
        const data = all.slice(offset, offset + (input.params.limit || 100));
        return {
          data,
          has_more: offset + data.length < all.length,
          after: data.at(-1)?.id ?? null,
        };
      }
      let id: string;
      let prior: KitItem[] = [];
      let runId: string | undefined;
      if (
        input.type === "threads.create" ||
        input.type === "threads.add_user_message"
      ) {
        const requestId = input.metadata.requestId;
        if (!requestId)
          throw new DomainError("CHATKIT_REQUEST_ID_REQUIRED", 400);
        id =
          input.type === "threads.create"
            ? chatKitConversationId(scope, requestId)
            : input.params.thread_id;
        if (input.type !== "threads.create")
          prior = projectChatKit(await read(id), locale, canSpeak).items.data;
        const result = await sendMessage(
          scope,
          id,
          {
            text: input.params.input.content[0]!.text,
            clientRequestId: requestId,
            ...(input.metadata.pageContext
              ? { pageContext: input.metadata.pageContext }
              : {}),
            ...(input.metadata.focusProjectId
              ? { focusProjectId: input.metadata.focusProjectId }
              : {}),
          },
          input.type === "threads.create",
        );
        runId = result.runId;
      } else {
        id = input.params.thread_id;
        const detail = await read(id);
        prior = projectChatKit(detail, locale, canSpeak).items.data;
        runId = detail.runs.find((run) => !kitTerminal(run.status))?.id;
      }
      // All checks and mutations precede SSE headers. Disconnect only detaches;
      // the existing explicit cancel endpoint remains the execution owner.
      const initial = projectChatKit(await read(id), locale, canSpeak);
      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      });
      const controller = new AbortController();
      const close = () => controller.abort();
      const deadline = setTimeout(close, 39_000);
      reply.raw.once("close", close);
      const emit = async (event: Record<string, unknown>) => {
        if (reply.raw.destroyed || controller.signal.aborted) return;
        if (!reply.raw.write(`data: ${JSON.stringify(event)}\n\n`))
          await once(reply.raw, "drain", { signal: controller.signal });
      };
      try {
        await emit({
          type: "stream_options",
          stream_options: { allow_cancel: false },
        });
        if (input.type === "threads.create") {
          await emit({
            type: "thread.created",
            thread: {
              ...initial,
              items: { data: [], has_more: false, after: null },
            },
          });
          prior = [];
        }
        for (const event of chatKitItemEvents(prior, initial.items.data))
          await emit(event);
        prior = initial.items.data;
        const started = Date.now();
        let lastSequence = -1;
        while (
          runId &&
          !controller.signal.aborted &&
          Date.now() - started < 38000
        ) {
          const current = await authorize();
          const run = await getRun(current.scope, runId);
          if (run.sequence !== lastSequence || kitTerminal(run.status)) {
            const next = projectChatKit(await read(id), locale, canSpeak);
            for (const event of chatKitItemEvents(prior, next.items.data))
              await emit(event);
            prior = next.items.data;
            lastSequence = run.sequence;
          } else reply.raw.write(": keepalive\n\n");
          if (kitTerminal(run.status)) break;
          await delay(700, undefined, { signal: controller.signal });
        }
      } catch (error) {
        if (!controller.signal.aborted)
          await emit({
            type: "error",
            code: "custom",
            message:
              error instanceof DomainError
                ? error.code
                : "CHATKIT_STREAM_UNAVAILABLE",
            allow_retry: false,
          });
      } finally {
        clearTimeout(deadline);
        reply.raw.off("close", close);
        if (!reply.raw.destroyed) reply.raw.end();
      }
    },
  );
};
