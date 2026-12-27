import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  authDb,
  closeDatabase,
  scoped,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import { registerModules } from "../src/modules/registry.ts";
import { cmsAgentTemplates } from "../src/modules/cms/agent-template.ts";
import { createSite } from "../src/modules/cms/sites/sites.ts";
import { createPackageProject } from "./support/package-project.ts";
import {
  createAgent,
  activateAgent,
} from "../src/platform/agents/definitions/service.ts";
import {
  AgentConfig,
  configHash,
} from "../src/platform/agents/definitions/schema.ts";
import { registeredTools } from "../src/platform/modules/contributions.ts";
import { executeAgentCapability } from "../src/platform/agents/capabilities.ts";
import { agentToolCatalog } from "../src/platform/agents/definitions/catalog.ts";
import { assertTemplateRules } from "../src/platform/agents/definitions/templates.ts";
import {
  modePermits,
  type AgentPrincipal,
} from "../src/platform/agents/principal.ts";
import { agentTestWorkJob, agentWorkJob } from "../src/platform/agents/work-orders/execute.ts";
import { retryWorkOrder, startManualWorkOrder } from "../src/platform/agents/work-orders/service.ts";
import { workOrderProgressView } from "../src/platform/agents/work-orders/progress.ts";
import { createTask } from "../src/modules/work/tasks.ts";
import { userActor } from "../src/modules/work/common.ts";
import {
  cmsDraftCreateTool,
  cmsDraftUpdateTool,
  textInlines,
  textToDoc,
} from "../src/modules/cms/tools.ts";
import { responsesTool } from "../src/platform/agents/tools/registry.ts";
import { createRevision } from "../src/modules/cms/entries/revisions.ts";
import { editorialEvidenceCurrent } from "../src/modules/cms/editorial-context.ts";
import { decideActionRequest } from "../src/modules/action-requests.ts";
import { data, update } from "../src/shared.ts";

const mock = vi.hoisted(() => ({
  replies: [] as unknown[][],
  requests: [] as any[],
  beforeRespond: undefined as undefined | ((request: any) => Promise<void>),
  legacyContext: false,
}));
vi.mock("../../../packages/ai/src/index.ts", async (original) => ({
  ...(await original<typeof import("../../../packages/ai/src/index.ts")>()),
  respond: vi.fn(async (request: any) => {
    mock.requests.push(request);
    await mock.beforeRespond?.(request);
    const output = mock.replies.shift();
    if (!output) throw new Error("UNEXPECTED_MODEL_CALL");
    return {
      output,
      usage: {
        model: request.route.model,
        inputTokens: 100,
        cachedTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 20,
        reasoningTokens: 0,
        costMicros: 7,
      },
      responseId: randomUUID(),
      truncated: false,
    };
  }),
}));
vi.mock("../src/platform/agents/structured-run.ts", async (original) => {
  const actual = await original<typeof import("../src/platform/agents/structured-run.ts")>();
  return {
    ...actual,
    runStructured: (scope: Parameters<typeof actual.runStructured>[0], spec: Parameters<typeof actual.runStructured>[1]) =>
      actual.runStructured(scope, mock.legacyContext ? { ...spec, workContext: false } : spec),
  };
});
registerModules();
const template = cmsAgentTemplates[0]!;
const params = (siteId: string, locales = ["en", "de"]) => ({
  siteId,
  locales,
  audience: "Owners of small workshops",
  topics: ["Tool maintenance"],
  voice: "Practical and clear",
  minWords: 800,
  maxWords: 1500,
  proposePublication: false,
  socialBrief: false,
  imagePolicy: "none",
});
const configFor = (siteId: string, changes: Record<string, unknown> = {}) =>
  AgentConfig.parse({
    ...template.defaults,
    templateKey: template.key,
    parameters: params(siteId),
    ...changes,
  });
const functionCall = (name: string, args: unknown) => [
  {
    type: "function_call",
    call_id: randomUUID(),
    name,
    arguments: JSON.stringify(args),
  },
];
const done = [
  {
    type: "message",
    role: "assistant",
    content: [
      {
        type: "output_text",
        text: JSON.stringify({
          outcome: "done",
          summary: "The article draft is saved for review.",
        }),
      },
    ],
  },
];

