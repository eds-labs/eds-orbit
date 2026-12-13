import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { loadConfig } from "../../../packages/config/src/index.ts";
import { buildServer } from "../src/server.ts";
import { buildMcpServer } from "../src/platform/mcp/server.ts";
import { setMemberModuleRoles } from "../src/platform/tenancy/module-roles.ts";
import {
  createConnection,
  grantConnection,
} from "../src/platform/administration/connections.ts";
import {
  createProjectConnection,
  revokeProjectConnection,
} from "../src/platform/connections/project-secrets.ts";
import { readSeoPerformance } from "../src/modules/seo/service.ts";
import { seoReportOutput } from "../src/modules/seo/report-contract.ts";
import { keywordEntry } from "../src/modules/seo/keyword-contract.ts";
import { saveKeyword } from "../src/modules/seo/keyword-store.ts";
import { registeredAnalyticsSummary } from "../src/platform/modules/contributions.ts";
import { seoTools } from "../src/modules/seo/tools.ts";
import { createAdsProject, type AdsProject } from "./support/ads-fixtures.ts";
import {
  cimdFetchFor,
  createFlowDriver,
  metadata,
  type Json,
} from "./mcp-oauth-flow-helpers.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const required = [
  "seo_overview",
  "seo_search_performance",
  "seo_keywords",
  "seo_pages",
  "seo_countries",
  "seo_devices",
  "seo_indexing",
  "seo_sitemaps",
  "seo_audit",
  "seo_recommendations",
  "seo_integrations_get",
];
const savedReads = [
  "seo_sync_status",
  "seo_audit_runs_list",
  "seo_audit_get",
  "seo_recommendation_get",
  "seo_reports_list",
  "seo_report_get",
  "seo_keyword_records_list",
  "seo_keyword_record_get",
  "seo_keyword_clusters_list",
  "seo_keyword_opportunities",
  "seo_competitive_tracking_list",
  "seo_competitive_rank_history",
  "seo_competitive_rank_summary",
  "seo_competitive_competitors",
  "seo_competitive_research_list",
  "seo_competitive_research_status",
  "seo_topic_cluster_suggestions",
  "seo_content_inventory_list",
  "seo_content_inventory_page",
  "seo_landing_page_recommendations",
];
const scopes = "openid email profile offline_access orbit:read orbit:seo.read";
const client = `https://client.test/seo-${randomUUID()}.json`;
const limitedClient = `https://client.test/seo-limited-${randomUUID()}.json`;
const cimdFetch = cimdFetchFor(
  Object.fromEntries(
    [client, limitedClient].map((id) => [id, metadata(id, { scope: scopes })]),
  ),
);
const modern = "2026-07-28";
const meta = "io.modelcontextprotocol/";

