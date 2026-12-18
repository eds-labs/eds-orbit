import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../../packages/config/src/index.ts";
import {
  authDb,
  closeDatabase,
  scoped,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { decideActionRequest } from "../src/modules/action-requests.ts";
import { createSite } from "../src/modules/cms/sites/sites.ts";
import { buildServer } from "../src/server.ts";
import { data, entity } from "../src/shared.ts";
import { readAgentDefinition } from "../src/platform/agents/definitions/store.ts";
import { agentScheduleScheduler, plannedScheduleSlots } from "../src/platform/agents/triggers/schedule.ts";
import { agentView } from "../src/platform/agents/definitions/service.ts";
import { visibleScheduleStatuses } from "../src/platform/agents/triggers/scheduling-status.ts";
import { agentWorkJob } from "../src/platform/agents/work-orders/execute.ts";
import { saveSpendPolicy } from "../src/platform/ai/spend-policy.ts";
import { ORBIT_WORKSPACE_CLAIM } from "../src/platform/mcp-auth/plugins.ts";
import { buildMcpServer } from "../src/platform/mcp/server.ts";
import {
  cimdFetchFor,
  createFlowDriver,
  jwtPayload,
  metadata,
  SCOPES,
  type Json,
} from "./mcp-oauth-flow-helpers.ts";
import { createPackageProject } from "./support/package-project.ts";

const provider = vi.hoisted(() => ({ replies: [] as unknown[][], calls: 0 }));
vi.mock("../../../packages/ai/src/index.ts", async (original) => ({
  ...(await original<typeof import("../../../packages/ai/src/index.ts")>()),
  respond: vi.fn(async (request: { route: { model: string } }) => {
    provider.calls++;
    const output = provider.replies.shift();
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

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const templateKey = "cms.blog_seo";
const agentTools = [
  "agent_catalog",
  "agent_list",
  "agent_get",
  "agent_schedule_get",
  "agent_draft_create",
  "agent_draft_update",
  "agent_lifecycle_propose",
  "agent_run_list",
  "agent_run_get",
  "agent_run_propose",
];
const flags = {
  ORBIT_MCP_OAUTH: "true",
  ORBIT_MCP_GATEWAY: "true",
  ORBIT_MCP_CIMD_HOSTS: "client.test",
  ORBIT_MCP_PROPOSALS: "true",
  ORBIT_MCP_TASKS: "true",
  ORBIT_MCP_AGENTS: "true",
  ORBIT_AGENT_PLATFORM: "true",
  ORBIT_AGENT_AUTOMATION: "true",
  ORBIT_MODULES: "true",
  ORBIT_MODULE_ROLES: "true",
  ORBIT_CMS: "true",
};

describe.skipIf(!enabled)(
  "Configured agents through the Orbit MCP gateway",
  () => {
    const saved = new Map<string, string | undefined>();
    const clientId = `https://client.test/agent-management-${randomUUID()}.json`;
    const requestedScopes = `${SCOPES} orbit:write orbit:agents orbit:cms`;
    const cimdFetch = cimdFetchFor({
      [clientId]: metadata(clientId, { scope: requestedScopes }),
    });
    let project: Awaited<ReturnType<typeof createPackageProject>>;
    let other: typeof project;
    let api: Awaited<ReturnType<typeof buildServer>>;
    let gateway: Awaited<ReturnType<typeof buildMcpServer>>;
    let auth: ReturnType<typeof makeAuth>;
    let ownerToken: string;
    let oauthUserId: string;
    let editorToken: string;
    let siteId: string;
    let cookie = "";

    const projectId = () => project.owner.projectId;
    const run = <T>(work: (tx: DbTx) => Promise<T>) =>
      scoped(project.owner.workspaceId, projectId(), work);
    const driver = createFlowDriver({
      app: () => api,
      config: loadConfig,
      cookie: () => cookie,
      selection: () => ({
        workspaceId: project.owner.workspaceId,
        projectIds: [projectId()],
      }),
      defaultClientId: clientId,
    });

    async function rpc(
      method: "tools/list" | "tools/call",
      params: Json,
      token: string,
    ) {
      const response = await gateway.inject({
        method: "POST",
        url: "/mcp",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": method,
          ...(method === "tools/call" ? { "mcp-name": params.name } : {}),
        },
        payload: {
          jsonrpc: "2.0",
          id: randomUUID(),
          method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": {
                name: "agent-management-test",
                version: "1",
              },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        },
      });
      return { status: response.statusCode, body: response.json<Json>() };
    }

    const call = (name: string, args: Json = {}, token = ownerToken) =>
      rpc(
        "tools/call",
        { name, arguments: { projectId: projectId(), ...args } },
        token,
      );
    async function ok(name: string, args: Json = {}, token = ownerToken) {
      const { status, body } = await call(name, args, token);
      expect(status, JSON.stringify(body)).toBe(200);
      expect(body.error, JSON.stringify(body)).toBeUndefined();
      expect(body.result?.isError, JSON.stringify(body)).not.toBe(true);
      expect(
        body.result?.structuredContent,
        JSON.stringify(body),
      ).toBeDefined();
      return body.result.structuredContent as Json;
    }
    async function refused(
      name: string,
      args: Json = {},
      token = ownerToken,
      code?: string,
    ) {
      const { status, body } = await call(name, args, token);
      expect(
        status >= 400 || body.result?.isError === true || Boolean(body.error),
        JSON.stringify(body),
      ).toBe(true);
      if (code) expect(body.result?.structuredContent?.code).toBe(code);
    }
    async function names(token = ownerToken) {
      const { status, body } = await rpc("tools/list", {}, token);
      expect(status, JSON.stringify(body)).toBe(200);
      return (body.result.tools as Json[]).map((tool) => tool.name);
    }

    async function signedGrant(
      scope: Scope,
      options: {
        scopes?: string[];
        modules?: string[];
        tokenScopes?: string[];
      } = {},
    ) {
      const scopes = options.scopes ?? requestedScopes.split(" ");
      const grant = await authDb.mcpGrant.create({
        data: {
          workspaceId: scope.workspaceId,
          userId: scope.userId,
          clientId: `https://client.test/${randomUUID()}.json`,
          projectIds: [scope.projectId],
          modules: options.modules ?? [],
          scopes,
          status: "active",
          activatedAt: new Date(),
        },
      });
      const result = await (
        auth.api as unknown as {
          signJWT(input: {
            body: { payload: Json };
          }): Promise<{ token: string }>;
        }
      ).signJWT({
        body: {
          payload: {
            sub: grant.userId,
            azp: grant.clientId,
            scope: (options.tokenScopes ?? scopes).join(" "),
            iss: `${loadConfig().APP_ORIGIN}/api/auth`,
            aud: [loadConfig().MCP_RESOURCE],
            [ORBIT_WORKSPACE_CLAIM]: grant.workspaceId,
          },
        },
      });
      return { grant, token: result.token };
    }

    beforeAll(async () => {
      for (const [name, value] of Object.entries(flags)) {
        saved.set(name, process.env[name]);
        process.env[name] = value;
      }
      project = await createPackageProject({
        name: "Synthetic Family Editorial",
      });
      other = await createPackageProject({ name: "Synthetic Unrelated Site" });
      await run(async (tx) => {
        for (const moduleId of ["cms", "knowledge"]) {
          const key = {
            workspaceId: project.owner.workspaceId,
            projectId: projectId(),
            moduleId,
          };
          await tx.projectModule.upsert({
            where: { workspaceId_projectId_moduleId: key },
            create: {
              ...key,
              enabled: true,
              moduleVersion: "1.0.0",
              changedBy: project.owner.userId,
            },
            update: { enabled: true },
          });
        }
        siteId = (
          await createSite(tx, project.owner, {
            name: "Synthetic Family Editorial",
            baseUrl: "https://editorial.example.invalid",
            locales: ["de"],
            defaultLocale: "de",
            routes: { article: { de: "/ratgeber/{slug}/" } },
          })
        ).site.id;
      });
      api = await buildServer(undefined, { cimdFetch });
      await api.listen({ port: 0, host: "127.0.0.1" });
      const { port } = api.server.address() as { port: number };
      gateway = await buildMcpServer({
        cimdFetch,
        jwksUrl: `http://127.0.0.1:${port}/api/auth/jwks`,
      });
      auth = makeAuth({ cimdFetch });

      const email = `${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      oauthUserId = (
        await auth.api.signUpEmail({
          body: { email, password, name: "Synthetic MCP Owner" },
        })
      ).user.id;
      await authDb.workspaceMember.create({
        data: {
          workspaceId: project.owner.workspaceId,
          userId: oauthUserId,
          role: "owner",
        },
      });
      const login = await driver.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        session: false,
        payload: { email, password },
      });
      expect(login.statusCode).toBe(200);
      const cookies = login.headers["set-cookie"];
      cookie = (Array.isArray(cookies) ? cookies : [cookies!])
        .map((value) => value.split(";")[0])
        .join("; ");
      const flow = await driver.connect({
        scope: requestedScopes,
        consent: { scopes: requestedScopes.split(" ") },
      });
      const exchanged = await driver.exchange(flow);
      expect(exchanged.statusCode, exchanged.body).toBe(200);
      ownerToken = exchanged.json().access_token;
      expect(jwtPayload(ownerToken).scope.split(" ")).toContain("orbit:agents");
      editorToken = (await signedGrant(project.editor)).token;
    }, 120_000);

    afterAll(async () => {
      await gateway?.close();
      await api?.close();
      await project?.cleanup();
      await other?.cleanup();
      if (oauthUserId) await authDb.user.delete({ where: { id: oauthUserId } });
      await authDb.oauthClient.deleteMany({ where: { clientId } });
      for (const [key, value] of saved)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      await closeDatabase();
    });

    const parameters = () => ({
      siteId,
      locales: ["de"],
      audience: "Eltern mit Schulkindern",
      topics: ["Familienkalender und Wochenplanung"],
      voice: "Praktisch und klar",
      minWords: 800,
      maxWords: 1500,
      proposePublication: false,
      socialBrief: false,
      imagePolicy: "none",
    });
    const draftInput = (name: string) => ({
      templateKey,
      config: { name, parameters: parameters() },
      idempotencyKey: randomUUID(),
    });
    const draft = (name: string) => ok("agent_draft_create", draftInput(name));
    const get = async (agentId: string, token = ownerToken) =>
      (await ok("agent_get", { agentId }, token)).agent;
    const activation = (agent: Json, token = ownerToken) =>
      ok(
        "agent_lifecycle_propose",
        {
          action: "activate",
          agentId: agent.agentId,
          expectedVersion: agent.version,
          configHash: agent.draftHash,
          idempotencyKey: randomUUID(),
        },
        token,
      );
    const decide = (
      id: string,
      decision: "approve" | "reject" = "approve",
      scope = project.owner,
    ) =>
      run(async (tx) => {
        const request = await entity(tx, scope, "action_requests", id);
        return decideActionRequest(tx, scope, id, {
          version: request.version,
          packageHash: data(request).packageHash,
          decision,
        });
      });
    const workOrders = (agentId: string) =>
      run((tx) =>
        tx.agentWorkOrder.findMany({
          where: { projectId: projectId(), agentId },
        }),
      );

    it("discovers the MCP tools only with the feature and requester's consent", async () => {
      expect(await names()).toEqual(
        expect.arrayContaining([
          ...agentTools,
          "orbit_create_task",
          "orbit_get_task",
        ]),
      );
      const catalog = await ok("agent_catalog");
      expect(catalog.templates).toEqual(
        expect.arrayContaining([expect.objectContaining({ key: templateKey })]),
      );
      const { token } = await signedGrant(project.owner, {
        tokenScopes: [
          "orbit:read",
          "orbit:propose",
          "orbit:write",
          "orbit:cms",
        ],
      });
      await refused("agent_list", {}, token, "INSUFFICIENT_SCOPE");
      const noAgentGrant = await signedGrant(project.owner, {
        scopes: ["orbit:read"],
        tokenScopes: ["orbit:read", "orbit:agents"],
      });
      await refused("agent_list", {}, noAgentGrant.token, "INSUFFICIENT_SCOPE");
      await refused(
        "agent_list",
        { projectId: other.owner.projectId },
        ownerToken,
        "NOT_FOUND",
      );

      process.env.ORBIT_MCP_AGENTS = "false";
      try {
        const tools = await names();
        expect(tools.filter((name) => agentTools.includes(name))).toEqual([]);
        expect(tools).toContain("orbit_create_task");
        await refused("agent_catalog");
      } finally {
        process.env.ORBIT_MCP_AGENTS = "true";
      }

      process.env.ORBIT_MCP_PROPOSALS = "false";
      try {
        const tools = await names();
        expect(tools).toContain("agent_list");
        expect(tools).not.toContain("agent_lifecycle_propose");
        expect(tools).not.toContain("agent_run_propose");
      } finally {
        process.env.ORBIT_MCP_PROPOSALS = "true";
      }
    });

    it("saves and versions a German weekly draft with parallel retries, without a schedule or run", async () => {
      const input = draftInput("Deutschsprachiger Redaktionsplan");
      const weekly = {
        kind: "schedule",
        rhythm: "weekly",
        times: ["09:00"],
        days: [2, 6],
      };
      const config = {
        ...input.config,
        triggers: [{ kind: "manual" }, weekly],
      };
      const calls = await Promise.all([
        ok("agent_draft_create", { ...input, config }),
        ok("agent_draft_create", { ...input, config }),
      ]);
      const agent = calls[0]!;
      expect(calls.map((item) => item.agentId)).toEqual([
        agent.agentId,
        agent.agentId,
      ]);
      expect(calls.map((item) => item.deduplicated).sort()).toEqual([
        false,
        true,
      ]);
      expect(agent).toMatchObject({ status: "draft", version: 1 });
      await refused(
        "agent_draft_create",
        { ...input, config: { ...config, name: "Other name" } },
        ownerToken,
        "IDEMPOTENCY_KEY_CONFLICT",
      );
      expect((await ok("agent_list")).items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: agent.agentId,
            name: config.name,
            status: "draft",
          }),
        ]),
      );
      const read = await get(agent.agentId);
      expect(read).toMatchObject({
        version: 1,
        active: null,
        draft: {
          parameters: { siteId, locales: ["de"] },
          triggers: config.triggers,
        },
      });
      const stored = await run((tx) =>
        readAgentDefinition(tx, project.owner, agent.agentId),
      );
      expect(stored.definition).toMatchObject({
        active: null,
        activation: null,
        status: "draft",
        draft: read.draft,
      });
      expect(
        await run((tx) =>
          agentScheduleScheduler.nextDueAt(
            tx,
            project.owner,
            new Date("2026-12-15T07:55:00Z"),
          ),
        ),
      ).toBeNull();
      expect(await workOrders(agent.agentId)).toHaveLength(0);

      const update = {
        agentId: agent.agentId,
        expectedVersion: read.version,
        config: { ...read.draft, name: "Redaktionsplan Version 2" },
        idempotencyKey: randomUUID(),
      };
      const updated = await ok("agent_draft_update", update);
      expect(updated).toMatchObject({
        agentId: agent.agentId,
        version: 2,
        status: "draft",
        deduplicated: false,
      });
      expect(await ok("agent_draft_update", update)).toMatchObject({
        version: 2,
        deduplicated: true,
      });
      await refused(
        "agent_draft_update",
        { ...update, idempotencyKey: randomUUID() },
        ownerToken,
        "VERSION_CONFLICT",
      );
      const detail = await ok("agent_get", { agentId: agent.agentId });
      expect(detail.versions.map((version: Json) => version.version)).toEqual([
        2, 1,
      ]);
      const historical = await ok("agent_get", {
        agentId: agent.agentId,
        version: 1,
      });
      expect(historical.agent).toMatchObject({
        version: 1,
        draft: { name: config.name },
      });
      const duplicated = await ok("agent_draft_create", {
        duplicateFromAgentId: agent.agentId,
        idempotencyKey: randomUUID(),
      });
      expect(duplicated).toMatchObject({ status: "draft", version: 1 });
      expect(duplicated.agentId).not.toBe(agent.agentId);
      expect((await get(duplicated.agentId)).active).toBeNull();
      const discard = await ok("agent_lifecycle_propose", {
        agentId: duplicated.agentId,
        expectedVersion: duplicated.version,
        action: "disable",
        idempotencyKey: randomUUID(),
      });
      expect((await get(duplicated.agentId)).status).toBe("draft");
      await decide(discard.actionRequestId);
      expect(await get(duplicated.agentId)).toMatchObject({
        status: "disabled",
        active: null,
      });
    });

    it("rechecks versions, the approvals switch, and current grants at the owner decision", async () => {
      const agent = await draft("Version-bound activation");
      const stale = await activation(agent);
      expect(stale).toMatchObject({
        status: "pending_approval",
        requiresApproval: true,
      });
      const read = await get(agent.agentId);
      const updated = await ok("agent_draft_update", {
        agentId: agent.agentId,
        expectedVersion: read.version,
        config: { ...read.draft, name: "Changed before decision" },
        idempotencyKey: randomUUID(),
      });
      await expect(decide(stale.actionRequestId)).rejects.toMatchObject({
        code: "AGENT_VERSION_CHANGED",
      });
      expect((await get(agent.agentId)).status).toBe("draft");

      const pending = await activation(updated);
      process.env.ORBIT_MCP_AGENTS = "false";
      try {
        await expect(decide(pending.actionRequestId)).rejects.toMatchObject({
          code: "ACTION_TYPE_NOT_PROPOSABLE",
        });
      } finally {
        process.env.ORBIT_MCP_AGENTS = "true";
      }
      await decide(pending.actionRequestId, "reject");

      const narrowed = await signedGrant(project.owner);
      const broaderRequest = await activation(updated, narrowed.token);
      await authDb.mcpGrant.update({
        where: { id: narrowed.grant.id },
        data: { modules: ["knowledge"] },
      });
      await expect(
        decide(broaderRequest.actionRequestId),
      ).rejects.toMatchObject({
        code: "MCP_GRANT_ENDED",
      });

      const { grant, token } = await signedGrant(project.owner);
      const revoked = await activation(updated, token);
      await authDb.mcpGrant.update({
        where: { id: grant.id },
        data: { status: "revoked", revokedAt: new Date() },
      });
      await expect(decide(revoked.actionRequestId)).rejects.toMatchObject({
        code: "MCP_GRANT_ENDED",
      });
      expect(await workOrders(agent.agentId)).toHaveLength(0);
    });

    it("exposes scheduling state and paged slot decisions only with current and historical authorization", async () => {
      const agent = await draft("Scheduler history");
      const draftDetail = await get(agent.agentId);
      const scheduleDraft = await ok("agent_draft_update", {
        agentId: agent.agentId,
        expectedVersion: draftDetail.version,
        config: {
          ...draftDetail.draft,
          triggers: [{ kind: "schedule", rhythm: "weekly", times: ["09:00"], days: [2, 6] }],
        },
        idempotencyKey: randomUUID(),
      });
      const proposal = await activation(scheduleDraft);
      await decide(proposal.actionRequestId);

      const first = "2026-12-15T08:00:00.000Z";
      const second = "2026-12-19T08:00:00.000Z";
      await run((tx) => tx.agentScheduleSlot.createMany({
        data: [first, second].map((plannedAt, i) => ({
          workspaceId: project.owner.workspaceId,
          projectId: projectId(),
          agentId: agent.agentId,
          plannedAt: new Date(plannedAt),
          observedAt: new Date(plannedAt),
          timeZone: "Europe/Berlin",
          activationVersion: 1,
          state: i ? "blocked" : "missed",
          reasonCode: i ? "AGENT_AUTOMATION_DISABLED" : "SCHEDULE_RECOVERY_EXPIRED",
        })),
      }));

      // The independent read path exposes overdue and expired work without
      // writing a replacement slot while the worker is unavailable.
      const clockCheck = await run(async (tx) => {
        const view = agentView(await readAgentDefinition(tx, project.owner, agent.agentId));
        const activeAt = new Date(view.activation!.activatedAt);
        const [due] = plannedScheduleSlots(view.active!, "Europe/Berlin",
          activeAt, new Date(activeAt.valueOf() + 8 * 86_400_000));
        const at = (lag: number) => new Date(due!.valueOf() + lag * 60_000);
        const overdue = await visibleScheduleStatuses(tx, project.owner, [view], at(16));
        const expired = await visibleScheduleStatuses(tx, project.owner, [view], at(121));
        return [overdue.get(view.id)?.reasonCode, expired.get(view.id)?.reasonCode];
      });
      expect(clockCheck).toEqual(["AGENT_SCHEDULER_OVERDUE", "AGENT_SLOT_PAST_RECOVERY"]);

      const toolInput = { agentId: agent.agentId, limit: 1 };
      const path = `/api/projects/${projectId()}/agents/${agent.agentId}/scheduling`;
      const firstPage = await ok("agent_schedule_get", toolInput);
      expect(firstPage).toMatchObject({
        schemaVersion: 1,
        lifecycle: "active",
        lastPlannedAt: second,
        counts: { missed: 1, blocked: 1 },
        operations: { outboxLast24h: { pending: 0, dispatched: 0 } },
        items: [{ plannedAt: second, state: "blocked", workOrderId: null }],
        nextCursor: second,
      });
      expect(await ok("agent_schedule_get", { ...toolInput, before: firstPage.nextCursor })).toMatchObject({
        items: [{ plannedAt: first, state: "missed" }],
        nextCursor: null,
      });
      const response = await driver.inject({ method: "GET", url: `${path}?limit=1` });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json()).toMatchObject({
        lifecycle: "active",
        items: [{ plannedAt: second, state: "blocked" }],
        nextCursor: second,
      });
      expect((await driver.inject({ method: "GET", url: `${path}?limit=200` })).statusCode).toBe(400);
      expect((await driver.inject({
        method: "GET", url: `/api/projects/${other.owner.projectId}/agents/${agent.agentId}/scheduling`,
      })).statusCode).toBe(404);

      const restricted = await signedGrant(project.owner, { modules: ["knowledge"] });
      await refused("agent_schedule_get", toolInput, restricted.token);
      await refused("agent_schedule_get", { ...toolInput, projectId: other.owner.projectId });
      process.env.ORBIT_AGENT_AUTOMATION = "false";
      try {
        expect(await ok("agent_schedule_get", toolInput)).toMatchObject({
          lifecycle: "active",
          scheduling: { state: "blocked", reasonCode: "AGENT_AUTOMATION_DISABLED" },
        });
      } finally {
        process.env.ORBIT_AGENT_AUTOMATION = "true";
      }
      expect(await workOrders(agent.agentId)).toHaveLength(0);
    });

    it("limits definitions and run history to the role, granted modules, and effective content scopes", async () => {
      const agent = await draft("Restricted agent");
      const viewer = await signedGrant(project.viewer);
      await refused("agent_list", {}, viewer.token);
      await refused(
        "agent_draft_create",
        draftInput("Editor-owned draft"),
        editorToken,
      );
      await refused(
        "agent_lifecycle_propose",
        {
          action: "activate",
          agentId: agent.agentId,
          expectedVersion: agent.version,
          configHash: agent.draftHash,
          idempotencyKey: randomUUID(),
        },
        editorToken,
      );
      const restricted = await signedGrant(project.owner, {
        modules: ["knowledge"],
      });
      expect((await ok("agent_list", {}, restricted.token)).items).toEqual([]);
      await refused("agent_get", { agentId: agent.agentId }, restricted.token);
      const noCms = await signedGrant(project.owner, {
        tokenScopes: [
          "orbit:agents",
          "orbit:read",
          "orbit:write",
          "orbit:propose",
        ],
      });
      await refused("agent_get", { agentId: agent.agentId }, noCms.token);
      await refused(
        "agent_draft_create",
        draftInput("Missing CMS consent"),
        noCms.token,
      );
      expect((await get(agent.agentId, editorToken)).name).toBe(
        "Restricted agent",
      );

      const request = await activation(agent);
      await decide(request.actionRequestId);
      const start = () => ({
        action: "start",
        agentId: agent.agentId,
        expectedActivationVersion: 1,
        idempotencyKey: randomUUID(),
      });
      const pending = await ok("agent_run_propose", start(), editorToken);
      const role = {
        projectId: projectId(),
        userId: project.editor.userId,
        moduleId: "cms",
      };
      await authDb.projectMemberModuleRole.create({
        data: { ...role, workspaceId: project.owner.workspaceId, role: "none" },
      });
      try {
        await refused("agent_get", { agentId: agent.agentId }, editorToken);
        await refused("agent_run_propose", start(), editorToken);
        await expect(decide(pending.actionRequestId)).rejects.toMatchObject({
          code: "AGENT_PRINCIPAL_FORBIDDEN",
        });
        expect(await workOrders(agent.agentId)).toHaveLength(0);
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({ where: role });
      }
    });

    it("executes a mock-provider run only after owner approval and controls runs and agent status", async () => {
      const agent = await draft("Approved editorial worker");
      const activate = await activation(agent);
      expect((await get(agent.agentId)).status).toBe("draft");
      await decide(activate.actionRequestId);
      const activated = await get(agent.agentId);
      expect(activated.status).toBe("active");
      await ok("agent_draft_update", {
        agentId: agent.agentId,
        expectedVersion: activated.version,
        config: {
          ...activated.active,
          instructions: "Neuer Entwurf für den nächsten Durchgang.",
        },
        idempotencyKey: randomUUID(),
      });
      expect(await get(agent.agentId)).toMatchObject({
        status: "active",
        active: activated.active,
        draft: { instructions: "Neuer Entwurf für den nächsten Durchgang." },
      });

      const start = {
        action: "start",
        agentId: agent.agentId,
        expectedActivationVersion: 1,
        goal: "Prüfe die Themenplanung",
        idempotencyKey: randomUUID(),
      };
      const pending = await ok("agent_run_propose", start, editorToken);
      expect(await ok("agent_run_propose", start, editorToken)).toMatchObject({
        actionRequestId: pending.actionRequestId,
        deduplicated: true,
      });
      await expect(
        decide(pending.actionRequestId, "approve", project.editor),
      ).rejects.toMatchObject({ code: "OWNER_REQUIRED" });
      expect(
        await ok(
          "orbit_action_status",
          { actionRequestId: pending.actionRequestId },
          editorToken,
        ),
      ).toMatchObject({ status: "pending" });
      expect(await workOrders(agent.agentId)).toHaveLength(0);
      expect(provider.calls).toBe(0);
      await decide(pending.actionRequestId);
      // Configured-agent receipts work independently of Assistant tasks.
      process.env.ORBIT_MCP_TASKS = "false";
      const receipt = await ok(
        "orbit_get_action_result",
        { actionRequestId: pending.actionRequestId },
        editorToken,
      ).finally(() => {
        process.env.ORBIT_MCP_TASKS = "true";
      });
      const id = receipt.result.workOrderId as string;
      expect(receipt.status).toBe("consumed");
      expect(
        (await ok("agent_run_get", { workOrderId: id })).workOrder,
      ).toMatchObject({ status: "queued" });

      provider.replies.push([
        {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({
                outcome: "done",
                summary: "Themen geprüft.",
              }),
            },
          ],
        },
      ]);
      await agentWorkJob.handler({
        scope: { ...project.owner, userId: "worker" },
        jobId: randomUUID(),
        job: { resourceId: id },
        executionMode: "test",
      });
      expect(provider.calls).toBe(1);
      expect(
        (await ok("agent_run_get", { workOrderId: id })).workOrder,
      ).toMatchObject({
        status: "succeeded",
        spentMicros: 7,
        summary: "Themen geprüft.",
      });
      expect(
        (await ok("agent_run_list", { agentId: agent.agentId })).items,
      ).toHaveLength(1);

      const subject = { type: "article", id: randomUUID() };
      const second = await ok("agent_run_propose", {
        ...start,
        subject,
        idempotencyKey: randomUUID(),
      });
      await decide(second.actionRequestId);
      const secondReceipt = await ok("orbit_get_action_result", {
        actionRequestId: second.actionRequestId,
      });
      const secondId = secondReceipt.result.workOrderId as string;
      const overlap = await ok("agent_run_propose", {
        ...start,
        subject,
        goal: "Ein anderes Ziel",
        idempotencyKey: randomUUID(),
      });
      await expect(decide(overlap.actionRequestId)).rejects.toMatchObject({
        code: "AGENT_SUBJECT_ALREADY_OPEN",
      });
      expect(await workOrders(agent.agentId)).toHaveLength(2);
      const cancel = await ok("agent_run_propose", {
        action: "cancel",
        workOrderId: secondId,
        idempotencyKey: randomUUID(),
      });
      expect(
        (await ok("agent_run_get", { workOrderId: secondId })).workOrder.status,
      ).toBe("queued");
      await decide(cancel.actionRequestId);
      expect(
        (await ok("agent_run_get", { workOrderId: secondId })).workOrder.status,
      ).toBe("canceled");

      await run((tx) =>
        tx.agentWorkOrder.updateMany({
          where: { projectId: projectId(), id: { in: [id, secondId] } },
          data: { createdAt: new Date("2026-12-12T08:00:00Z") },
        }),
      );
      const page = await ok("agent_run_list", {
        agentId: agent.agentId,
        limit: 1,
      });
      expect(page.items).toHaveLength(1);
      expect(page.nextCursor).toBeTruthy();
      const next = await ok("agent_run_list", {
        agentId: agent.agentId,
        limit: 1,
        cursor: page.nextCursor,
      });
      expect(next.items).toHaveLength(1);
      expect(new Set([page.items[0].id, next.items[0].id])).toEqual(
        new Set([id, secondId]),
      );
      const restricted = await signedGrant(project.owner, {
        modules: ["knowledge"],
      });
      expect((await ok("agent_run_list", {}, restricted.token)).items).toEqual(
        [],
      );
      await refused(
        "agent_run_get",
        { workOrderId: secondId },
        restricted.token,
      );

      const retry = await ok("agent_run_propose", {
        action: "retry",
        workOrderId: secondId,
        expectedActivationVersion: 1,
        idempotencyKey: randomUUID(),
      });
      expect(await workOrders(agent.agentId)).toHaveLength(2);
      await decide(retry.actionRequestId);
      const retryReceipt = await ok("orbit_get_action_result", {
        actionRequestId: retry.actionRequestId,
      });
      const retryId = retryReceipt.result.workOrderId as string;
      expect(retryId).not.toBe(secondId);
      expect(
        (await ok("agent_run_get", { workOrderId: retryId })).workOrder.status,
      ).toBe("queued");

      for (const [action, before, after] of [
        ["pause", "active", "paused"],
        ["resume", "paused", "active"],
        ["disable", "active", "disabled"],
      ] as const) {
        const state = await get(agent.agentId);
        expect(state.status).toBe(before);
        const proposed = await ok("agent_lifecycle_propose", {
          action,
          agentId: agent.agentId,
          expectedVersion: state.version,
          idempotencyKey: randomUUID(),
        });
        expect((await get(agent.agentId)).status).toBe(before);
        await decide(proposed.actionRequestId);
        expect((await get(agent.agentId)).status).toBe(after);
      }
    });

    it("rejects an activation after the project budget is disabled", async () => {
      const agent = await draft("Budget-bound editorial agent");
      const request = await activation(agent);
      await run((tx) => saveSpendPolicy(tx, project.owner, { profile: "off" }));
      try {
        await expect(decide(request.actionRequestId)).rejects.toMatchObject({
          code: "AGENT_BUDGET_EXCEEDS_PROJECT",
        });
        expect((await get(agent.agentId)).status).toBe("draft");
        expect(await workOrders(agent.agentId)).toHaveLength(0);
      } finally {
        await run((tx) =>
          saveSpendPolicy(tx, project.owner, { profile: "normal" }),
        );
      }
    });
  },
);
