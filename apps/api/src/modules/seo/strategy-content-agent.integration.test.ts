import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  closeDatabase,
  scoped,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import { createPackageProject } from "../../../tests/support/package-project.ts";
import { data } from "../../shared.ts";
import {
  createAgent,
  activateAgent,
} from "../../platform/agents/definitions/service.ts";
import { configHash } from "../../platform/agents/definitions/schema.ts";
import { startManualWorkOrder } from "../../platform/agents/work-orders/service.ts";
import type { AgentPrincipal } from "../../platform/agents/principal.ts";
import { decideActionRequest } from "../../platform/governance/action-requests.ts";
import { BLOG_SEO_AGENT } from "../cms/editorial.ts";
import { cmsDraftCreateTool } from "../cms/tools.ts";
import { createSite } from "../cms/sites/sites.ts";
import { insertEntry } from "../cms/entries/entries.ts";
import { proposeContentCmsHandoff } from "./strategy-content-cms.ts";
import { createBriefInput } from "./strategy-content-contract.ts";
import { createContentBrief } from "./strategy-content-store.ts";

const websiteUrl = "https://editorial-agent.example.org/";

describe.skipIf(!process.env.TEST_DATABASE_URL || !process.env.REDIS_URL)(
  "SEO AP03 CMS agent handoff",
  () => {
    let project: Awaited<ReturnType<typeof createPackageProject>> & {
      run<T>(fn: (tx: DbTx) => Promise<T>): Promise<T>;
    };
    beforeAll(async () => {
      const fixture = await createPackageProject({
        name: "Synthetic AP03 brief handoff",
      });
      project = {
        ...fixture,
        run: (fn) =>
          scoped(fixture.owner.workspaceId, fixture.owner.projectId, fn),
      };
      vi.stubEnv("ORBIT_SEO", "true");
      vi.stubEnv("ORBIT_CMS", "true");
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_AGENT_PLATFORM", "true");
      const { workspaceId, projectId, userId } = project.owner;
      await project.run((tx) =>
        tx.projectModule.createMany({
          data: ["seo", "cms"].map((moduleId) => ({
            workspaceId,
            projectId,
            moduleId,
            enabled: true,
            moduleVersion: "0.1.0",
            changedBy: userId,
          })),
          skipDuplicates: true,
        }),
      );
    });
    afterAll(async () => {
      await project?.cleanup();
      vi.unstubAllEnvs();
      await closeDatabase();
    });

    it("queues the existing blog agent after approval and saves one scoped translation", async () => {
      const { run, owner } = project;
      const refs = {
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
      };
      const website = await run((tx) =>
        tx.seoWebsite.create({
          data: { ...refs, name: "Editorial", url: websiteUrl },
        }),
      );
      const { site } = await run((tx) =>
        createSite(tx, owner, {
          name: "Editorial",
          baseUrl: websiteUrl,
          locales: ["en", "de"],
          defaultLocale: "en",
        }),
      );
      const agent = await run(async (tx) => {
        const created = await createAgent(tx, owner, {
          templateKey: BLOG_SEO_AGENT,
          config: {
            modules: ["cms"],
            knowledge: null,
            parameters: {
              siteId: site.id,
              locales: ["en", "de"],
              audience: "Editors",
              topics: ["Content quality"],
              voice: "Clear and direct",
              minWords: 300,
              maxWords: 800,
              proposePublication: true,
              socialBrief: false,
              imagePolicy: "none",
            },
          },
        });
        return activateAgent(tx, owner, created.id, {
          version: created.version,
          configHash: configHash(created.definition.draft),
        });
      });
      const source = await run((tx) =>
        insertEntry(tx, owner, {
          type: "article",
          locale: "en",
          title: "Editorial planning in practice",
          siteIds: [site.id],
        }),
      );
      const brief = await run((tx) =>
        createContentBrief(
          tx,
          owner,
          website.id,
          createBriefInput.parse({
            document: {
              locale: "de",
              topic: "Redaktionsplanung in der Praxis",
              primaryKeyword: "Redaktionsplanung",
              kind: "blog",
              intent: "informational",
              objective: "Grundlagen erklären",
              audience: "Redaktion",
              conversionGoal: "Registrierung",
              seoTitle: "Redaktionsplanung in der Praxis",
              metaDescription:
                "Grundlagen der Redaktionsplanung für die Praxis.",
              secondaryKeywords: [],
              sources: [],
              competitorInsights: [],
              outline: [],
              headings: [],
              internalLinks: [],
              questions: [],
              successCriteria: [],
            },
          }),
        ),
      );
      await expect(
        run((tx) =>
          startManualWorkOrder(tx, owner, agent.id, {
            requestId: randomUUID(),
            subject: { type: "seo.content_brief", id: brief.id },
          }),
        ),
      ).rejects.toMatchObject({ code: "SEO_CMS_HANDOFF_APPROVAL_REQUIRED" });
      const { requestId } = await run((tx) =>
        proposeContentCmsHandoff(tx, owner, website.id, brief.id, {
          version: 1,
          mode: "draft",
          siteId: site.id,
          agentId: agent.id,
          translationOf: source.id,
        }),
      );
      expect(await run((tx) => tx.agentWorkOrder.count())).toBe(0);
      const work = await run(async (tx) => {
        const row = await tx.entity.findFirstOrThrow({
          where: { id: requestId, ...refs },
        });
        await decideActionRequest(tx, owner, requestId, {
          decision: "approve",
          version: row.version,
          packageHash: data(row).packageHash,
        });
        return tx.agentWorkOrder.findFirstOrThrow({
          where: { ...refs, startRequestId: requestId },
        });
      });
      expect(work).toMatchObject({
        status: "queued",
        subjectId: brief.id,
        agentId: agent.id,
      });
      const tools = (work.allow as { tools: string[] }).tools;
      expect(tools).toContain("cms_draft_create");
      expect(tools).not.toContain("cms_publish_propose");
      expect(tools).not.toContain("cms_draft_update");
      // Use the real configured CMS draft tool on a claimed order without a model.
      await run((tx) =>
        tx.agentWorkOrder.update({
          where: { id: work.id },
          data: { status: "running" },
        }),
      );
      const principal: AgentPrincipal = {
        kind: "agent",
        userId: owner.userId,
        requesterUserId: owner.userId,
        agentId: agent.id,
        agentVersion: work.agentVersion!,
        workOrderId: work.id,
        depth: 0,
        ceilingMicros: Number(work.ceilingMicros),
        allow: {
          tools: new Set(tools),
          modules: new Set(["cms"]),
          mode: "draft",
          knowledge: null,
        },
      };
      const ctx = {
        scope: owner,
        principal,
        runId: randomUUID(),
        conversationId: randomUUID(),
        callIndex: 1,
      };
      const draftInput = {
        locale: "de",
        siteIds: [site.id],
        title: brief.document.topic,
        text: "Ein Entwurf für den lokalen deutschen Artikel.",
        idempotencyKey: randomUUID(),
      };
      await expect(
        cmsDraftCreateTool.execute(ctx, { ...draftInput, locale: "en" }),
      ).rejects.toMatchObject({ code: "SEO_CMS_HANDOFF_TARGET_FORBIDDEN" });
      await run((tx) =>
        tx.cmsSite.update({
          where: { id: site.id },
          data: { version: { increment: 1 } },
        }),
      );
      await expect(
        cmsDraftCreateTool.execute(ctx, draftInput),
      ).rejects.toMatchObject({ code: "SEO_CMS_TARGET_MISMATCH" });
      expect(
        await run((tx) =>
          tx.cmsEntry.count({ where: { ...refs, locale: "de" } }),
        ),
      ).toBe(0);
      await run((tx) =>
        tx.cmsSite.update({
          where: { id: site.id },
          data: { version: { decrement: 1 } },
        }),
      );
      const created = await cmsDraftCreateTool.execute(ctx, draftInput);
      const { entryId } = created.output as { entryId: string };
      const retry = await cmsDraftCreateTool.execute(ctx, {
        ...draftInput,
        idempotencyKey: randomUUID(),
      });
      expect(retry.output).toMatchObject({ entryId, deduplicated: true });
      expect(
        await run((tx) =>
          tx.cmsEntry.findUniqueOrThrow({ where: { id: entryId } }),
        ),
      ).toMatchObject({
        locale: "de",
        translationGroupId: source.translationGroupId,
        status: "draft",
        publishedRevisionId: null,
        originRef: expect.objectContaining({
          module: "seo",
          type: "content_brief",
          id: brief.id,
          version: 1,
        }),
      });
    });
  },
);
