import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { buildServer } from "../../server.ts";
import { data, hash } from "../../shared.ts";
import { decideActionRequest } from "../../platform/governance/action-requests.ts";
import { createSite } from "../cms/sites/sites.ts";
import { insertEntry, saveDraft } from "../cms/entries/entries.ts";
import { createRevision } from "../cms/entries/revisions.ts";
import { keywordEntry } from "./keyword-contract.ts";
import { saveKeyword } from "./keyword-store.ts";
import type { BriefDocument } from "./strategy-content-contract.ts";
import { strategyContentOperations } from "./strategy-content-tools.ts";
import { getContentBrief } from "./strategy-content-store.ts";

const websiteId = randomUUID();
const secondSiteId = randomUUID();
const websiteUrl = "https://editorial.example.org/";
const base = `/seo/websites/${websiteId}/strategy/content`;
const fixture: BriefDocument = {
  topic: "How to set an editorial baseline",
  kind: "blog",
  locale: "en",
  objective: "Explain practical baseline measurement",
  audience: "Website editors",
  intent: "informational",
  primaryKeyword: "editorial baseline",
  secondaryKeywords: ["content baseline"],
  sources: [{ label: "Internal guidance", reference: "fixture-seo-guide" }],
  competitorInsights: [],
  outline: ["Define a baseline", "Record the evidence"],
  headings: ["Measure the baseline"],
  seoTitle: "Set an editorial baseline",
  metaDescription:
    "Learn to set a website editorial baseline and record the evidence used to measure changes.",
  internalLinks: [{ label: "Home", url: websiteUrl }],
  questions: ["How can I set a baseline?"],
  conversionGoal: "Open the signup form",
  successCriteria: ["Record 50 organic visits in a full reporting month"],
};

