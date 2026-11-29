import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../../../../../packages/db/src/index.ts";
import { saveSeoMetadataDraft, submitOriginDraft } from "../cms/contract.ts";
import { requestPublication } from "../cms/publishing/approval.ts";
import { createSite } from "../cms/sites/sites.ts";
import {
  createAdsProject,
  type AdsProject,
} from "../../../tests/support/ads-fixtures.ts";
import { matchingSeoCmsSite, readSeoContentFacts } from "./content-mapping.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const websiteUrl = "https://content-seo.example.invalid/";
const bodyText = {
  schema: "orbit-doc",
  version: 1,
  blocks: [{ type: "paragraph", content: [{ text: "Synthetic draft." }] }],
};

describe.skipIf(!enabled)("SEO published CMS linkage", () => {
  let project: AdsProject;
  let siteId: string;

  beforeAll(async () => {
    vi.stubEnv("ORBIT_CMS", "true");
    project = await createAdsProject({
      name: "Synthetic SEO content",
      enabled: false,
    });
    const { workspaceId, projectId, owner } = project;
    siteId = await project.run(async (tx) => {
      await tx.projectModule.create({
        data: {
          workspaceId,
          projectId,
          moduleId: "cms",
          enabled: true,
          moduleVersion: "1.0.0",
          changedBy: owner.userId,
        },
      });
      return (
        await createSite(tx, owner, {
          name: "SEO content site",
          baseUrl: websiteUrl,
          locales: ["en"],
          defaultLocale: "en",
        })
      ).site.id;
    });
  });

  afterAll(async () => {
    await project?.cleanup();
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it("links only the appropriate live revision and updates the working copy through CMS", async () => {
    const owner = project.owner;
    const origin = {
      module: "seo",
      type: "recommendation",
      id: randomUUID(),
      version: 1,
    } as const;
    const article = {
      origin,
      locale: "en",
      title: "Release guide",
      body: bodyText,
      siteIds: [siteId],
      seo: {
        seoTitle: "Original search title",
        robots: { index: true, follow: true },
      },
    };
    const create = () =>
      project.run((tx) => submitOriginDraft(tx, owner, article));
    const draft = await create();
    expect(await create()).toMatchObject({
      entryId: draft.entryId,
      deduplicated: true,
    });
    const read = () =>
      project.run((tx) =>
        readSeoContentFacts(tx, owner, websiteUrl, {
          cmsSiteId: siteId,
          entryId: draft.entryId,
        }),
      );
    expect(await read()).toEqual([]);
    await project.run((tx) => requestPublication(tx, owner, draft.entryId, {}));
    const [current] = await read();
    expect(current).toMatchObject({
      url: websiteUrl + "blog/release-guide/",
      siteId,
      revision: 1,
      metaTitle: "Original search title",
      lastPublishedAt: expect.any(String),
      previousPublishedAt: null,
    });

    const update = () =>
      project.run((tx) =>
        saveSeoMetadataDraft(tx, owner, draft.entryId, {
          version: draft.draftVersion,
          seoTitle: "Updated SEO title",
        }),
      );
    const updated = await update();
    await expect(update()).rejects.toMatchObject({ code: "CMS_DRAFT_STALE" });
    expect((await read())[0]).toMatchObject({
      metaTitle: "Original search title",
      revision: 1,
    });
    const workingCopy = await project.run((tx) =>
      tx.cmsDraft.findFirstOrThrow({ where: { entryId: draft.entryId } }),
    );
    expect(workingCopy.seo).toEqual({
      seoTitle: "Updated SEO title",
      robots: { index: true, follow: true },
    });
    expect(updated.draftVersion).toBe(draft.draftVersion + 1);

    await project.run((tx) => requestPublication(tx, owner, draft.entryId, {}));
    const [latest] = await read();
    expect(latest).toMatchObject({
      url: current.url,
      revision: 2,
      metaTitle: "Updated SEO title",
      previousPublishedRevisionId: current.publishedRevisionId,
      previousUrl: current.url,
      previousPublishedAt: current.lastPublishedAt,
    });

    expect(
      await project.run((tx) =>
        readSeoContentFacts(tx, owner, websiteUrl + "unrelated/", {
          cmsSiteId: siteId,
        }),
      ),
    ).toEqual([]);
    expect(
      await project.run((tx) =>
        matchingSeoCmsSite(
          tx,
          { ...project.editor, moduleRoles: { cms: "none" } },
          websiteUrl,
          siteId,
        ),
      ),
    ).toBeNull();
  });
});
