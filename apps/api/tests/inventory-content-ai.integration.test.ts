import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { saveOpenAiConfiguration } from "../src/platform/ai/openai-configuration.ts";
import { saveSpendPolicy } from "../src/platform/ai/spend-policy.ts";
import { buildServer } from "../src/server.ts";

const provider = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../../../packages/ai/src/index.ts", async (load) => ({
  ...(await load<typeof import("../../../packages/ai/src/index.ts")>()),
  respond: provider.send,
}));

type Intent = {
  mode: "translate" | "generate";
  sourceLanguage?: string;
  targetLanguage: string;
  fields: string[];
};
const translation: Intent = {
  mode: "translate",
  sourceLanguage: "de",
  targetLanguage: "fr",
  fields: ["shortDescription"],
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.4c text assistance",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let owner: Scope;
    let editor: string;
    let ownerCookie: string;
    let editorCookie: string;
    let article: { id: string; version: number };
    let route: string;
    let ip = 0;
    const origin = process.env.APP_ORIGIN!;
    const model = "inventory-synthetic-model";

    async function signIn(role: string) {
      const email = `${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: role },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.39.${++ip}`,
        headers: { origin },
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const cookies = response.headers["set-cookie"];
      const cookie = (Array.isArray(cookies) ? cookies : [cookies])
        .map((value) => value!.split(";")[0])
        .join("; ");
      return { user, cookie };
    }

    function call(
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
      cookie = ownerCookie,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${owner.projectId}/inventory${path}`,
        remoteAddress: `198.18.40.${++ip}`,
        headers: { origin, cookie },
        ...(payload ? { payload } : {}),
      });
    }

    async function mountProvider() {
      await scoped(owner.workspaceId, owner.projectId, (tx) =>
        saveOpenAiConfiguration(tx, owner, {
          apiKey: "synthetic-api-key-for-mock-only",
          verifiedModels: [model],
          rateCard: {
            [model]: {
              inputMicrosPerMillion: 1000,
              outputMicrosPerMillion: 1000,
              verifiedAt: new Date().toISOString(),
            },
          },
          modelRoutes: {
            fast: model,
            standard: model,
            quality: model,
            escalation: model,
          },
        }),
      );
    }

    async function preview(intent = translation) {
      const response = await call("POST", route + "/preview", intent);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{
        requestId: string;
        expiresAt: string;
        confirmation: string;
        model: string;
        maximumCostMicros: number;
        sources: { label: string; value: string }[];
      }>();
    }

    function suggest(
      challenge: Pick<
        Awaited<ReturnType<typeof preview>>,
        "requestId" | "expiresAt" | "confirmation"
      >,
      intent = translation,
    ) {
      const { requestId, expiresAt, confirmation } = challenge;
      return call("POST", route + "/suggest", {
        ...intent,
        requestId,
        expiresAt,
        confirmation,
      });
    }

    function modelReply(items: object[]) {
      provider.send.mockResolvedValueOnce({
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: JSON.stringify({ items }) }],
          },
        ],
        usage: {
          model,
          inputTokens: 200,
          cachedTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 30,
          reasoningTokens: 0,
          costMicros: 2,
        },
        responseId: `resp_${randomUUID()}`,
        truncated: false,
      });
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_INVENTORY: "true",
        ORBIT_MODULES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_SPEND_POLICY_SOURCE: "platform",
        OPENAI_API_KEY: "",
        ANTHROPIC_API_KEY: "",
        ENABLE_EXTERNAL_WRITES: "false",
        EXECUTION_MODE: "test",
      });
      app = await buildServer();
      const [own, edit] = [
        await signIn("AI fixture owner"),
        await signIn("AI fixture editor"),
      ];
      ownerCookie = own.cookie;
      editorCookie = edit.cookie;
      editor = edit.user.id;
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic AI content",
          members: {
            create: [
              { userId: own.user.id, role: "owner" },
              { userId: editor, role: "viewer" },
            ],
          },
        },
      });
      const project = await authDb.project.create({
        data: {
          workspaceId: workspace.id,
          name: "Synthetic product copy",
          language: "de",
          contentLanguages: ["de", "fr"],
        },
      });
      owner = {
        workspaceId: workspace.id,
        projectId: project.id,
        userId: own.user.id,
        role: "owner",
      };
      await authDb.projectMember.create({
        data: {
          workspaceId: workspace.id,
          projectId: project.id,
          userId: editor,
          role: "editor",
        },
      });
      await scoped(workspace.id, project.id, async (tx) => {
        await tx.projectModule.create({
          data: {
            workspaceId: workspace.id,
            projectId: project.id,
            moduleId: "inventory",
            enabled: true,
            moduleVersion: "0.1.0",
          },
        });
        await saveSpendPolicy(tx, owner, {
          profile: "custom",
          startAt: new Date(Date.now() - 3_600_000).toISOString(),
          endAt: new Date(Date.now() + 3_600_000).toISOString(),
          approvedPaidUse: true,
          dailyBudgetMicros: 100_000,
          monthlyBudgetMicros: 500_000,
          perRunBudgetMicros: 10_000,
        });
      });
      const result = await call("POST", "/articles", {
        sku: "AI-FIXTURE",
        name: "Werkzeug",
        baseUnitCode: "piece",
      });
      expect(result.statusCode, result.body).toBe(200);
      article = result.json();
      route = `/articles/${article.id}/content-ai`;
      const saved = await call("PATCH", `/articles/${article.id}`, {
        version: article.version,
        content: [
          {
            locale: "de",
            fields: {
              shortDescription: "Werkzeug mit 22 mm Aufnahme.",
              internalDescription: "PRIVATE-NOTE-FIXTURE",
              salesDescription: "SALES-FIXTURE",
              purchaseDescription: "PURCHASE-FIXTURE",
              keywords: ["KEYWORD-FIXTURE"],
            },
          },
        ],
      });
      expect(saved.statusCode, saved.body).toBe(200);
      article = saved.json();
    });

    afterAll(async () => {
      await app?.close();
      if (owner) {
        await authDb.workspace.deleteMany({ where: { id: owner.workspaceId } });
        await authDb.user.deleteMany({
          where: { id: { in: [owner.userId, editor] } },
        });
      }
    });

    it("keeps manual editing available without a provider and rejects an editor's AI call", async () => {
      expect(
        (await call("POST", route + "/preview", translation, editorCookie))
          .statusCode,
      ).toBe(403);
      const unavailable = await call("POST", route + "/preview", translation);
      expect(unavailable.statusCode, unavailable.body).toBe(409);
      expect(unavailable.json().error.code).toBe(
        "INVENTORY_CONTENT_AI_PROVIDER_REQUIRED",
      );
      expect((await call("GET", `/articles/${article.id}`)).statusCode).toBe(
        200,
      );
      expect(provider.send).not.toHaveBeenCalled();
      await mountProvider();
    });

    it("binds the reviewed input and price, sends one model call, and leaves saved values untouched", async () => {
      const challenge = await preview();
      expect(challenge.model).toBe(model);
      expect(challenge.maximumCostMicros).toBeGreaterThan(0);
      expect(challenge.sources).toEqual([
        { label: "shortDescription", value: "Werkzeug mit 22 mm Aufnahme." },
      ]);
      expect(
        (await suggest({ ...challenge, confirmation: "0".repeat(64) }))
          .statusCode,
      ).toBe(409);
      expect(provider.send).not.toHaveBeenCalled();
      modelReply([
        {
          field: "shortDescription",
          text: "Outil avec logement de 22 mm.",
          keywords: [],
        },
      ]);
      const draft = await suggest(challenge);
      expect(draft.statusCode, draft.body).toBe(200);
      expect(draft.json()).toMatchObject({
        fields: { shortDescription: "Outil avec logement de 22 mm." },
        costMicros: 2,
      });
      expect(
        JSON.stringify(provider.send.mock.calls[0]?.[0].input),
      ).not.toMatch(/PRIVATE|PURCHASE|SALES|KEYWORD/);
      expect(provider.send.mock.calls[0]?.[0].tools).toEqual([]);
      const read = await call("GET", `/articles/${article.id}`);
      expect(read.json().version).toBe(article.version);
      expect(
        read
          .json()
          .content.some((row: { locale: string }) => row.locale === "fr"),
      ).toBe(false);
      expect((await suggest(challenge)).statusCode).toBeGreaterThanOrEqual(400);
      expect(provider.send).toHaveBeenCalledTimes(1);
      const reservations = await scoped(
        owner.workspaceId,
        owner.projectId,
        (tx) =>
          tx.budgetReservation.findMany({
            where: {
              projectId: owner.projectId,
              category: "inventory_content_ai",
            },
          }),
      );
      expect(reservations).toMatchObject([
        { state: "settled", settledMicros: 2n },
      ]);
    });

    it("generates editable copy and translates existing category text without writing either record", async () => {
      const intent: Intent = {
        mode: "generate",
        targetLanguage: "fr",
        fields: ["longDescription", "keywords"],
      };
      const challenge = await preview(intent);
      expect(challenge.sources.map(({ label }) => label)).toEqual([
        "name",
        "shortDescription",
      ]);
      modelReply([
        {
          field: "longDescription",
          text: "Outil avec logement de 22 mm.\n\nDescription de l’outil.",
          keywords: [],
        },
        {
          field: "keywords",
          text: "",
          keywords: ["outil", "Outil", "logement"],
        },
      ]);
      const generation = await suggest(challenge, intent);
      expect(generation.statusCode, generation.body).toBe(200);
      expect(generation.json().fields).toMatchObject({
        longDescription: {
          schema: "orbit-doc",
          version: 1,
          blocks: [{ type: "paragraph" }, { type: "paragraph" }],
        },
        keywords: ["outil", "logement"],
      });

      const categoryResponse = await call("POST", "/categories", {
        name: "Werkzeuge",
        parentId: null,
        sortOrder: 0,
        content: [
          {
            locale: "de",
            fields: { shortDescription: "Werkzeuge für die Werkstatt" },
          },
        ],
      });
      expect(categoryResponse.statusCode, categoryResponse.body).toBe(200);
      const categoryId = categoryResponse.json().id;
      const categoryPath = `/categories/${categoryId}/content-ai`;
      const categoryPreview = await call(
        "POST",
        categoryPath + "/preview",
        translation,
      );
      expect(categoryPreview.statusCode, categoryPreview.body).toBe(200);
      const { requestId, expiresAt, confirmation } = categoryPreview.json();
      modelReply([
        {
          field: "shortDescription",
          text: "Outils pour l’atelier",
          keywords: [],
        },
      ]);
      const categoryDraft = await call("POST", categoryPath + "/suggest", {
        ...translation,
        requestId,
        expiresAt,
        confirmation,
      });
      expect(categoryDraft.statusCode, categoryDraft.body).toBe(200);
      expect(categoryDraft.json().fields.shortDescription).toBe(
        "Outils pour l’atelier",
      );
      const saved = await call("GET", `/categories/${categoryId}/content`);
      expect(
        saved
          .json()
          .content.some((row: { locale: string }) => row.locale === "fr"),
      ).toBe(false);
    });

    it("blocks private selection, invalid output and failed provider responses", async () => {
      const privateField = await call("POST", route + "/preview", {
        ...translation,
        fields: ["internalDescription"],
      });
      expect(privateField.statusCode).toBe(400);
      const generation: Intent = {
        mode: "generate",
        targetLanguage: "fr",
        fields: ["technicalDescription"],
      };
      const madeUp = await preview(generation);
      modelReply([
        {
          field: "technicalDescription",
          text: "Garantie de 42 ans.",
          keywords: [],
        },
      ]);
      expect((await suggest(madeUp, generation)).statusCode).toBe(422);
      const changedUnits = await preview();
      modelReply([
        {
          field: "shortDescription",
          text: "Outil avec logement de 22 cm.",
          keywords: [],
        },
      ]);
      const rejected = await suggest(changedUnits);
      expect(rejected.statusCode, rejected.body).toBe(422);
      expect(rejected.json().error.code).toBe(
        "INVENTORY_CONTENT_AI_OUTPUT_INVALID",
      );
      const failing = await preview();
      provider.send.mockRejectedValueOnce(
        new Error("SYNTHETIC_PROVIDER_FAILURE"),
      );
      const failed = await suggest(failing);
      expect(failed.statusCode, failed.body).toBe(409);
      expect(
        (await call("GET", `/articles/${article.id}`)).json().version,
      ).toBe(article.version);
    });
  },
);