async function enable(project: AdsProject, moduleId: "seo" | "cms") {
  const { workspaceId, projectId, owner } = project;
  return project.run((tx) =>
    tx.projectModule.upsert({
      where: {
        workspaceId_projectId_moduleId: { workspaceId, projectId, moduleId },
      },
      create: {
        workspaceId,
        projectId,
        moduleId,
        enabled: true,
        moduleVersion: "0.1.0",
        changedBy: owner.userId,
      },
      update: { enabled: true },
    }),
  );
}

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "SEO AP03 content",
  () => {
    let project: AdsProject;
    let unrelated: AdsProject;
    let app: Awaited<ReturnType<typeof buildServer>>;

    beforeAll(async () => {
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_CMS", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      app = await buildServer();
      project = await createAdsProject({
        app,
        name: "Synthetic AP03 editorial",
        enabled: false,
      });
      unrelated = await createAdsProject({
        app,
        name: "Synthetic other AP03 editorial",
        enabled: false,
      });
      await Promise.all([enable(project, "seo"), enable(unrelated, "seo")]);
      const { workspaceId, projectId } = project;
      await project.run((tx) =>
        tx.seoWebsite.createMany({
          data: [
            {
              workspaceId,
              projectId,
              id: websiteId,
              url: websiteUrl,
              name: "Editorial",
            },
            {
              workspaceId,
              projectId,
              id: secondSiteId,
              url: "https://second.example.org/",
              name: "Second site",
            },
          ],
        }),
      );
      await project.run((tx) =>
        saveKeyword(
          tx,
          project.owner,
          websiteId,
          keywordEntry.parse({
            keyword: fixture.primaryKeyword,
            country: "US",
            language: "en",
            stage: "selected",
            intent: "informational",
            businessRelevance: 5,
          }),
        ),
      );
    });

    afterAll(async () => {
      await project?.cleanup();
      await unrelated?.cleanup();
      await app?.close();
      vi.unstubAllEnvs();
      await closeDatabase();
    });

    it("keeps a versioned, duplicate-aware editorial plan while CMS is off", async () => {
      const before = await project.call(
        "viewer",
        "GET",
        base + "/opportunities",
      );
      expect(before.statusCode, before.body).toBe(200);
      expect(before.json().items).toEqual([
        expect.objectContaining({
          primaryKeyword: fixture.primaryKeyword,
          kind: "blog",
          priority: "high",
          reason: "unmapped_keyword",
          duplicateBriefId: null,
        }),
      ]);
      expect(
        (await project.call("owner", "GET", base + "/cms/targets")).json(),
      ).toEqual({ available: false, sites: [], agents: [] });
      expect(
        (
          await project.call("editor", "POST", base + "/briefs", {
            document: fixture,
          })
        ).statusCode,
      ).toBe(403);
      const created = await project.call("owner", "POST", base + "/briefs", {
        document: fixture,
      });
      expect(created.statusCode, created.body).toBe(200);
      const briefId = created.json().id;
      const url = `${base}/briefs/${briefId}`;
      const duplicates = await project.call("owner", "POST", base + "/briefs", {
        document: { ...fixture, primaryKeyword: "Editorial   BASELINE" },
      });
      expect(duplicates.statusCode, duplicates.body).toBe(409);
      expect(
        (await project.call("viewer", "GET", base + "/opportunities")).json()
          .items[0].duplicateBriefId,
      ).toBe(briefId);
      const changed = await project.call("owner", "POST", url + "/revisions", {
        expectedVersion: 1,
        document: { ...fixture, objective: "Revised goal" },
      });
      expect(changed.statusCode, changed.body).toBe(200);
      expect(
        (
          await project.call("owner", "POST", url + "/revisions", {
            expectedVersion: 1,
            document: fixture,
          })
        ).statusCode,
      ).toBe(409);
      const planned = await project.call("owner", "PATCH", url + "/plan", {
        planStatus: "planned",
        plannedAt: "2027-01-05T10:00:00+01:00",
      });
      expect(planned.statusCode, planned.body).toBe(200);
      expect(planned.json()).toMatchObject({
        currentVersion: 2,
        planStatus: "planned",
        plannedAt: "2027-01-05T09:00:00.000Z",
      });
      const read = await project.call("viewer", "GET", url);
      expect(read.statusCode, read.body).toBe(200);
      expect(
        read
          .json()
          .revisions.map(({ version }: { version: number }) => version),
      ).toEqual([2, 1]);
      expect(read.json().revisions[1].document.objective).toBe(
        fixture.objective,
      );
      expect((await unrelated.call("owner", "GET", url)).statusCode).toBe(404);
      expect(
        (
          await project.call(
            "owner",
            "GET",
            `/seo/websites/${secondSiteId}/strategy/content/briefs/${briefId}`,
          )
        ).statusCode,
      ).toBe(404);
      const outside = await project.call("owner", "POST", base + "/briefs", {
        document: {
          ...fixture,
          internalLinks: [
            { label: "Outside", url: "https://other.example.org/" },
          ],
        },
      });
      expect(outside.statusCode, outside.body).toBe(422);
    });

    it("requires exact owner approval for CMS metadata and leaves live state untouched", async () => {
      await enable(project, "cms");
      const { site } = await project.run((tx) =>
        createSite(tx, project.owner, {
          name: "Editorial",
          baseUrl: websiteUrl,
          locales: ["en", "de"],
          defaultLocale: "en",
        }),
      );
      const entry = await project.run((tx) =>
        insertEntry(tx, project.owner, {
          type: "article",
          locale: "en",
          title: "Independent editorial draft",
          siteIds: [site.id],
          draft: {
            seo: {
              seoTitle: "Existing title",
              ogTitle: "Original Open Graph title",
            },
          },
        }),
      );
      const otherLocale = await project.run((tx) =>
        insertEntry(tx, project.owner, {
          type: "article",
          locale: "de",
          title: "Deutscher Entwurf",
          siteIds: [site.id],
        }),
      );
      const response = await project.call("owner", "POST", base + "/briefs", {
        document: { ...fixture, primaryKeyword: "CMS testing baseline" },
      });
      expect(response.statusCode, response.body).toBe(200);
      const narrow = await project.run((tx) =>
        tx.seoWebsite.create({
          data: {
            workspaceId: project.workspaceId,
            projectId: project.projectId,
            url: `${websiteUrl}research/`,
            name: "Research section",
          },
        }),
      );
      const narrowBase = `/seo/websites/${narrow.id}/strategy/content`;
      const narrowBrief = await project.call(
        "owner",
        "POST",
        narrowBase + "/briefs",
        { document: { ...fixture, internalLinks: [] } },
      );
      expect(narrowBrief.statusCode, narrowBrief.body).toBe(200);
      const outsideRoute = await project.call(
        "owner",
        "POST",
        `${narrowBase}/briefs/${narrowBrief.json().id}/cms`,
        {
          version: 1,
          mode: "metadata",
          siteId: site.id,
          entryId: entry.id,
        },
      );
      expect(outsideRoute.statusCode, outsideRoute.body).toBe(404);
      expect(outsideRoute.json().error.code).toBe("SEO_CMS_TARGET_MISMATCH");
      const briefId = response.json().id;
      const handoff = `${base}/briefs/${briefId}/cms`;
      const payload = {
        version: 1,
        mode: "metadata",
        siteId: site.id,
        entryId: entry.id,
      };
      expect(
        (
          await project.call("owner", "POST", handoff, {
            ...payload,
            entryId: otherLocale.id,
          })
        ).statusCode,
      ).toBe(404);
      const pending = await project.call("owner", "POST", handoff, payload);
      expect(pending.statusCode, pending.body).toBe(200);
      expect(
        (await project.call("owner", "POST", handoff, payload)).json(),
      ).toEqual(pending.json());
      const { requestId } = pending.json();
      const readDraft = () =>
        project.run((tx) =>
          tx.cmsDraft.findUniqueOrThrow({ where: { entryId: entry.id } }),
        );
      expect((await readDraft()).seo).toMatchObject({
        seoTitle: "Existing title",
      });
      const decide = (actor: "owner" | "editor") =>
        project.run(async (tx) => {
          const row = await tx.entity.findFirstOrThrow({
            where: { projectId: project.projectId, id: requestId },
          });
          return decideActionRequest(tx, project[actor], requestId, {
            decision: "approve",
            version: row.version,
            packageHash: data(row).packageHash,
          });
        });
      await expect(decide("editor")).rejects.toMatchObject({
        code: "OWNER_REQUIRED",
      });
      await decide("owner");
      const draft = await readDraft();
      expect(draft.seo).toMatchObject({
        seoTitle: fixture.seoTitle,
        metaDescription: fixture.metaDescription,
        ogTitle: "Original Open Graph title",
      });
      expect(draft.version).toBe(2);
      const unchanged = await project.run((tx) =>
        tx.cmsEntry.findUniqueOrThrow({ where: { id: entry.id } }),
      );
      expect(unchanged).toMatchObject({
        status: "draft",
        publishedRevisionId: null,
        scheduledRevisionId: null,
      });
      expect(await project.run((tx) => tx.agentWorkOrder.count())).toBe(0);
      const stale = await project.call("owner", "POST", handoff, payload);
      expect(stale.statusCode, stale.body).toBe(200);
      await project.run((tx) =>
        saveDraft(tx, project.owner, entry.id, {
          version: draft.version,
          title: "Changed after proposal",
        }),
      );
      await expect(
        project.run(async (tx) => {
          const row = await tx.entity.findFirstOrThrow({
            where: { id: stale.json().requestId, projectId: project.projectId },
          });
          return decideActionRequest(tx, project.owner, row.id, {
            decision: "approve",
            version: row.version,
            packageHash: data(row).packageHash,
          });
        }),
      ).rejects.toMatchObject({ code: "PROPOSED_CHANGE_OUTDATED" });
      expect((await readDraft()).version).toBe(3);
    });

    it("proposes exact configured-agent/MCP brief writes without changing the saved brief before approval", async () => {
      const find = (name: string) =>
        strategyContentOperations.find(({ tool }) => tool.name === name)!.tool;
      const ctx = {
        scope: project.owner,
        runId: randomUUID(),
        conversationId: randomUUID(),
        callIndex: 1,
      };
      const document = { ...fixture, primaryKeyword: "Workshop planning" };
      const create = find("seo_content_brief_create_propose");
      const args = { websiteId, document, idempotencyKey: randomUUID() };
      const count = () =>
        project.run((tx) => tx.seoContentBrief.count({ where: { websiteId } }));
      const before = await count();
      const proposed = await create.execute(ctx, args);
      const result = proposed.output as {
        actionRequestId: string;
        requiresApproval: boolean;
      };
      expect(result.requiresApproval).toBe(true);
      expect((await create.execute(ctx, args)).output).toMatchObject({
        actionRequestId: result.actionRequestId,
        deduplicated: true,
      });
      expect(await count()).toBe(before);
      const accept = (id: string) =>
        project.run(async (tx) => {
          const row = await tx.entity.findFirstOrThrow({
            where: { id, projectId: project.projectId },
          });
          await decideActionRequest(tx, project.owner, id, {
            decision: "approve",
            version: row.version,
            packageHash: data(row).packageHash,
          });
          const stored = await tx.entity.findFirstOrThrow({
            where: { id, projectId: project.projectId },
          });
          return data(stored).executionResult;
        });
      const saved = await accept(result.actionRequestId);
      expect(saved).toMatchObject({ currentVersion: 1, document });
      expect(await count()).toBe(before + 1);
      const revise = find("seo_content_brief_revise_propose");
      const revision = await revise.execute(ctx, {
        websiteId,
        briefId: saved.id,
        expectedVersion: 1,
        document: { ...document, objective: "Revised workshop objective" },
        idempotencyKey: randomUUID(),
      });
      const revisionRequest = revision.output as { actionRequestId: string };
      expect(
        (
          await project.call("viewer", "GET", `${base}/briefs/${saved.id}`)
        ).json().brief.currentVersion,
      ).toBe(1);
      expect(await accept(revisionRequest.actionRequestId)).toMatchObject({
        currentVersion: 2,
        document: { objective: "Revised workshop objective" },
      });
      expect(
        (
          await project.call(
            "viewer",
            "GET",
            `${base}/briefs/${saved.id}/revisions/1`,
          )
        ).json(),
      ).toMatchObject({ version: 1, document });
    });

    it("only links active CMS publications the brief reader may see", async () => {
      await enable(project, "cms");
      const { workspaceId, projectId, owner, viewer } = project;
      const refs = { workspaceId, projectId };
      const prior = await project.run((tx) =>
        tx.cmsSite.findFirst({
          where: { ...refs, baseUrl: new URL(websiteUrl).origin },
        }),
      );
      const site =
        prior ??
        (
          await project.run((tx) =>
            createSite(tx, owner, {
              name: "Editorial publication",
              baseUrl: websiteUrl,
              locales: ["en"],
              defaultLocale: "en",
            }),
          )
        ).site;
      const created = await project.call("owner", "POST", base + "/briefs", {
        document: { ...fixture, primaryKeyword: "Published brief provenance" },
      });
      expect(created.statusCode, created.body).toBe(200);
      const briefId = created.json().id;
      const entry = await project.run((tx) =>
        insertEntry(tx, owner, {
          type: "article",
          locale: "en",
          title: "Synthetic published source",
          siteIds: [site.id],
          originRef: {
            module: "seo",
            type: "content_brief",
            id: briefId,
            version: 1,
          },
        }),
      );
      const read = () =>
        project.call("viewer", "GET", `${base}/briefs/${briefId}`);
      expect((await read()).json().brief.publishedUrl).toBeNull();
      await project.run(async (tx) => {
        // Seed the current visible revision without executing CMS delivery or a notifier.
        const { revision } = await createRevision(tx, owner, entry.id);
        const publishedAt = new Date();
        await tx.cmsEntry.update({
          where: { id: entry.id },
          data: {
            status: "published",
            publishedRevisionId: revision.id,
            firstPublishedAt: publishedAt,
            lastPublishedAt: publishedAt,
          },
        });
        await tx.cmsPublication.create({
          data: {
            ...refs,
            id: randomUUID(),
            entryId: entry.id,
            revisionId: revision.id,
            siteId: site.id,
            action: "publish",
            status: "visible",
            idempotencyKey: hash(randomUUID()),
            scheduledAt: publishedAt,
            visibleAt: publishedAt,
            createdBy: owner.userId,
          },
        });
      });
      const publishedUrl = `${websiteUrl}blog/${entry.slug}/`;
      expect((await read()).json().brief.publishedUrl).toBe(publishedUrl);
      expect(
        (
          await project.run((tx) =>
            getContentBrief(tx, viewer, websiteId, briefId),
          )
        ).brief.publishedUrl,
      ).toBeNull();
      expect(
        (
          await project.run((tx) =>
            getContentBrief(
              tx,
              { ...viewer, moduleRoles: { cms: "none" } },
              websiteId,
              briefId,
              { includeCms: true },
            ),
          )
        ).brief.publishedUrl,
      ).toBeNull();
      const refresh = await project.call("owner", "POST", base + "/briefs", {
        document: {
          ...fixture,
          kind: "refresh",
          targetUrl: publishedUrl,
          primaryKeyword: "Published page refresh",
        },
      });
      expect(refresh.statusCode, refresh.body).toBe(200);
      expect(
        (
          await project.call(
            "viewer",
            "GET",
            `${base}/briefs/${refresh.json().id}`,
          )
        ).json().brief.publishedUrl,
      ).toBe(publishedUrl);
      await project.run((tx) =>
        tx.projectModule.update({
          where: {
            workspaceId_projectId_moduleId: { ...refs, moduleId: "cms" },
          },
          data: { enabled: false },
        }),
      );
      expect((await read()).json().brief.publishedUrl).toBeNull();
    });
  },
);
