import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { installLicenseEvidence } from "../../platform/entitlements/management.ts";
import { setOrganizationModuleEnabled } from "../../platform/modules/activation.ts";
import { buildServer } from "../../server.ts";
import { moduleRegistry } from "../registry.ts";
import {
  geoObservation,
  geoPricingVersion,
  type GeoPromptWrite,
} from "./advanced-geo-contract.ts";
import { DAY_MS } from "./intelligence-store.ts";

const installationId = "synthetic-geo-strategy-installation";
const signingKey = generateKeyPairSync("ed25519");
const keyId = "geo-strategy-local";
const websiteUrl = "https://geo-strategy-fixture.example.org/guide/";
const domain = new URL(websiteUrl).hostname;
const question = {
  question: "Welcher Familienkalender hilft bei der Tagesplanung?",
  groupName: "Planung",
  platform: "google_ai_mode",
  country: "DE",
  language: "de",
  entities: [{ kind: "brand", name: "Fixture Planner", domain }],
  active: true,
} satisfies GeoPromptWrite;

async function grantLicense(
  project: AdsProject,
  advanced: boolean,
  revision: number,
) {
  const now = Date.now();
  const issuedAt = new Date(now - 1_000).toISOString();
  const payload = JSON.stringify({
    version: 1,
    workspaceId: project.workspaceId,
    installationId,
    revision,
    source: "self_hosted",
    issuedAt,
    offlineUntil: new Date(now + DAY_MS).toISOString(),
    grants: [
      {
        module: "seo",
        kind: "perpetual",
        notBefore: issuedAt,
        expiresAt: null,
      },
    ],
    features: { seoAdvanced: advanced, seoProfessional: advanced },
    limits: { seoWebsitesMax: 3 },
    models: [],
    triggers: ["manual"],
  });
  await installLicenseEvidence(project.owner, {
    keyId,
    payload,
    signature: sign(null, Buffer.from(payload), signingKey.privateKey).toString(
      "base64",
    ),
  });
}

async function makeWebsite(project: AdsProject) {
  const tenant = {
    workspaceId: project.workspaceId,
    projectId: project.projectId,
  };
  await setOrganizationModuleEnabled(
    project.owner,
    moduleRegistry(),
    "seo",
    true,
  );
  return project.run(async (tx) => {
    await tx.projectModule.create({
      data: {
        ...tenant,
        moduleId: "seo",
        enabled: true,
        moduleVersion: "1",
        changedBy: project.owner.userId,
      },
    });
    return tx.seoWebsite.create({
      data: { ...tenant, name: "GEO strategy fixture", url: websiteUrl },
    });
  });
}

async function saveSample(
  project: AdsProject,
  websiteId: string,
  promptId: string,
  at: Date,
  cited: boolean | null,
) {
  const partial = cited === null;
  const result = geoObservation.parse({
    kind: "geo",
    schemaVersion: 1,
    promptId,
    question: question.question,
    groupName: question.groupName,
    keywordClusterId: null,
    platform: question.platform,
    country: question.country,
    language: question.language,
    locationCode: 2276,
    device: "desktop",
    method: "observed_search_surface",
    provider: "dataforseo",
    model: partial ? "different-model" : "fixture-model",
    observedAt: at.toISOString(),
    sourceUpdatedAt: null,
    sampleCount: partial ? 0 : 1,
    quality: partial ? "partial" : "answer",
    comparisonKey: (partial ? "b" : "a").repeat(64),
    mentions: [{ ...question.entities[0], mentioned: cited, cited }],
    citations: cited
      ? [
          {
            url: websiteUrl + "landing",
            domain,
            title: null,
            landingPage: true,
            role: "citation",
          },
        ]
      : [],
    limitations: partial
      ? ["sample_only", "answer_coverage_incomplete"]
      : ["sample_only"],
  });
  await project.run((tx) =>
    tx.seoKeywordResearch.create({
      data: {
        workspaceId: project.workspaceId,
        projectId: project.projectId,
        websiteId,
        provider: "dataforseo",
        capability: "aiSearchVisibility",
        pricingVersion: geoPricingVersion,
        actorId: project.owner.userId,
        requestHash: randomUUID(),
        input: { promptId },
        status: "succeeded",
        estimatedCostMicros: 4_000,
        actualCostMicros: 4_000,
        result,
        observedAt: at,
        createdAt: at,
        finishedAt: at,
      },
    }),
  );
}