describe.skipIf(!enabled)(
  "FamilyPlan SEO MCP: real OAuth, gateway and project isolation",
  () => {
    let api: Awaited<ReturnType<typeof buildServer>>;
    let gateway: FastifyInstance;
    let project: AdsProject;
    let foreign: AdsProject;
    let config: ReturnType<typeof loadConfig>;
    let token: string;
    let limitedToken: string;
    let websiteId: string;
    let foreignWebsiteId: string;
    let appConnectionId: string;
    let connectionId: string;
    let revokeOnComparison = false;
    let providerMode: "ok" | "expired" = "ok";
    let propertyListed = true;
    const googleRequests: Json[] = [];
    const originalFetch = globalThis.fetch;
    let reportGate: { entered(): void; wait: Promise<void> } | undefined;
    const driver = createFlowDriver({
      app: () => api,
      config: () => config,
      cookie: () => project.cookies.viewer,
      selection: () => ({
        workspaceId: project.workspaceId,
        projectIds: [project.projectId],
      }),
      defaultClientId: client,
    });

    const startGateway = () =>
      buildMcpServer({
        cimdFetch,
        jwksUrl: `http://127.0.0.1:${(api.server.address() as { port: number }).port}/api/auth/jwks`,
      });

    async function rpc(
      method: string,
      params: Json,
      bearer = token,
      connection = gateway,
    ) {
      const response = await connection.inject({
        method: "POST",
        url: "/mcp",
        headers: {
          "content-type": "application/json",
          "mcp-protocol-version": modern,
          "mcp-method": method,
          ...(method === "tools/call"
            ? { "mcp-name": String(params.name) }
            : {}),
          authorization: `Bearer ${bearer}`,
        },
        payload: {
          jsonrpc: "2.0",
          id: 1,
          method,
          params: {
            ...params,
            _meta: {
              [`${meta}protocolVersion`]: modern,
              [`${meta}clientInfo`]: {
                name: "synthetic-familyplan-seo",
                version: "1",
              },
              [`${meta}clientCapabilities`]: {},
            },
          },
        },
      });
      expect(response.statusCode).toBe(200);
      return response.json() as Json;
    }
    const call = (
      name: string,
      args: Json = {},
      bearer = token,
      connection = gateway,
    ) =>
      rpc(
        "tools/call",
        { name, arguments: { projectId: project.projectId, ...args } },
        bearer,
        connection,
      );
    const listing = async (connection = gateway) =>
      (await rpc("tools/list", {}, token, connection)).result.tools as Json[];
    const setEnabled = (value: boolean) =>
      project.run((tx) =>
        tx.projectModule.updateMany({
          where: { projectId: project.projectId, moduleId: "seo" },
          data: { enabled: value },
        }),
      );

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_SEO: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_MCP_OAUTH: "true",
        ORBIT_MCP_GATEWAY: "true",
        ORBIT_MCP_CIMD_HOSTS: "client.test",
        ORBIT_CONNECTIONS: "true",
      }))
        vi.stubEnv(key, value);
      vi.stubGlobal(
        "fetch",
        async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input);
          if (
            !url.startsWith("https://oauth2.googleapis.com/") &&
            !url.startsWith("https://www.googleapis.com/") &&
            !url.startsWith("https://searchconsole.googleapis.com/")
          )
            return originalFetch(input, init);
          if (url.endsWith("/token"))
            return Response.json(
              providerMode === "expired"
                ? {
                    error: "invalid_grant",
                    error_description: "synthetic-private-provider-detail",
                  }
                : { access_token: "synthetic-private-access-token" },
              { status: providerMode === "expired" ? 400 : 200 },
            );
          const body = init?.body
            ? (JSON.parse(String(init.body)) as Json)
            : {};
          googleRequests.push({ url, method: init?.method ?? "GET", body });
          if (url.endsWith("/webmasters/v3/sites"))
            return Response.json({
              siteEntry: propertyListed
                ? [
                    {
                      siteUrl: "sc-domain:familyplan.example.invalid",
                      permissionLevel: "siteOwner",
                    },
                  ]
                : [],
            });
          if (url.endsWith("/searchAnalytics/query")) {
            if (reportGate) {
              reportGate.entered();
              await reportGate.wait;
            }
            const previous = body.startDate === "2026-10-25";
            if (previous && revokeOnComparison) {
              revokeOnComparison = false;
              await authDb.connectionGrant.updateMany({
                where: { connectionId },
                data: { revokedAt: new Date() },
              });
            }
            const dimension = body.dimensions?.[0];
            const metric = (clicks: number) => ({
              clicks,
              impressions: clicks * 10,
              ctr: 0.1,
              position: previous ? 8 : 5,
            });
            return Response.json({
              rows: dimension
                ? ["alpha", "beta", "gamma"].map((key, i) => ({
                    keys: [key],
                    ...metric((previous ? 1 : 2) * (i + 1)),
                  }))
                : [{ keys: [], ...metric(previous ? 6 : 12) }],
            });
          }
          if (url.endsWith("/sitemaps"))
            return Response.json({
              sitemap: [
                {
                  path: "https://familyplan.example.invalid/sitemap.xml",
                  isPending: false,
                  errors: "0",
                  warnings: "0",
                },
              ],
            });
          if (url.endsWith("/urlInspection/index:inspect"))
            return Response.json({
              inspectionResult: {
                indexStatusResult: {
                  verdict: "PASS",
                  coverageState: "Submitted and indexed",
                  indexingState: "INDEXING_ALLOWED",
                },
              },
            });
          throw new Error("Unexpected synthetic Google endpoint");
        },
      );
      config = loadConfig();
      api = await buildServer(undefined, { cimdFetch });
      await api.listen({ port: 0, host: "127.0.0.1" });
      gateway = await startGateway();
      project = await createAdsProject({
        app: api,
        enabled: false,
        name: "FamilyPlan (synthetic SEO acceptance)",
      });
      foreign = await createAdsProject({
        enabled: false,
        name: "Unrelated tenant (synthetic SEO acceptance)",
      });
      for (const fixture of [project, foreign]) {
        await fixture.run(async (tx) => {
          await tx.projectModule.create({
            data: {
              workspaceId: fixture.workspaceId,
              projectId: fixture.projectId,
              moduleId: "seo",
              enabled: true,
              moduleVersion: "1.0.0",
            },
          });
          const website = await tx.seoWebsite.create({
            data: {
              workspaceId: fixture.workspaceId,
              projectId: fixture.projectId,
              name:
                fixture === project
                  ? "FamilyPlan synthetic"
                  : "Private foreign website",
              url:
                fixture === project
                  ? "https://familyplan.example.invalid/"
                  : "https://foreign.example.invalid/",
            },
          });
          if (fixture === project) websiteId = website.id;
          else foreignWebsiteId = website.id;
        });
      }
      for (const [id, scope] of [
        [client, scopes],
        [limitedClient, "openid email profile offline_access orbit:read"],
      ] as const) {
        const flow = await driver.connect({
          clientId: id,
          scope,
          consent: { scopes: scope.split(" ") },
        });
        const response = await driver.exchange(flow, { client_id: id });
        expect(response.statusCode).toBe(200);
        if (id === client) token = response.json().access_token;
        else limitedToken = response.json().access_token;
      }
    }, 180_000);

    afterAll(async () => {
      await gateway?.close();
      await api?.close();
      if (project)
        await authDb.mcpGrantEvent.deleteMany({
          where: { userId: project.viewer.userId },
        });
      await project?.cleanup();
      await foreign?.cleanup();
      await authDb.oauthClient.deleteMany({
        where: { clientId: { in: [client, limitedClient] } },
      });
      if (appConnectionId)
        await authDb.connection.deleteMany({ where: { id: appConnectionId } });
      await closeDatabase();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it("advertises all eleven reads with explicit SEO consent and closed project schemas", async () => {
      const tools = await listing();
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining([
          ...required,
          "seo_websites_list",
          "orbit_projects",
        ]),
      );
      for (const name of required) {
        const tool = tools.find((item) => item.name === name)!;
        expect(tool.annotations.readOnlyHint).toBe(true);
        expect(tool._meta.securitySchemes).toEqual([
          { type: "oauth2", scopes: ["orbit:read", "orbit:seo.read"] },
        ]);
        expect(tool.inputSchema.additionalProperties).toBe(false);
        expect(tool.inputSchema.required).toContain("projectId");
        expect(tool.outputSchema.additionalProperties).toBe(false);
        expect(seoTools.find((item) => item.name === name)?.risk).toBe(
          "R0_read",
        );
      }
    });

    it("publishes Advanced evidence metadata with SEO consent and withholds paid proposals", async () => {
      // Exercise a fresh gateway so these calls have their own production-sized rate bucket.
      const connection = await startGateway();
      try {
        const tools = await listing(connection);
        for (const name of [
          "seo_advanced_insights",
          "seo_advanced_backlink_summary",
          "seo_advanced_research_history",
          "seo_geo_platforms",
          "seo_geo_prompts",
        ]) {
          const tool = tools.find((item) => item.name === name);
          expect(tool?._meta.securitySchemes, name).toEqual([
            { type: "oauth2", scopes: ["orbit:read", "orbit:seo.read"] },
          ]);
          const denied = await call(
            name,
            { websiteId },
            limitedToken,
            connection,
          );
          expect(denied.result.structuredContent.code).toBe(
            "INSUFFICIENT_SCOPE",
          );
          const foreign = await call(
            name,
            { websiteId: foreignWebsiteId },
            token,
            connection,
          );
          expect(foreign.result.isError).toBeTruthy();
        }
        const backlinkSummary = await call(
          "seo_advanced_backlink_summary",
          { websiteId },
          token,
          connection,
        );
        expect(backlinkSummary.result.structuredContent.result).toEqual({
          items: [],
          total: 0,
          nextOffset: null,
        });
        const platforms = await call(
          "seo_geo_platforms",
          { websiteId },
          token,
          connection,
        );
        expect(platforms.result.structuredContent.result).toMatchObject({
          platforms: expect.arrayContaining([
            expect.objectContaining({ id: "chatgpt_search", supported: true }),
            expect.objectContaining({ id: "perplexity", supported: false }),
          ]),
        });
        expect(
          tools.find(({ name }) => name === "seo_advanced_geo_sample_propose"),
        ).toBeUndefined();
        expect(
          tools.find(({ name }) => name === "seo_advanced_backlinks_propose"),
        ).toBeUndefined();
      } finally {
        await connection.close();
      }
    });

    it("reads AP03 strategy and content under SEO-only consent", async () => {
      const tools = await listing();
      for (const name of [
        "seo_strategy_goals_list",
        "seo_strategy_measures_list",
        "seo_strategy_reports_list",
        "seo_content_briefs_list",
        "seo_organic_analytics",
      ]) {
        const tool = tools.find((item) => item.name === name);
        expect(tool?._meta.securitySchemes, name).toEqual([
          { type: "oauth2", scopes: ["orbit:read", "orbit:seo.read"] },
        ]);
        expect(tool?.annotations.readOnlyHint).toBe(true);
        const denied = await call(name, { websiteId }, limitedToken);
        expect(denied.result.structuredContent.code).toBe("INSUFFICIENT_SCOPE");
        const foreign = await call(name, { websiteId: foreignWebsiteId });
        expect(foreign.result.isError).toBeTruthy();
      }
      const result = await call("seo_strategy_goals_list", { websiteId });
      expect(result.result.structuredContent.result).toMatchObject({
        items: [],
      });
      expect(
        tools.find(({ name }) => name === "seo_content_cms_handoff_propose"),
      ).toBeUndefined();
      expect(
        tools.find(
          ({ name }) => name === "seo_strategy_measure_create_propose",
        ),
      ).toBeUndefined();
    });

    it("discovers saved-data reads and enforces project, website and consent at the gateway", async () => {
      const tools = await listing();
      for (const name of savedReads) {
        const tool = tools.find((item) => item.name === name)!;
        expect(tool.annotations.readOnlyHint, name).toBe(true);
        expect(tool._meta.securitySchemes, name).toEqual([
          { type: "oauth2", scopes: ["orbit:read", "orbit:seo.read"] },
        ]);
        expect(tool.inputSchema.required, name).toEqual(
          expect.arrayContaining(["projectId", "websiteId"]),
        );
        const args =
          name.endsWith("_get") ||
          (name.endsWith("_status") && name.startsWith("seo_competitive"))
            ? { id: randomUUID() }
            : name === "seo_content_inventory_page"
              ? { url: "https://example.org/" }
              : {};
        expect((await call(name, args)).result.isError, name).toBeTruthy();
        const denied = await call(name, { websiteId, ...args }, limitedToken);
        expect(denied.result.structuredContent.code, name).toBe(
          "INSUFFICIENT_SCOPE",
        );
        const foreign = await call(name, {
          websiteId: foreignWebsiteId,
          ...args,
        });
        expect(foreign.result.isError, name).toBeTruthy();
      }
      const cms = tools.find((item) => item.name === "seo_content_performance");
      expect(cms?._meta.securitySchemes).toEqual([
        {
          type: "oauth2",
          scopes: ["orbit:read", "orbit:seo.read", "orbit:cms"],
        },
      ]);
      const noCms = await call("seo_content_performance", {
        websiteId,
        entryId: randomUUID(),
      });
      expect(noCms.result.structuredContent.code).toBe("INSUFFICIENT_SCOPE");
      for (const name of [
        "seo_sync_request",
        "seo_audit_request",
        "seo_recommendations_refresh",
        "seo_recommendation_update",
        "seo_report_generate",
        "seo_task_propose",
        "seo_content_propose",
      ]) {
        expect(
          tools.some((item) => item.name === name),
          name,
        ).toBe(false);
      }
    });

    it("keeps the legacy website listing and existing native MCP tools usable", async () => {
      const sites = (await call("seo_websites_list")).result;
      expect(sites.isError).toBeFalsy();
      expect(sites.structuredContent.websites).toEqual([
        expect.objectContaining({ id: websiteId, properties: [] }),
      ]);
      expect(JSON.stringify(sites)).not.toContain("connectionId");
      const projects = (
        await rpc("tools/call", { name: "orbit_projects", arguments: {} })
      ).result;
      expect(projects.isError).toBeFalsy();
      expect(JSON.stringify(projects)).toContain(project.projectId);
      expect(JSON.stringify(projects)).not.toContain(foreign.projectId);
    });

    it("requires scope upgrade before any SEO data is returned", async () => {
      const response = await call("seo_integrations_get", {}, limitedToken);
      expect(response.result.isError).toBe(true);
      expect(response.result.structuredContent.code).toBe("INSUFFICIENT_SCOPE");
      expect(JSON.stringify(response.result._meta)).toContain("orbit:seo.read");
      expect(JSON.stringify(response)).not.toContain("FamilyPlan synthetic");
    });

    it("refuses foreign projects and foreign website identifiers without leaking their contents", async () => {
      const other = await call("seo_overview", {
        projectId: foreign.projectId,
      });
      expect(other.result.isError).toBe(true);
      expect(other.result.structuredContent.code).toBe("NOT_FOUND");
      const site = await call("seo_search_performance", {
        websiteId: foreignWebsiteId,
        provider: "google-search-console",
        startDate: "2026-11-01",
        endDate: "2026-11-07",
      });
      expect(site.result.isError).toBe(true);
      expect(JSON.stringify(site)).not.toContain("foreign.example.invalid");
    });

    it("rechecks module roles on every call, including after discovery", async () => {
      await setMemberModuleRoles(project.owner, project.viewer.userId, {
        roles: { seo: "none" },
      });
      try {
        expect(
          (await listing()).filter((tool) => tool.name.startsWith("seo_")),
        ).toEqual([]);
        const result = await call("seo_overview");
        expect(result.error?.code ?? result.result?.isError).toBeTruthy();
      } finally {
        await setMemberModuleRoles(project.owner, project.viewer.userId, {
          roles: { seo: "viewer" },
        });
      }
      expect((await listing()).map((tool) => tool.name)).toContain(
        "seo_overview",
      );
    });

    it("honors module restrictions in the active OAuth grant without breaking native project reads", async () => {
      const grant = await authDb.mcpGrant.findFirstOrThrow({
        where: { userId: project.viewer.userId, clientId: client },
      });
      try {
        await authDb.mcpGrant.update({
          where: { id: grant.id },
          data: { modules: ["marketing"] },
        });
        expect(
          (await listing()).filter((tool) => tool.name.startsWith("seo_")),
        ).toEqual([]);
        const result = await call("seo_overview");
        expect(result.error?.code ?? result.result?.isError).toBeTruthy();
        expect(
          (await rpc("tools/call", { name: "orbit_projects", arguments: {} }))
            .result.isError,
        ).toBeFalsy();
      } finally {
        await authDb.mcpGrant.update({
          where: { id: grant.id },
          data: { modules: grant.modules },
        });
      }
    });

    it("rechecks project activation and the system switch on every call", async () => {
      await setEnabled(false);
      try {
        expect(
          (await listing()).filter((tool) => tool.name.startsWith("seo_")),
        ).toEqual([]);
        const response = await call("seo_integrations_get");
        expect(response.error?.code ?? response.result?.isError).toBeTruthy();
      } finally {
        await setEnabled(true);
      }
      vi.stubEnv("ORBIT_SEO", "false");
      try {
        expect(
          (await listing()).filter((tool) => tool.name.startsWith("seo_")),
        ).toEqual([]);
      } finally {
        vi.stubEnv("ORBIT_SEO", "true");
      }
    });

    it("returns a schema-valid unavailable result for each unconfigured source without invented zero metrics", async () => {
      for (const name of required) {
        const response = await call(
          name,
          name === "seo_indexing"
            ? { page: "https://familyplan.example.invalid/" }
            : {},
        );
        expect(response.result.isError, name).toBeFalsy();
        const output = seoReportOutput.parse(response.result.structuredContent);
        expect(output.projectId).toBe(project.projectId);
        if (name !== "seo_integrations_get") {
          expect(output.status, name).toBe("unavailable");
          expect(output.metrics).toBeNull();
        }
      }
    });

    it("reads metrics, comparisons, country/device filters and stable pagination through the gateway", async () => {
      const admin = {
        role: "admin" as const,
        userId: `synthetic-${randomUUID()}`,
      };
      const clientId = "synthetic-seo-mcp.apps.googleusercontent.com";
      appConnectionId = (
        await createConnection(admin, {
          provider: "seo.app.google-search-console",
          label: "Synthetic SEO MCP app",
          config: {},
          secret: JSON.stringify({
            clientId,
            clientSecret: "synthetic-private-client-secret",
          }),
        })
      ).id;
      for (const projectId of [undefined, project.projectId])
        await grantConnection(admin, appConnectionId, {
          workspaceId: project.workspaceId,
          ...(projectId ? { projectId } : {}),
          purposes: ["seo_oauth"],
          modules: ["seo"],
        });
      connectionId = (
        await createProjectConnection(project.owner, {
          moduleId: "seo",
          provider: "seo.account.google-search-console",
          label: "Synthetic GSC",
          config: { appConnectionId },
          purposes: ["seo_read"],
          secret: JSON.stringify({
            clientId,
            refreshToken: "synthetic-private-refresh-token",
          }),
        })
      ).connectionId;
      await project.run((tx) =>
        tx.seoWebsiteProperty.create({
          data: {
            workspaceId: project.workspaceId,
            projectId: project.projectId,
            websiteId,
            provider: "google-search-console",
            connectionId,
            propertyId: "sc-domain:familyplan.example.invalid",
          },
        }),
      );
      const args = {
        startDate: "2026-11-01",
        endDate: "2026-11-07",
        compareStartDate: "2026-10-25",
        compareEndDate: "2026-10-31",
        country: "DEU",
        device: "MOBILE",
        sortBy: "clicks",
        sortOrder: "desc",
        limit: 1,
      };
      const first = seoReportOutput.parse(
        (await call("seo_keywords", args)).result.structuredContent,
      );
      expect(first.rows[0]?.keys).toEqual(["gamma"]);
      expect(first.rows[0]?.comparison?.clicks).toBe(3);
      expect(first.rows[0]?.change?.clicks).toBe(3);
      expect(first.pagination.nextCursor).toBeTruthy();
      const second = seoReportOutput.parse(
        (
          await call("seo_keywords", {
            ...args,
            cursor: first.pagination.nextCursor,
          })
        ).result.structuredContent,
      );
      expect(second.rows[0]?.keys).toEqual(["beta"]);
      expect(second.freshness.cached).toBe(true);
      const query = googleRequests.find(
        (request) => request.body.dimensions?.[0] === "query",
      )!;
      expect(query.body.dimensionFilterGroups[0].filters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ dimension: "country", expression: "deu" }),
          expect.objectContaining({
            dimension: "device",
            expression: "MOBILE",
          }),
        ]),
      );
      const wrongCursor = await call("seo_keywords", {
        ...args,
        country: "AUT",
        cursor: first.pagination.nextCursor,
      });
      expect(
        wrongCursor.result.isError ??
          wrongCursor.result.structuredContent.error,
      ).toBeTruthy();
      for (const name of [
        "seo_overview",
        "seo_search_performance",
        "seo_pages",
        "seo_countries",
        "seo_devices",
        "seo_sitemaps",
        "seo_indexing",
      ]) {
        const response = await call(name, {
          startDate: args.startDate,
          endDate: args.endDate,
          ...(name === "seo_indexing"
            ? { page: "https://familyplan.example.invalid/" }
            : {}),
        });
        expect(response.result.isError, name).toBeFalsy();
        const output = seoReportOutput.parse(response.result.structuredContent);
        expect(output.error, name).toBeNull();
        expect(JSON.stringify(output)).not.toContain("synthetic-private");
      }
    });

    it("returns saved visibility only while Google confirms access to the assigned property", async () => {
      const provider = "google-search-console";
      const identity = {
        workspaceId: project.workspaceId,
        projectId: project.projectId,
        websiteId,
      };
      const strategy = await project.run(async (tx) => {
        const { bindingId } = await tx.seoWebsiteProperty.findFirstOrThrow({
          where: { ...identity, provider },
        });
        await tx.seoWebsiteIntelligence.create({
          data: {
            ...identity,
            updatedBy: project.owner.userId,
            settings: { keywordRetentionDays: 7 },
          },
        });
        await tx.seoSnapshot.create({
          data: {
            ...identity,
            bindingId,
            provider,
            kind: "query",
            key: "2026-11-01:2026-11-28",
            fetchedAt: new Date(),
            value: [
              {
                keys: ["synthetic visibility"],
                clicks: 4,
                impressions: 9,
                position: 11,
              },
              {
                keys: ["unmapped synthetic private query"],
                clicks: 5,
                impressions: 10,
                position: 8,
              },
            ],
          },
        });
        return saveKeyword(
          tx,
          project.owner,
          websiteId,
          keywordEntry.parse({
            keyword: "synthetic visibility",
            country: "DE",
            language: "de",
          }),
        );
      });
      const requestsBefore = googleRequests.length;
      const reads = [
        ["seo_keyword_records_list", { websiteId }],
        ["seo_keyword_record_get", { websiteId, id: strategy.id }],
        ["seo_keyword_opportunities", { websiteId }],
      ] as const;
      async function keyword(name: (typeof reads)[number][0], args: Json) {
        const response = (await call(name, args)).result;
        expect(response.isError).toBeFalsy();
        expect(JSON.stringify(response.structuredContent)).not.toContain(
          "unmapped synthetic private query",
        );
        const result = response.structuredContent.result;
        return name === "seo_keyword_record_get" ? result : result.items[0];
      }
      for (const [name, args] of reads) {
        expect(await keyword(name, args)).toMatchObject({
          id: strategy.id,
          opportunity: {
            quickWin: true,
            visibilityObservation: {
              provider,
              startDate: "2026-11-01",
              endDate: "2026-11-28",
              marketCoverage: "sitewide",
            },
          },
        });
      }
      try {
        propertyListed = false;
        for (const [name, args] of reads) {
          expect(await keyword(name, args)).toMatchObject({
            id: strategy.id,
            opportunity: { quickWin: null, visibilityObservation: null },
          });
        }
      } finally {
        propertyListed = true;
      }
      const requests = googleRequests.slice(requestsBefore);
      expect(requests.length).toBeGreaterThan(0);
      expect(
        requests.every(
          ({ method, url }) =>
            method === "GET" && url.endsWith("/webmasters/v3/sites"),
        ),
      ).toBe(true);
    });

    it("rechecks authorization before releasing cached results or an in-flight provider response", async () => {
      const input = {
        startDate: "2026-11-01",
        endDate: "2026-11-07",
        dimension: "query" as const,
      };
      await readSeoPerformance(project.viewer, websiteId, input);
      const count = googleRequests.length;
      expect(
        (await readSeoPerformance(project.viewer, websiteId, input)).cached,
      ).toBe(true);
      expect(googleRequests).toHaveLength(count);
      await setMemberModuleRoles(project.owner, project.viewer.userId, {
        roles: { seo: "none" },
      });
      try {
        await expect(
          readSeoPerformance(project.viewer, websiteId, input),
        ).rejects.toMatchObject({ code: "MODULE_NOT_AVAILABLE" });
        expect(googleRequests).toHaveLength(count);
      } finally {
        await setMemberModuleRoles(project.owner, project.viewer.userId, {
          roles: { seo: "viewer" },
        });
      }
      let entered!: () => void;
      let release!: () => void;
      const reached = new Promise<void>((resolve) => {
        entered = resolve;
      });
      reportGate = {
        entered,
        wait: new Promise<void>((resolve) => {
          release = resolve;
        }),
      };
      const pending = readSeoPerformance(project.viewer, websiteId, {
        ...input,
        query: "uncached",
      });
      const refusal = expect(pending).rejects.toMatchObject({
        code: "SEO_DISABLED",
      });
      try {
        await reached;
        await setEnabled(false);
        release();
        await refusal;
      } finally {
        release();
        reportGate = undefined;
        await setEnabled(true);
      }
    });

    it("does not release current-period data when the provider grant is revoked during comparison", async () => {
      revokeOnComparison = true;
      try {
        const response = await call("seo_keywords", {
          startDate: "2026-11-01",
          endDate: "2026-11-07",
          compareStartDate: "2026-10-25",
          compareEndDate: "2026-10-31",
          query: "comparison-revocation",
        });
        expect(response.result.isError).toBe(true);
        expect(response.result.structuredContent.code).toBe(
          "SEO_CONNECTION_NOT_FOUND",
        );
        expect(JSON.stringify(response)).not.toContain('"clicks":');
        expect(JSON.stringify(response)).not.toContain(
          "authorizationFingerprint",
        );
      } finally {
        revokeOnComparison = false;
        await authDb.connectionGrant.updateMany({
          where: { connectionId },
          data: { revokedAt: null },
        });
      }
    });

    it("removes both optional Matomo periods if Marketing access is revoked between them", async () => {
      const privateSessionCount = 7_777_888_999_077;
      await project.run(async (tx) => {
        await tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId: project.workspaceId,
              projectId: project.projectId,
              moduleId: "marketing",
            },
          },
          create: {
            workspaceId: project.workspaceId,
            projectId: project.projectId,
            moduleId: "marketing",
            moduleVersion: "1.0.0",
            enabled: true,
          },
          update: { enabled: true },
        });
        for (const date of ["2026-10-01", "2026-10-02"])
          await tx.entity.create({
            data: {
              workspaceId: project.workspaceId,
              projectId: project.projectId,
              kind: "metrics",
              data: {
                source: "matomo",
                synthetic: false,
                connectorId: "synthetic-matomo",
                siteId: 1,
                accountId: "VisitsSummary.get",
                reportMethod: "VisitsSummary.get",
                reportFamily: "VisitsSummary.get",
                timezone: "UTC",
                currency: "EUR",
                date,
                periodStart: date + "T00:00:00Z",
                periodEnd: new Date(Date.parse(date) + 86400000).toISOString(),
                campaign: "site:all",
                sessions: privateSessionCount,
                pageviews: 888,
                conversions: 0,
                complete: true,
              },
            },
          });
      });
      const source = registeredAnalyticsSummary("matomo")!;
      const original = source.read;
      let firstWasAvailable = false;
      const spy = vi
        .spyOn(source, "read")
        .mockImplementation(async (tx, scope, period) => {
          const result = await original(tx, scope, period);
          if (period.startDate === "2026-10-01") {
            firstWasAvailable = result.available;
            await authDb.projectMemberModuleRole.upsert({
              where: {
                projectId_userId_moduleId: {
                  projectId: project.projectId,
                  userId: project.viewer.userId,
                  moduleId: "marketing",
                },
              },
              create: {
                workspaceId: project.workspaceId,
                projectId: project.projectId,
                userId: project.viewer.userId,
                moduleId: "marketing",
                role: "none",
                changedBy: project.owner.userId,
              },
              update: { role: "none" },
            });
          }
          return result;
        });
      try {
        const response = await call("seo_overview", {
          startDate: "2026-10-01",
          endDate: "2026-10-01",
          compareStartDate: "2026-10-02",
          compareEndDate: "2026-10-02",
          includeMatomo: true,
        });
        expect(response.result.isError).toBeFalsy();
        const result = seoReportOutput.parse(response.result.structuredContent);
        expect(firstWasAvailable).toBe(true);
        expect(result.data.matomo?.available).toBe(false);
        expect(result.data.matomoComparison?.available).toBe(false);
        expect(result.data.matomo?.metrics.sessions).toBeNull();
        expect(JSON.stringify(result)).not.toContain(
          String(privateSessionCount),
        );
        expect(JSON.stringify(result)).not.toContain(
          "authorizationFingerprint",
        );
      } finally {
        spy.mockRestore();
        await setMemberModuleRoles(project.owner, project.viewer.userId, {
          roles: { marketing: "viewer" },
        });
      }
    });

    it("limits inspection requests and rejects URLs outside the assigned property before transport", async () => {
      const before = googleRequests.length;
      const foreignUrl = await call("seo_indexing", {
        page: "https://unrelated.example.invalid/",
      });
      expect(
        foreignUrl.result.isError ?? foreignUrl.result.structuredContent.error,
      ).toBeTruthy();
      expect(googleRequests).toHaveLength(before);
      let limited = false;
      for (let index = 0; index < 21; index++) {
        const result = await call("seo_indexing", {
          page: `https://familyplan.example.invalid/test-${index}`,
        });
        const output = seoReportOutput.parse(result.result.structuredContent);
        if (output.error?.code === "SEO_PROVIDER_RATE_LIMITED") {
          expect(output.status).toBe("unavailable");
          expect(output.error.retryable).toBe(true);
          limited = true;
          break;
        }
        expect(output.error).toBeNull();
      }
      expect(limited).toBe(true);
      expect(googleRequests.length - before).toBeLessThanOrEqual(20);
    });

    it("treats expired credentials as unavailable and rejects a revoked connection even when a report was cached", async () => {
      providerMode = "expired";
      try {
        const response = await call("seo_keywords", {
          query: "uncached-expired",
        });
        const output = seoReportOutput.parse(response.result.structuredContent);
        expect(output.status).toBe("unavailable");
        expect(output.error?.code).toBe("SEO_CONNECTION_RECONNECT_REQUIRED");
        expect(output.metrics).toBeNull();
        expect(JSON.stringify(response)).not.toContain("synthetic-private");
      } finally {
        providerMode = "ok";
      }
      const input = {
        startDate: "2026-11-01",
        endDate: "2026-11-07",
        dimension: "query" as const,
      };
      expect(
        (await readSeoPerformance(project.viewer, websiteId, input)).cached,
      ).toBe(true);
      await revokeProjectConnection(project.owner, {
        moduleId: "seo",
        connectionId,
        reason: "synthetic_test",
      });
      await expect(
        readSeoPerformance(project.viewer, websiteId, input),
      ).rejects.toMatchObject({ code: "SEO_CONNECTION_NOT_FOUND" });
    });
  },
);
