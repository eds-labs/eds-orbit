import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../packages/db/src/index.ts";
import { createSite, syncSite } from "../src/modules/analytics/service.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";
import { createAdsProject, type AdsProject } from "./support/ads-fixtures.ts";

const remote = vi.hoisted(() => ({ provisionSite: vi.fn() }));
vi.mock("../src/modules/analytics/store.ts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../src/modules/analytics/store.ts")
  >()),
  analyticsProvisionStore: () => ({
    getSite: async () => null,
    provisionSite: remote.provisionSite,
    close: async () => {},
  }),
}));

describe("site campaign catalog", () => {
  let api: Awaited<ReturnType<typeof buildServer>>;
  let project: AdsProject;
  let foreign: AdsProject;
  let base: string;
  const destination = "https://campaigns.example.invalid/launch";
  const draft = {
    label: "Launch",
    destination,
    channel: "email",
    source: "newsletter",
    medium: "email",
    name: "launch",
    term: "families",
    content: "button",
    sourcePlatform: "mailer",
    creativeFormat: "text",
    marketingTactic: "launch-tactic",
    legacyAliases: ["orbit-0123456789abcdefabcd"],
    costBinding: {
      source: "billing-export",
      accountId: "test-account",
      externalCampaignId: "external-1",
      timezone: "UTC",
      currency: "EUR",
    },
  };

  beforeAll(async () => {
    vi.stubEnv("ORBIT_ANALYTICS", "true");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    setEntitlementsResolver(() => ({
      ...defaultEntitlements(),
      modulesAllowed: new Set(["analytics"]),
    }));
    api = await buildServer();
    project = await createAdsProject({ app: api, enabled: false });
    foreign = await createAdsProject({ app: api, enabled: false });
    for (const tenant of [project, foreign]) {
      await tenant.run((tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: tenant.workspaceId,
            projectId: tenant.projectId,
            moduleId: "analytics",
            enabled: true,
            moduleVersion: "0.1.0",
          },
        }),
      );
    }
    const site = await project.run((tx) =>
      createSite(tx, project.owner, {
        name: "Synthetic approved site",
        allowedOrigins: ["https://campaigns.example.invalid"],
        attributionInternalHosts: ["payments.example.invalid"],
      }),
    );
    base = `/analytics/sites/${site.id}/campaign-catalog`;
  }, 60_000);

  afterAll(async () => {
    await api?.close();
    await project?.cleanup();
    await foreign?.cleanup();
    setEntitlementsResolver();
    vi.unstubAllEnvs();
    await closeDatabase();
  });

  it("uses an owned catalog and projects one approved landing to the analytics database", async () => {
    expect((await project.call("viewer", "POST", base, draft)).statusCode).toBe(
      403,
    );
    expect((await foreign.call("owner", "GET", base)).statusCode).toBe(404);
    for (const bad of [
      "https://foreign.example.invalid/launch",
      "https://name:secret@campaigns.example.invalid/launch",
      destination + "?email=user@example.invalid",
    ]) {
      expect(
        (
          await project.call("owner", "POST", base, {
            ...draft,
            destination: bad,
          })
        ).statusCode,
      ).toBe(400);
    }
    const result = await project.call("owner", "POST", base, draft);
    expect(result.statusCode, result.body).toBe(201);
    const campaign = result.json();
    expect(campaign).toMatchObject(draft);
    expect((await project.call("owner", "POST", base, draft)).statusCode).toBe(
      409,
    );
    const viewer = await project.call("viewer", "GET", base);
    expect(viewer.json()).toMatchObject({
      canManage: false,
      campaigns: [{ id: campaign.id }],
    });
    expect(viewer.json().campaigns[0]).not.toHaveProperty("costBinding");
    const id = base.split("/")[3]!;
    const sites = await project.call("owner", "GET", "/analytics/sites");
    const version = sites
      .json()
      .sites.find((site: { id: string }) => site.id === id).version;
    expect(
      (
        await project.call("owner", "PATCH", `/analytics/sites/${id}`, {
          version,
          enabled: true,
        })
      ).statusCode,
    ).toBe(200);
    await syncSite(project.owner, id);
    const projection = remote.provisionSite.mock.calls.at(-1)?.[0];
    expect(projection).toMatchObject({
      attributionInternalHosts: ["payments.example.invalid"],
      campaignCatalog: [
        {
          id: campaign.id,
          landing: destination,
          source: "newsletter",
          legacyAliases: draft.legacyAliases,
        },
      ],
    });
    expect(projection.campaignCatalog[0]).not.toHaveProperty("costBinding");
  });

  it("generates all nine fields and requires explicit replacement for any existing UTM", async () => {
    const { costBinding: _costBinding, ...campaignDraft } = draft;
    const registered = await project.call("owner", "POST", base, {
      ...campaignDraft,
      legacyAliases: [],
    });
    expect(registered.statusCode, registered.body).toBe(201);
    const id = registered.json().id;
    const linkPath = `${base}/${id}/link`;
    const existing = {
      destination: destination + "?UTM_CONTENT=before&lang=de#details",
    };
    expect(
      (await project.call("viewer", "POST", linkPath, existing)).statusCode,
    ).toBe(409);
    const result = await project.call("viewer", "POST", linkPath, {
      ...existing,
      replaceExisting: true,
    });
    expect(result.statusCode, result.body).toBe(200);
    const { url, campaignId } = result.json();
    expect(campaignId).toBe(id);
    const output = new URL(url);
    expect(output.hash).toBe("#details");
    expect(Object.fromEntries(output.searchParams)).toEqual({
      lang: "de",
      utm_id: id,
      utm_source: "newsletter",
      utm_medium: "email",
      utm_campaign: "launch",
      utm_term: "families",
      utm_content: "button",
      utm_source_platform: "mailer",
      utm_creative_format: "text",
      utm_marketing_tactic: "launch-tactic",
    });
    expect(
      (
        await project.call("viewer", "POST", linkPath, {
          destination: destination + "/different",
        })
      ).statusCode,
    ).toBe(400);
    expect((await foreign.call("owner", "POST", linkPath, {})).statusCode).toBe(
      404,
    );
  });
  it("authenticates and checks module access before validating a catalog write", async () => {
    const anonymous = await api.inject({
      method: "POST",
      url: `/api/projects/${project.projectId}${base}`,
      headers: { origin: process.env.APP_ORIGIN! },
      payload: {},
    });
    expect(anonymous.statusCode).toBe(401);
    await project.run((tx) =>
      tx.projectModule.updateMany({
        where: {
          workspaceId: project.workspaceId,
          projectId: project.projectId,
          moduleId: "analytics",
        },
        data: { enabled: false },
      }),
    );
    expect((await project.call("owner", "GET", base)).statusCode).toBe(404);
    expect((await project.call("owner", "POST", base, {})).statusCode).toBe(
      404,
    );
  });
});