describe("SEO strategy uses comparable retained GEO evidence", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let primary: AdsProject;
  let foreign: AdsProject;

  beforeAll(async () => {
    vi.stubEnv("ORBIT_SEO", "true");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "licensed");
    vi.stubEnv("ORBIT_INSTALLATION_ID", installationId);
    vi.stubEnv(
      "ORBIT_LICENSE_PUBLIC_KEYS",
      JSON.stringify({
        [keyId]: signingKey.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
      }),
    );
    app = await buildServer();
    primary = await createAdsProject({
      app,
      name: "GEO strategy primary",
      enabled: false,
    });
    foreign = await createAdsProject({
      app,
      name: "GEO strategy foreign",
      enabled: false,
    });
    await Promise.all([
      grantLicense(primary, true, 1),
      grantLicense(foreign, true, 1),
    ]);
  });

  afterAll(async () => {
    await primary?.cleanup();
    await foreign?.cleanup();
    await app?.close();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it("uses the latest eligible observation group for goals and measures and hides the evidence after a downgrade", async () => {
    const [website] = await Promise.all([
      makeWebsite(primary),
      makeWebsite(foreign),
    ]);
    const prompt = await primary.call(
      "owner",
      "POST",
      `/seo/websites/${website.id}/geo/prompts`,
      question,
    );
    expect(prompt.statusCode).toBe(200);
    const promptId = prompt.json().id as string;
    const today = Date.parse(new Date().toISOString().slice(0, 10));
    const at = (daysAgo: number) =>
      new Date(today - daysAgo * DAY_MS + 12 * 60 * 60_000);
    const day = (daysAgo: number) => at(daysAgo).toISOString().slice(0, 10);
    const assess = {
      metric: "ai_citation_share",
      geoPromptId: promptId,
      beforeStart: day(9),
      beforeEnd: day(7),
      afterStart: day(5),
      afterEnd: day(3),
    };

    await saveSample(primary, website.id, promptId, at(9), false);
    await saveSample(primary, website.id, promptId, at(5), true);
    await saveSample(primary, website.id, promptId, at(3), null);
    const createGoal = await primary.call(
      "owner",
      "POST",
      "/seo/strategy/goals",
      {
        title: "Increase own AI citations",
        websiteId: website.id,
        scopeKind: "website",
        metric: assess.metric,
        geoPromptId: promptId,
        startDate: assess.afterStart,
        endDate: assess.afterEnd,
        baseline: 25,
        target: 75,
      },
    );
    expect(createGoal.statusCode).toBe(200);
    const goalPath = "/seo/strategy/goals/" + createGoal.json().goal.id;
    const limitedGoal = await primary.call("viewer", "GET", goalPath);
    expect(limitedGoal.statusCode).toBe(200);
    expect(limitedGoal.json().goal).toMatchObject({
      quality: "limited",
      progress: null,
      evidence: { sampleCount: 1 },
    });

    const createMeasure = await primary.call(
      "owner",
      "POST",
      "/seo/strategy/measures",
      {
        title: "Improve source coverage",
        websiteId: website.id,
        kind: "content_refresh",
      },
    );
    expect(createMeasure.statusCode).toBe(200);
    const measurePath =
      "/seo/strategy/measures/" + createMeasure.json().measure.id;
    expect(
      (await primary.call("owner", "PATCH", measurePath, { status: "planned" }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await primary.call("owner", "PATCH", measurePath, {
          status: "implemented",
          implementedAt: at(6).toISOString(),
        })
      ).statusCode,
    ).toBe(200);
    const assessmentPath = measurePath + "/assessments";
    const limitedMeasure = await primary.call(
      "owner",
      "POST",
      assessmentPath,
      assess,
    );
    expect(limitedMeasure.statusCode).toBe(200);
    expect(limitedMeasure.json().measure).toMatchObject({
      status: "implemented",
      events: expect.arrayContaining([
        expect.objectContaining({
          kind: "assessment",
          evidence: expect.objectContaining({ comparable: false, delta: null }),
        }),
      ]),
    });

    await saveSample(primary, website.id, promptId, at(8), false);
    await saveSample(primary, website.id, promptId, at(4), false);
    const completeGoal = await primary.call("viewer", "GET", goalPath);
    expect(completeGoal.statusCode).toBe(200);
    expect(completeGoal.json().goal).toMatchObject({
      quality: "ready",
      currentValue: 50,
      progress: 50,
      evidence: { sampleCount: 2 },
    });
    const assessed = await primary.call(
      "owner",
      "POST",
      assessmentPath,
      assess,
    );
    expect(assessed.statusCode).toBe(200);
    expect(assessed.json().measure).toMatchObject({
      status: "evaluated",
      events: expect.arrayContaining([
        expect.objectContaining({
          kind: "assessment",
          evidence: expect.objectContaining({
            comparable: true,
            delta: 50,
            before: expect.objectContaining({ value: 0, sampleCount: 2 }),
            after: expect.objectContaining({ value: 50, sampleCount: 2 }),
          }),
        }),
      ]),
    });

    expect((await foreign.call("viewer", "GET", goalPath)).statusCode).toBe(
      404,
    );
    expect((await foreign.call("viewer", "GET", measurePath)).statusCode).toBe(
      404,
    );
    await grantLicense(primary, false, 2);
    expect((await primary.call("viewer", "GET", goalPath)).statusCode).toBe(
      403,
    );
    expect(
      (await primary.call("owner", "POST", assessmentPath, assess)).statusCode,
    ).toBe(403);
    const restricted = await primary.call("viewer", "GET", measurePath);
    expect(restricted.statusCode).toBe(200);
    const assessments = restricted
      .json()
      .measure.events.filter(
        ({ kind }: { kind: string }) => kind === "assessment",
      );
    expect(assessments).toHaveLength(2);
    for (const { evidence } of assessments)
      expect(evidence).toEqual({
        metric: assess.metric,
        restricted: true,
        comparable: false,
      });
  });
});
