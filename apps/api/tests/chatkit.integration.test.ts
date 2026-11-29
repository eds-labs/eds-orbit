import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { buildServer } from "../src/server.ts";
import { makeAuth } from "../src/auth.ts";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { chatScoped } from "../src/platform/assistant/chat.ts";
import { chatKitConversationId } from "../src/platform/assistant/chatkit-protocol.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
describe.skipIf(!enabled)(
  "ChatKit uses Orbit authorization and its durable runs",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let scope: Scope,
      otherProjectId: string,
      userIds: string[] = [],
      cookies: string[] = [];
    const originalFlag = process.env.ORBIT_CHATKIT;
    const originalKey = process.env.ORBIT_CHATKIT_DOMAIN_KEY;
    const origin = process.env.APP_ORIGIN!;
    const id = randomUUID();
    const endpoint = () => `/api/projects/${scope.projectId}/chatkit`;
    const request = (
      body: Record<string, unknown>,
      cookie = cookies[0],
      projectId = scope.projectId,
    ) =>
      app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/chatkit`,
        headers: { origin, cookie: cookie! },
        payload: body,
      });
    beforeAll(async () => {
      process.env.ORBIT_CHATKIT = "true";
      process.env.ORBIT_CHATKIT_DOMAIN_KEY = "domain_pk_test_fixture";
      app = await buildServer();
      const password = randomBytes(24).toString("base64url");
      for (let i = 0; i < 2; i++) {
        const user = await makeAuth().api.signUpEmail({
          body: {
            email: `${randomUUID()}@example.invalid`,
            name: "ChatKit fixture",
            password,
          },
        });
        userIds.push(user.user.id);
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          headers: { origin },
          payload: { email: user.user.email, password },
        });
        expect(response.statusCode).toBe(200);
        const set = response.headers["set-cookie"]!;
        cookies.push(
          (Array.isArray(set) ? set : [set])
            .map((value) => value.split(";")[0])
            .join("; "),
        );
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "ChatKit test",
          members: {
            create: userIds.map((userId, i) => ({
              userId,
              role: i ? "viewer" : "owner",
            })),
          },
        },
      });
      const project = await authDb.project.create({
        data: {
          workspaceId: workspace.id,
          name: "ChatKit synthetic",
          members: { create: { userId: userIds[1]!, role: "viewer" } },
        },
      });
      otherProjectId = (
        await authDb.project.create({
          data: { workspaceId: workspace.id, name: "Other" },
        })
      ).id;
      scope = {
        workspaceId: workspace.id,
        projectId: project.id,
        userId: userIds[0]!,
        role: "owner",
      };
      await chatScoped(scope, async (tx) => {
        await tx.chatConversation.create({
          data: {
            id,
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            userId: scope.userId,
            title: "Existing conversation",
          },
        });
        await tx.chatMessage.create({
          data: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            userId: scope.userId,
            conversationId: id,
            sequence: 1,
            role: "assistant",
            text: "A saved **answer**",
            cards: [],
          },
        });
      });
    });
    afterAll(async () => {
      if (scope)
        await authDb.workspace.delete({ where: { id: scope.workspaceId } });
      await authDb.user.deleteMany({ where: { id: { in: userIds } } });
      await app?.close();
      await closeDatabase();
      if (originalFlag === undefined) delete process.env.ORBIT_CHATKIT;
      else process.env.ORBIT_CHATKIT = originalFlag;
      if (originalKey === undefined)
        delete process.env.ORBIT_CHATKIT_DOMAIN_KEY;
      else process.env.ORBIT_CHATKIT_DOMAIN_KEY = originalKey;
    });
    it("projects existing messages and refuses other users, projects and missing sessions", async () => {
      const body = { type: "threads.get_by_id", params: { thread_id: id } };
      const mine = await request(body);
      expect(mine.statusCode).toBe(200);
      expect(mine.json()).toMatchObject({
        id,
        title: "Existing conversation",
        items: {
          data: [
            {
              type: "assistant_message",
              content: [{ text: "A saved **answer**" }],
            },
          ],
        },
      });
      expect((await request(body, cookies[1])).statusCode).toBe(404);
      expect((await request(body, cookies[0], otherProjectId)).statusCode).toBe(
        404,
      );
      expect((await request(body, "")).statusCode).toBe(401);
    });
    it("keeps unsupported writes, attachments, model selection and cross-origin requests closed", async () => {
      for (const type of [
        "threads.delete",
        "threads.retry_after_item",
        "attachments.create",
        "threads.update",
      ])
        expect(
          (await request({ type, params: { thread_id: id } })).statusCode,
        ).toBe(400);
      const send = {
        type: "threads.add_user_message",
        params: {
          thread_id: id,
          input: {
            content: [{ type: "input_text", text: "hello" }],
            attachments: ["file_1"],
          },
        },
        metadata: { requestId: randomUUID() },
      };
      expect((await request(send)).statusCode).toBe(400);
      expect(
        (
          await request({
            type: "threads.custom_action",
            params: { thread_id: id, action: { type: "publish", payload: {} } },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            method: "POST",
            url: endpoint(),
            headers: {
              origin: "https://attacker.invalid",
              cookie: cookies[0]!,
            },
            payload: { type: "threads.get_by_id", params: { thread_id: id } },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await request({
            type: "input.transcribe",
            params: { audio_base64: "AAAA", mime_type: "audio/webm" },
          })
        ).statusCode,
      ).toBe(403);
    });
    it("creates one conversation and run across repeated first sends without calling a provider", async () => {
      const requestId = randomUUID(),
        conversationId = chatKitConversationId(scope, requestId);
      const body = {
        type: "threads.create",
        params: {
          input: {
            content: [{ type: "input_text", text: "Synthetic request" }],
            attachments: [],
            quoted_text: "",
            inference_options: {},
          },
        },
        metadata: { requestId, locale: "de" },
      };
      const sending = request(body);
      const concurrent = request(body);
      let found = false;
      for (let i = 0; i < 60; i++) {
        found = await chatScoped(scope, async (tx) => {
          const run = await tx.chatRun.findFirst({ where: { conversationId } });
          if (!run) return false;
          await tx.chatRun.update({
            where: { id: run.id },
            data: {
              status: "blocked",
              errorCode: "FIXTURE_NO_PROVIDER",
              sequence: { increment: 1 },
            },
          });
          return true;
        });
        if (found) break;
        await delay(100);
      }
      expect(found).toBe(true);
      const first = await sending;
      expect((await concurrent).statusCode).toBe(200);
      expect(first.statusCode).toBe(200);
      expect(first.body).toContain('"type":"thread.created"');
      expect(first.body).toContain('"allow_cancel":false');
      const repeat = await request(body);
      expect(repeat.statusCode).toBe(200);
      expect(
        await chatScoped(scope, (tx) =>
          tx.chatConversation.count({ where: { id: conversationId } }),
        ),
      ).toBe(1);
      expect(
        await chatScoped(scope, (tx) =>
          tx.chatRun.count({ where: { conversationId } }),
        ),
      ).toBe(1);
      expect(
        await chatScoped(scope, (tx) =>
          tx.chatMessage.count({ where: { conversationId, role: "user" } }),
        ),
      ).toBe(1);
    });
    it("disables the transport and never returns a key while the flag is off", async () => {
      process.env.ORBIT_CHATKIT = "false";
      try {
        const config = await app.inject({
          url: `${endpoint()}/config`,
          headers: { cookie: cookies[0]! },
        });
        expect(config.json()).toEqual({ enabled: false });
        expect(
          (
            await request({
              type: "threads.get_by_id",
              params: { thread_id: id },
            })
          ).statusCode,
        ).toBe(404);
      } finally {
        process.env.ORBIT_CHATKIT = "true";
      }
    });
  },
);