describe("Blog & SEO agent contracts", () => {
  const prior = process.env.ORBIT_CMS;
  beforeAll(() => {
    process.env.ORBIT_CMS = "true";
  });
  afterAll(() => {
    if (prior === undefined) delete process.env.ORBIT_CMS;
    else process.env.ORBIT_CMS = prior;
  });
  it("has no project or brand constants and keeps direct publication unavailable", () => {
    const config = configFor(randomUUID());
    expect(() => assertTemplateRules(config)).not.toThrow();
    expect(() => assertTemplateRules({ ...config, mode: "execute" })).toThrow(
      "AGENT_TEMPLATE_RULE",
    );
    expect(() =>
      assertTemplateRules({
        ...config,
        parameters: { ...config.parameters, siteId: "foreign" },
      }),
    ).toThrow("AGENT_TEMPLATE_RULE");
    expect(() =>
      assertTemplateRules({
        ...config,
        tools: config.tools.filter((t) => t !== "cms_entries"),
      }),
    ).toThrow("AGENT_TEMPLATE_RULE");
    expect(JSON.stringify(template)).not.toMatch(
      /familyplan|uliquid|familyplan\.cloud/i,
    );
    for (const name of config.tools) {
      const tool = registeredTools().find((t) => t.name === name)!;
      expect(tool, name).toBeTruthy();
      expect(tool.exposure?.agent, name).toBe(true);
      expect(tool.catalog?.title.de, name).toBeTruthy();
      expect(modePermits("draft", tool.risk, tool.agentMinMode), name).toBe(
        true,
      );
    }
  });
  it.each([cmsDraftCreateTool, cmsDraftUpdateTool])(
    "sends a typed strict drafting schema for $name while MCP retains rich input",
    (tool) => {
      const definition = responsesTool(tool);
      expect(definition).toMatchObject({
        strict: true,
        parameters: {
          properties: {
            text: { type: ["string", "null"] },
            seo: {
              anyOf: [
                {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    seoTitle: { type: ["string", "null"] },
                  },
                },
                { type: "null" },
              ],
            },
          },
        },
      });
      expect(definition.parameters).not.toHaveProperty("properties.body");
      expect(definition.parameters).not.toHaveProperty("properties.fields");
      expect(tool.parameters.shape).toHaveProperty("body");
      expect(tool.parameters.shape).toHaveProperty("fields");
    },
  );
  it("turns safe inline links into document links without making HTML executable", () => {
    expect(
      textInlines("Read [guide](https://example.invalid/guide/) now"),
    ).toEqual([
      { text: "Read " },
      { text: "guide", link: { href: "https://example.invalid/guide/" } },
      { text: " now" },
    ]);
    expect(
      JSON.stringify(
        textToDoc(
          "## Guide\n\n<script>alert(1)</script>\n\n- [bad](javascript:alert)",
        ),
      ),
    ).not.toContain('"href":"javascript:');
    expect(textInlines("Plain text")).toEqual([{ text: "Plain text" }]);
  });
  it("keeps legacy config hashes unchanged and bounds new research/output settings", () => {
    const base = configFor(randomUUID());
    const legacy = {
      ...base,
      templateKey: null,
      parameters: undefined,
      model: { override: null },
      limits: {
        maxModelCalls: 4,
        maxToolCalls: 8,
        wallSeconds: 120,
        maxRunsPerDay: 3,
        maxConcurrent: 1,
      },
    };
    expect(AgentConfig.parse(legacy).limits).not.toHaveProperty(
      "maxWebSearches",
    );
    expect(configHash(legacy)).toBe(configHash(AgentConfig.parse(legacy)));
    expect(
      AgentConfig.safeParse({
        ...base,
        limits: { ...base.limits, maxWebSearches: 4 },
      }).success,
    ).toBe(false);
    expect(
      AgentConfig.safeParse({
        ...base,
        model: { override: null, maxOutputTokens: 16001 },
      }).success,
    ).toBe(false);
  });
});

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
describe.skipIf(!enabled)("Blog & SEO agent across projects (SQL)", () => {
  async function projectFixture(name: string) {
    const p = await createPackageProject({ name });
    return {
      ...p,
      run: <T>(fn: (tx: DbTx) => Promise<T>) =>
        scoped(p.owner.workspaceId, p.owner.projectId, fn),
    };
  }
  type Project = Awaited<ReturnType<typeof projectFixture>>;
  let p: Project, other: Project, siteId: string, otherSiteId: string;
  const previous: Record<string, string | undefined> = {};
  const flags = {
    ORBIT_CMS: "true",
    ORBIT_WORK: "true",
    ORBIT_MODULES: "true",
    ORBIT_AGENT_PLATFORM: "true",
    ORBIT_AGENT_AUTOMATION: "true",
  };
  async function enableModules(project: Project) {
    for (const moduleId of ["cms", "knowledge", "work"])
      await project.run((tx) =>
        tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId: project.owner.workspaceId,
              projectId: project.owner.projectId,
              moduleId,
            },
          },
          create: {
            workspaceId: project.owner.workspaceId,
            projectId: project.owner.projectId,
            moduleId,
            enabled: true,
            moduleVersion: "1.0.0",
            changedBy: project.owner.userId,
          },
          update: { enabled: true },
        }),
      );
  }
  async function agent(
    project = p,
    site = siteId,
    changes: Record<string, unknown> = {},
  ) {
    const config = configFor(site, changes);
    const created = await project.run((tx) =>
      createAgent(tx, project.owner, { config }),
    );
    const active = await project.run((tx) =>
      activateAgent(tx, project.owner, created.id, {
        version: created.version,
        configHash: configHash(created.definition.draft),
      }),
    );
    const principal: AgentPrincipal = {
      kind: "agent",
      userId: project.owner.userId,
      agentId: active.id,
      agentVersion: active.definition.activation!.version,
      workOrderId: randomUUID(),
      depth: 0,
      ceilingMicros: 1_000_000,
      allow: {
        tools: new Set(config.tools),
        modules: new Set(config.modules),
        mode: "draft",
        knowledge: config.knowledge,
      },
    };
    return { active, principal, config };
  }
  async function op(
    who: Awaited<ReturnType<typeof agent>>,
    name: string,
    args: unknown,
    project = p,
  ) {
    const tool = registeredTools().find((t) => t.name === name)!;
    const result = await executeAgentCapability(
      who.principal,
      tool,
      {
        scope: project.owner,
        runId: randomUUID(),
        conversationId: randomUUID(),
        callIndex: 1,
      },
      args,
    );
    expect(tool.outputSchema!.safeParse(result.output).success).toBe(true);
    const out = result.output as any;
    return out.schemaVersion === 1 ? out.result : out;
  }
  const draft = (site = siteId, title = "Maintaining hand tools") => ({
    locale: "en",
    siteIds: [site],
    title,
    excerpt: "A practical guide to maintaining tools.",
    text: "## Start here\n\nCheck your tools regularly.",
    seo: {
      seoTitle: title,
      metaDescription: "Practical steps for keeping tools in good condition.",
    },
    idempotencyKey: randomUUID(),
  });
  beforeAll(async () => {
    for (const k of Object.keys(flags)) previous[k] = process.env[k];
    process.env.ORBIT_MODULES = "false";
    p = await projectFixture("Synthetic workshop publisher");
    other = await projectFixture("Synthetic garden publisher");
    Object.assign(process.env, flags);
    await enableModules(p);
    await enableModules(other);
    siteId = (
      await p.run((tx) =>
        createSite(tx, p.owner, {
          name: "Workshop",
          baseUrl: "https://workshop.example.invalid",
          locales: ["en", "de"],
          defaultLocale: "en",
          routes: {
            article: { en: "/guides/{slug}/", de: "/ratgeber/{slug}/" },
          },
        }),
      )
    ).site.id;
    otherSiteId = (
      await other.run((tx) =>
        createSite(tx, other.owner, {
          name: "Garden",
          baseUrl: "https://garden.example.invalid",
          locales: ["fr", "es"],
          defaultLocale: "fr",
          routes: {
            article: { fr: "/articles/{slug}/", es: "/articulos/{slug}/" },
          },
        }),
      )
    ).site.id;
  }, 120_000);
  beforeEach(() => {
    mock.replies.length = 0;
    mock.requests.length = 0;
    mock.legacyContext = false;
    mock.beforeRespond = undefined;
  });
  afterAll(async () => {
    for (const [k, value] of Object.entries(previous))
      if (value === undefined) delete process.env[k];
      else process.env[k] = value;
    await p?.cleanup();
    await other?.cleanup();
    await closeDatabase();
  });
  it("validates the selected project site and languages on save", async () => {
    await expect(agent(p, otherSiteId)).rejects.toMatchObject({
      code: "CMS_EDITORIAL_SITE_UNAVAILABLE",
    });
    await expect(
      agent(p, siteId, { parameters: params(siteId, ["fr"]) }),
    ).rejects.toMatchObject({ code: "CMS_EDITORIAL_SITE_UNAVAILABLE" });
    await expect(
      agent(other, otherSiteId, {
        parameters: {
          ...params(otherSiteId, ["fr", "es"]),
          audience: "Gardeners",
          topics: ["Garden planning"],
        },
      }),
    ).resolves.toBeTruthy();
  });
  it("saves, deduplicates and translates drafts, with the agent identity and no publication", async () => {
    const who = await agent();
    const input = draft();
    const created = await op(who, "cms_draft_create", input);
    expect(await op(who, "cms_draft_create", input)).toMatchObject({
      entryId: created.entryId,
      deduplicated: true,
    });
    await expect(
      op(who, "cms_draft_create", { ...input, title: "Different payload" }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    const translation = await op(who, "cms_draft_create", {
      ...draft(),
      locale: "de",
      title: "Werkzeug pflegen",
      translationOf: created.entryId,
    });
    const english = await op(who, "cms_entry_get", {
      entryId: created.entryId,
    });
    expect(english.entry.origin).toBe("assistant");
    expect(english.entry.status).toBe("draft");
    const compact = await op(who, "cms_entry_get", {
      entryId: created.entryId,
      includeBody: false,
    });
    expect(compact).toMatchObject({ wordCount: 6, bodyOmitted: true });
    expect(compact.draft).not.toHaveProperty("body");
    expect(compact.preflight).toEqual(english.preflight);
    expect(english.translations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: translation.entryId, locale: "de" }),
      ]),
    );
    await expect(
      op(who, "cms_publish_propose", { entryId: created.entryId }),
    ).rejects.toMatchObject({ code: "CMS_EDITORIAL_DRAFT_ONLY" });
    await op(who, "cms_draft_update", {
      entryId: created.entryId,
      version: created.draftVersion,
      title: "Updated title",
    });
    await expect(
      op(who, "cms_draft_update", {
        entryId: created.entryId,
        version: created.draftVersion,
        title: "Stale overwrite",
      }),
    ).rejects.toMatchObject({ code: "CMS_DRAFT_STALE" });
  });
  it("refuses other-project references, other sites, unsupported locales and read-mode writes", async () => {
    const who = await agent();
    const garden = await agent(other, otherSiteId, {
      parameters: params(otherSiteId, ["fr"]),
    });
    const foreign = await op(
      garden,
      "cms_draft_create",
      { ...draft(otherSiteId), locale: "fr" },
      other,
    );
    await expect(
      op(who, "cms_draft_create", draft(otherSiteId)),
    ).rejects.toMatchObject({ code: "CMS_EDITORIAL_TARGET_FORBIDDEN" });
    await expect(
      op(who, "cms_draft_create", { ...draft(), locale: "fr" }),
    ).rejects.toMatchObject({ code: "CMS_EDITORIAL_TARGET_FORBIDDEN" });
    await expect(
      op(who, "cms_draft_update", {
        entryId: foreign.entryId,
        version: 1,
        title: "Cross-project overwrite",
      }),
    ).rejects.toMatchObject({ code: "CMS_ENTRY_NOT_FOUND" });
    await expect(
      op(who, "cms_draft_create", {
        ...draft(),
        translationOf: foreign.entryId,
      }),
    ).rejects.toMatchObject({ code: "CMS_ENTRY_NOT_FOUND" });
    who.principal.allow.mode = "read";
    await expect(op(who, "cms_draft_create", draft())).rejects.toMatchObject({
      code: "AGENT_PRINCIPAL_FORBIDDEN",
    });
  });
  it("keeps publication as a human decision with exact agent attribution", async () => {
    const who = await agent(p, siteId, {
      parameters: { ...params(siteId), proposePublication: true },
    });
    const created = await op(who, "cms_draft_create", draft());
    const proposal = await op(who, "cms_publish_propose", {
      entryId: created.entryId,
      draftVersion: created.draftVersion,
    });
    expect(proposal.status).toBe("pending_approval");
    const row = await p.run((tx) =>
      tx.entity.findFirstOrThrow({
        where: { id: proposal.actionRequestId, projectId: p.owner.projectId },
      }),
    );
    expect(data(row).requestedBy).toMatchObject({
      kind: "agent",
      agentId: who.active.id,
      workOrderId: who.principal.workOrderId,
    });
    const current = await op(who, "cms_entry_get", {
      entryId: created.entryId,
    });
    expect(current.entry.publishedRevisionId).toBeNull();
    expect(current.pendingRequest).toBeTruthy();
  });
  it("keeps a recovered editorial draft and requires 48 hours for a new approval proposal", async () => {
    const who = await agent(p, siteId, {
      parameters: { ...params(siteId), proposePublication: true },
    });
    const plannedAt = new Date(Date.now() - 30 * 60_000).toISOString();
    await p.run((tx) =>
      tx.agentWorkOrder.create({
        data: {
          workspaceId: p.owner.workspaceId,
          projectId: p.owner.projectId,
          id: who.principal.workOrderId,
          target: "agent",
          agentId: who.active.id,
          agentVersion: who.principal.agentVersion,
          origin: "schedule",
          originRef: plannedAt,
          idempotencyKey: `agent:${who.active.id}:slot:${plannedAt}`,
          requestedBy: { kind: "schedule" },
          sponsorUserId: p.owner.userId,
          allow: { modules: who.config.modules },
          goal: "",
          input: { schedule: { plannedAt, timeZone: "Europe/Berlin", recovered: true } },
          status: "running",
          startedAt: new Date(),
          ceilingMicros: 1_000_000n,
        },
      }),
    );
    const created = await op(who, "cms_draft_create", draft(siteId, "A reviewed maintenance plan"));
    const base = { entryId: created.entryId, draftVersion: created.draftVersion };
    const afterHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    await expect(op(who, "cms_publish_propose", base))
      .rejects.toMatchObject({ code: "CMS_RECOVERY_LEAD_TIME_REQUIRED" });
    await expect(op(who, "cms_publish_propose", { ...base, at: afterHours(-1) }))
      .rejects.toMatchObject({ code: "CMS_SCHEDULE_TOO_SOON" });
    await expect(op(who, "cms_publish_propose", { ...base, at: afterHours(47) }))
      .rejects.toMatchObject({ code: "CMS_RECOVERY_LEAD_TIME_REQUIRED" });
    const draftBeforeProposal = await op(who, "cms_entry_get", { entryId: created.entryId });
    expect(draftBeforeProposal.pendingRequest).toBeNull();
    expect(draftBeforeProposal.entry.publishedRevisionId).toBeNull();
    const at = afterHours(49);
    const proposal = await op(who, "cms_publish_propose", { ...base, at });
    expect(proposal.status).toBe("pending_approval");
    const approval = await p.run((tx) =>
      tx.entity.findFirstOrThrow({
        where: { id: proposal.actionRequestId, projectId: p.owner.projectId },
      }),
    );
    expect(data(approval).payload).toMatchObject({
      recoveredAgent: true,
      schedule: { mode: "at", at },
    });
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(at) + 60_000);
    try {
      await expect(p.run((tx) =>
        decideActionRequest(tx, p.owner, proposal.actionRequestId, {
          version: approval.version,
          packageHash: data(approval).packageHash,
          decision: "approve",
        }),
      )).rejects.toMatchObject({ code: "CMS_SCHEDULE_PASSED" });
    } finally {
      clock.mockRestore();
    }
    const current = await op(who, "cms_entry_get", { entryId: created.entryId });
    expect(current.entry.publishedRevisionId).toBeNull();
    expect(current.pendingRequest).toBeTruthy();
    expect(mock.requests).toHaveLength(0);
  });
  it("filters facts by source restrictions and blocks stale product evidence", async () => {
    const who = await agent();
    const context = await op(who, "cms_editorial_context", {});
    expect(context.site.id).toBe(siteId);
    expect(context.publicFacts.length).toBeGreaterThan(0);
    const fact = context.publicFacts[0];
    expect(
      (
        await op(who, "cms_editorial_context", {
          q: "a-nonexistent-editorial-fact",
        })
      ).publicFacts,
    ).toEqual([]);
    expect(
      (await op(who, "cms_editorial_context", { q: fact.key })).publicFacts,
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: fact.id })]),
    );
    await expect(
      op(who, "cms_editorial_context", { locale: "fr" }),
    ).rejects.toMatchObject({ code: "CMS_EDITORIAL_TARGET_FORBIDDEN" });
    const created = await op(who, "cms_draft_create", {
      ...draft(),
      factIds: [fact.id],
    });
    const before = await op(who, "cms_entry_get", { entryId: created.entryId });
    const revision = await p.run((tx) =>
      createRevision(tx, p.owner, created.entryId),
    );
    expect(before.preflight.issues).not.toContainEqual({
      code: "CMS_EDITORIAL_EVIDENCE_CHANGED",
    });
    await p.run(async (tx) => {
      const row = await tx.entity.findFirstOrThrow({ where: { id: fact.id } });
      await update(tx, p.owner, row, {
        ...data(row),
        value: "Updated product fact",
      });
    });
    const after = await op(who, "cms_entry_get", { entryId: created.entryId });
    expect(after.preflight.issues).toContainEqual({
      code: "CMS_EDITORIAL_EVIDENCE_CHANGED",
    });
    // Identical wording with new evidence cannot revive an old immutable approval.
    await op(who, "cms_draft_update", {
      entryId: created.entryId,
      version: after.draft.version,
      factIds: [fact.id],
    });
    expect(
      await p.run((tx) =>
        editorialEvidenceCurrent(
          tx,
          p.owner,
          created.entryId,
          revision.revision,
        ),
      ),
    ).toBe(false);
    // A newer draft may be grounded in the new version; the old revision still fails.
    await op(who, "cms_draft_update", {
      entryId: created.entryId,
      version: after.draft.version + 1,
      text: "Updated article grounded in the changed fact.",
      factIds: [fact.id],
    });
    expect(
      await p.run((tx) =>
        editorialEvidenceCurrent(
          tx,
          p.owner,
          created.entryId,
          revision.revision,
        ),
      ),
    ).toBe(false);
    const updated = await op(who, "cms_entry_get", {
      entryId: created.entryId,
    });
    expect(updated.preflight.issues).not.toContainEqual({
      code: "CMS_EDITORIAL_EVIDENCE_CHANGED",
    });
    who.principal.allow.knowledge = { sourceIds: [] };
    expect((await op(who, "cms_editorial_context", {})).publicFacts).toEqual(
      [],
    );
    await expect(
      op(who, "cms_draft_create", { ...draft(), factIds: [fact.id] }),
    ).rejects.toMatchObject({ code: "FACT_NOT_USABLE" });
  });
  it("prepares image generation with one exact human approval and no paid call", async () => {
    await p.run((tx) =>
      tx.projectModule.upsert({
        where: {
          workspaceId_projectId_moduleId: {
            workspaceId: p.owner.workspaceId,
            projectId: p.owner.projectId,
            moduleId: "marketing",
          },
        },
        create: {
          workspaceId: p.owner.workspaceId,
          projectId: p.owner.projectId,
          moduleId: "marketing",
          enabled: true,
          moduleVersion: "1.0.0",
          changedBy: p.owner.userId,
        },
        update: { enabled: true },
      }),
    );
    const who = await agent(p, siteId, {
      modules: [...template.defaults.modules!, "marketing"],
      tools: [...template.defaults.tools!, "marketing_image_propose"],
      parameters: { ...params(siteId), imagePolicy: "request" },
    });
    const brief = {
      name: "Workshop article hero",
      prompt: "A tidy independent workshop with hand tools in soft daylight.",
      size: "1536x1024",
      quality: "low",
      background: "opaque",
      validUses: ["blog"],
    };
    const proposal = await op(who, "marketing_image_propose", brief);
    expect(await op(who, "marketing_image_propose", brief)).toEqual(proposal);
    const row = await p.run((tx) =>
      tx.entity.findFirstOrThrow({ where: { id: proposal.actionRequestId } }),
    );
    expect(data(row)).toMatchObject({
      actionType: "image.generate",
      status: "pending",
      requestedBy: { agentId: who.active.id },
      payload: { prompt: brief.prompt, maxCostMicros: 50_000 },
    });
    expect(mock.requests).toHaveLength(0);
  });
  it("rechecks the requester's Knowledge access before exposing public facts", async () => {
    const who = await agent();
    who.principal.requesterUserId = p.editor.userId;
    const prior = process.env.ORBIT_MODULE_ROLES;
    process.env.ORBIT_MODULE_ROLES = "true";
    try {
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: p.owner.workspaceId,
          projectId: p.owner.projectId,
          userId: p.editor.userId,
          moduleId: "knowledge",
          role: "none",
          changedBy: p.owner.userId,
        },
      });
      await expect(op(who, "cms_editorial_context", {})).rejects.toMatchObject({
        code: "MODULE_NOT_AVAILABLE",
      });
    } finally {
      await authDb.projectMemberModuleRole.deleteMany({
        where: {
          projectId: p.owner.projectId,
          userId: p.editor.userId,
          moduleId: "knowledge",
        },
      });
      if (prior === undefined) delete process.env.ORBIT_MODULE_ROLES;
      else process.env.ORBIT_MODULE_ROLES = prior;
    }
  });
  it("reuses exact draft and pending publication receipts across configured-agent attempts", async () => {
    const who = await agent(p, siteId, {
      parameters: { ...params(siteId), proposePublication: true },
    });
    const input = draft(siteId, "Retry-safe editorial draft");
    const created = await op(who, "cms_draft_create", input);
    const proposalInput = { entryId: created.entryId, draftVersion: created.draftVersion };
    const proposal = await op(who, "cms_publish_propose", proposalInput);
    const retry = {
      ...who,
      principal: {
        ...who.principal,
        workOrderId: randomUUID(),
        retryOfWorkOrderId: who.principal.workOrderId,
        retryRootWorkOrderId: who.principal.workOrderId,
      },
    };

    await expect(op(retry, "cms_draft_create", { ...input, idempotencyKey: randomUUID() }))
      .resolves.toMatchObject({ entryId: created.entryId, draftVersion: created.draftVersion, deduplicated: true });
    await expect(op(retry, "cms_draft_create", { ...input, title: "Different generated title", idempotencyKey: randomUUID() }))
      .rejects.toMatchObject({ code: "CMS_AGENT_DRAFT_RETRY_CONFLICT" });
    await expect(op(retry, "cms_publish_propose", proposalInput))
      .resolves.toMatchObject({ actionRequestId: proposal.actionRequestId, status: "pending_approval", deduplicated: true });
    await expect(op(retry, "cms_publish_propose", { ...proposalInput, changeNote: "Changed approval" }))
      .rejects.toMatchObject({ code: "CMS_AGENT_APPROVAL_RETRY_CONFLICT" });
    const current = await op(retry, "cms_entry_get", { entryId: created.entryId });
    expect(current.pendingRequest.id).toBe(proposal.actionRequestId);
    expect(current.entry.publishedRevisionId).toBeNull();
  });

  it("runs the real work-order handler with a scripted provider and bounded article output", async () => {
    const who = await agent();
    const order = await p.run((tx) =>
      startManualWorkOrder(tx, p.owner, who.active.id, {
        requestId: randomUUID(),
        goal: "Prepare one article draft",
      }),
    );
    mock.replies.push(
      functionCall("cms_editorial_context", {}),
      functionCall("cms_draft_create", {
        ...draft(siteId, "Worker-created article"),
        seo: {
          seoTitle: "Workshop maintenance",
          metaDescription: null,
          robots: null,
        },
      }),
      done,
    );
    await agentWorkJob.handler({
      scope: { ...p.owner, userId: "worker" },
      jobId: randomUUID(),
      job: { resourceId: order.id },
      executionMode: "test",
    });
    const result = await p.run((tx) =>
      tx.agentWorkOrder.findFirstOrThrow({ where: { id: order.id } }),
    );
    expect(result.status, result.errorCode ?? "").toBe("succeeded");
    expect(mock.requests).toHaveLength(3);
    expect(mock.requests.every((r) => r.route.maxOutputTokens === 7000)).toBe(
      true,
    );
    expect(JSON.stringify(mock.requests[0])).toContain(siteId);
    expect(JSON.stringify(mock.requests[0])).not.toContain(otherSiteId);
    expect(Number(result.spentMicros)).toBe(21);
    expect(result.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tool: "cms_draft_create",
          outcome: "succeeded",
        }),
      ]),
    );
  });
  const blogSchedule = [{ kind: "schedule", rhythm: "weekly", times: ["09:00"], days: [2, 6] }];
  const blogTools = [...template.defaults.tools!, "work_search_tasks", "work_get_task", "work_propose_comment", "work_propose_tasks"];

  async function blogWorkflow(maxModelCalls = 8) {
    const who = await agent(p, siteId, {
      name: "Synthetic household blog",
      modules: [...template.defaults.modules!, "work"],
      tools: blogTools,
      limits: { ...template.defaults.limits!, maxModelCalls },
      budget: { runCeilingMicros: 1_000_000, monthlyCeilingMicros: 1_000_000 },
      triggers: blogSchedule,
    });
    const editorialTopic = `Household checklist ${randomUUID()}`;
    const related = await op(who, "cms_draft_create", {
      ...draft(siteId, `Existing guide ${randomUUID()}`),
      text: Array.from({ length: 60 }, (_, i) => `Paragraph ${i} — ${"家族の予定と共同の家事。".repeat(34)}`).join("\n\n"),
    });
    const task = await p.run((tx) => createTask(tx, p.owner, {
      title: editorialTopic,
      description: Array.from({ length: 30 }, (_, i) => `Brief section ${i} · ${"Plan, review and cite useful sources. ".repeat(27)}`).join("\n"),
    }, userActor(p.owner)));
    const reads = [
      functionCall("cms_editorial_context", {}),
      functionCall("cms_entries", { siteId, limit: 5 }),
      functionCall("work_search_tasks", { query: editorialTopic, openOnly: true }),
      functionCall("work_get_task", { number: task.number }),
      functionCall("cms_entry_get", { entryId: related.entryId, includeBody: false }),
    ];
    return { who, editorialTopic, reads, related };
  }

  it.each([4, 5])("reproduces the historical context block after %i paid read turns", async (rounds) => {
    const { who, editorialTopic, reads } = await blogWorkflow();
    mock.legacyContext = true;
    const steps: unknown[][] = rounds === 4 ? [...reads.slice(0, 3), reads[2]!] : reads;
    // Simulated historic replay inflation. The old byte check counted even
    // provider-only historical items, alongside the full schemas and reads.
    steps[steps.length - 1] = [
      { type: "reasoning", summary: [], encrypted_content: "s".repeat(64_001) },
      ...steps.at(-1)!,
    ];
    mock.replies.push(...steps, done);
    const order = await p.run((tx) => startManualWorkOrder(tx, p.owner, who.active.id, {
      requestId: randomUUID(), mode: "test", goal: editorialTopic,
      testTargetLocal: "2030-01-04T09:00",
      expectedActivationVersion: who.principal.agentVersion,
    }));
    await agentTestWorkJob.handler({
      scope: { ...p.owner, userId: "worker" }, jobId: randomUUID(),
      job: { resourceId: order.id }, executionMode: "test",
    });
    const result = await p.run((tx) => tx.agentWorkOrder.findUniqueOrThrow({ where: { id: order.id } }));
    expect(result).toMatchObject({ status: "blocked", errorCode: "AGENT_CONTEXT_LIMIT" });
    expect(mock.requests).toHaveLength(rounds);
    expect(Number(result.spentMicros)).toBe(rounds * 7);
    expect((result.result as { actionRequestIds: string[] }).actionRequestIds).toEqual([]);
    const retry = await p.run((tx) =>
      retryWorkOrder(tx, p.owner, order.id, { requestId: randomUUID() }),
    );
    expect(retry).toMatchObject({ mode: "test", testTargetAt: order.testTargetAt });
  });

  it("completes a manual schedule-only blog test beyond eight model calls without product writes", async () => {
    const { who, editorialTopic, reads, related } = await blogWorkflow(12);
    const context = await op(who, "cms_editorial_context", {});
    const fact = context.publicFacts[0];
    const targetLocal = "2030-01-04T09:00";
    const targetAt = "2030-01-04T08:00:00.000Z";
    await p.run((tx) => tx.project.update({
      where: { id: p.owner.projectId },
      data: { timezone: "Europe/Berlin" },
    }));
    const before = await p.run((tx) => Promise.all([
      tx.cmsEntry.count({ where: { projectId: p.owner.projectId } }),
      tx.entity.count({ where: { kind: "action_requests", projectId: p.owner.projectId } }),
      tx.agentScheduleCursor.findMany({ where: { agentId: who.active.id } }),
      tx.agentScheduleSlot.findMany({ where: { agentId: who.active.id } }),
    ]));
    const input = {
      requestId: randomUUID(),
      mode: "test",
      goal: editorialTopic,
      testTargetLocal: targetLocal,
      expectedActivationVersion: who.principal.agentVersion,
    };
    await expect(p.run((tx) => startManualWorkOrder(tx, p.owner, who.active.id, {
      ...input, mode: "live",
    }))).rejects.toMatchObject({ name: "ZodError" });
    await expect(p.run((tx) => startManualWorkOrder(tx, p.owner, who.active.id, {
      ...input, testTargetLocal: "2030-03-31T02:30",
    }))).rejects.toMatchObject({ code: "AGENT_TEST_TARGET_INVALID" });
    const start = () => p.run((tx) => startManualWorkOrder(tx, p.owner, who.active.id, input));
    const [order, duplicate] = await Promise.all([start(), start()]);
    expect(duplicate.id).toBe(order.id);
    expect(order.testTargetAt).toBe(targetAt);
    await expect(p.run((tx) => startManualWorkOrder(tx, p.owner, who.active.id, {
      ...input, testTargetLocal: "2030-01-04T10:00",
    }))).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    await expect(p.run((tx) => startManualWorkOrder(tx, p.owner, who.active.id, {
      ...input, requestId: randomUUID(),
    }))).rejects.toMatchObject({ code: "AGENT_CONCURRENCY_LIMIT" });

    mock.replies.push(
      reads[0]!,
      reads[2]!,
      reads[3]!,
      functionCall("cms_editorial_context", { q: "checklist" }),
      reads[1]!,
      reads[4]!,
      functionCall("cms_draft_create", { ...draft(siteId, editorialTopic), factIds: [fact.id] }),
      // Use the real fixture draft for mock approval. A simulated creation has no entry ID.
      functionCall("cms_publish_propose", {
        entryId: related.entryId, draftVersion: related.draftVersion, at: targetAt,
      }),
      done,
    );
    let observedProgress: Awaited<ReturnType<typeof workOrderProgressView>> | undefined;
    let liveStatus: string | undefined;
    let liveSteps: unknown;
    mock.beforeRespond = async () => {
      if (mock.requests.length !== 2) return;
      await vi.waitFor(async () => {
        const snapshot = await p.run(async (tx) => {
          const row = await tx.agentWorkOrder.findUniqueOrThrow({ where: { id: order.id } });
          return { row, progress: await workOrderProgressView(tx, p.owner, row) };
        });
        expect(snapshot.progress.calls.some(({ attempt }) => attempt === 2)).toBe(true);
        observedProgress = snapshot.progress;
        liveStatus = snapshot.row.status;
        liveSteps = snapshot.row.steps;
      }, { timeout: 5000 });
    };
    await agentTestWorkJob.handler({
      scope: { ...p.owner, userId: "worker" }, jobId: randomUUID(),
      job: { resourceId: order.id }, executionMode: "test",
    });
    const result = await p.run((tx) => tx.agentWorkOrder.findUniqueOrThrow({ where: { id: order.id } }));
    expect(result.status, result.errorCode ?? "").toBe("succeeded");
    expect(liveStatus).toBe("running");
    expect(liveSteps).toEqual([expect.objectContaining({ tool: "cms_editorial_context" })]);
    expect(observedProgress?.spend.settledMicros).toBe(7);
    expect(JSON.stringify(observedProgress?.calls)).not.toContain(editorialTopic);
    expect(observedProgress?.calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ attempt: 1, inputTokens: 100, phase: "succeeded" }),
      expect.objectContaining({ attempt: 2, inputBytes: expect.any(Number), inputLimitTokens: expect.any(Number) }),
    ]));
    expect(mock.requests).toHaveLength(9);
    const first = mock.requests[0];
    expect(JSON.parse(first.input[0].content)).toMatchObject({
      runMode: "test",
      manualTest: { startedAt: result.startedAt?.toISOString(), targetAt },
    });
    expect(JSON.parse(first.input[0].content)).not.toHaveProperty("schedule");
    expect(first.instructions).toContain("trusted schedule.plannedAt");
    expect(JSON.stringify(mock.requests[1].input)).toContain(fact.id);
    expect(result.steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ tool: "cms_publish_propose", code: "AGENT_TEST_ACTION_SIMULATED" }),
    ]));
    expect(Number(result.spentMicros)).toBe(63);
    expect(result.result).toMatchObject({ actionRequestIds: [], testPreviews: [{ title: editorialTopic }] });
    const after = await p.run((tx) => Promise.all([
      tx.cmsEntry.count({ where: { projectId: p.owner.projectId } }),
      tx.entity.count({ where: { kind: "action_requests", projectId: p.owner.projectId } }),
      tx.agentScheduleCursor.findMany({ where: { agentId: who.active.id } }),
      tx.agentScheduleSlot.findMany({ where: { agentId: who.active.id } }),
    ]));
    expect(after).toEqual(before);
    expect(await p.run((tx) => tx.domainEvent.count({
      where: { projectId: p.owner.projectId, subjectType: "platform.agent_work_order", subjectId: order.id },
    }))).toBe(0);
  });

  it("returns an incomplete blog handoff on the twelfth call after eleven reads", async () => {
    const { who, editorialTopic, reads } = await blogWorkflow(12);
    const order = await p.run((tx) => startManualWorkOrder(tx, p.owner, who.active.id, {
      requestId: randomUUID(), mode: "test", goal: editorialTopic,
    }));
    const summary = "Candidate checked. Draft and approval remain open.";
    mock.replies.push(...reads, ...reads, reads[3]!);
    mock.beforeRespond = async (request) => {
      if (mock.requests.length !== 12) return;
      if (request.tools.length) {
        mock.replies.push(reads[3]!);
        return;
      }
      mock.replies.push([{
        type: "message", role: "assistant", content: [{
          type: "output_text", text: JSON.stringify({ outcome: "needs_human", summary }),
        }],
      }]);
    };
    await agentTestWorkJob.handler({
      scope: { ...p.owner, userId: "worker" }, jobId: randomUUID(),
      job: { resourceId: order.id }, executionMode: "test",
    });
    const row = await p.run((tx) => tx.agentWorkOrder.findUniqueOrThrow({ where: { id: order.id } }));
    expect(row).toMatchObject({
      status: "succeeded", errorCode: null, spentMicros: 84n,
      result: { outcome: "needs_human", summary, actionRequestIds: [] },
    });
    expect(row.steps).toHaveLength(11);
    expect(mock.requests).toHaveLength(12);
    const final = mock.requests.at(-1);
    expect(final.tools).toEqual([]);
    expect(final.instructions).toContain("last available model call");
    expect(final.input).toHaveLength(1);
    expect(JSON.parse(final.input[0].content).priorCompletedExchanges).toHaveLength(11);
    expect(final.input[0].content).toContain(editorialTopic);
  });

  it("keeps disabled modules and insufficient roles unavailable in the catalogue", async () => {
    const viewer = await p.run((tx) => agentToolCatalog(tx, p.viewer));
    expect(viewer.find((t) => t.name === "cms_draft_create")).toMatchObject({
      grantable: false,
    });
    const old = process.env.ORBIT_CMS;
    process.env.ORBIT_CMS = "false";
    try {
      expect(
        (await p.run((tx) => agentToolCatalog(tx, p.owner))).find(
          (t) => t.name === "cms_draft_create",
        ),
      ).not.toMatchObject({ grantable: true });
    } finally {
      process.env.ORBIT_CMS = old;
    }
  });
});
