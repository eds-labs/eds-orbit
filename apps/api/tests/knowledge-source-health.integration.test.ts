import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authDb,
  closeDatabase,
  scoped,
  type DbTx,
  type Prisma,
} from "../../../packages/db/src/index.ts";
import {
  ingest,
  revokeSource,
  setSourceAudiences,
} from "../../../packages/knowledge/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import {
  duplicateCandidatePage,
  knowledgeDuplicateCandidates,
  knowledgeSourceHealth,
  sourceHealthPage,
} from "../src/platform/knowledge/source-health.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);

const run = <T>(scope: Scope, fn: (tx: DbTx) => Promise<T>) =>
  scoped(scope.workspaceId, scope.projectId, fn);

function source(scope: Scope, overrides: Record<string, unknown> = {}) {
  return run(scope, (tx) =>
    tx.entity
      .create({
        data: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          kind: "sources",
          data: {
            name: "Same synthetic source label",
            status: "active",
            type: "manual",
            generation: 1,
            modelUse: true,
            publicUse: false,
            authority: "official",
            maxAgeHours: 168,
            allowedOrigins: [],
            allowedPaths: [],
            ...overrides,
          } as Prisma.InputJsonObject,
        },
        select: { id: true },
      })
      .then(({ id }) => id),
  );
}

function add(
  scope: Scope,
  sourceId: string,
  externalId: string,
  text: string,
  opts: {
    canonicalUrl?: string;
    language?: string;
    validFrom?: string;
    validUntil?: string;
  } = {},
) {
  return run(scope, (tx) =>
    ingest(tx, scope, [], {
      sourceId,
      externalId,
      title: `Title ${externalId}`,
      text,
      mimeType: "text/plain",
      language: "de",
      ...opts,
    }),
  );
}

function duplicates(scope: Scope, fields: unknown = {}) {
  return run(scope, (tx) =>
    knowledgeDuplicateCandidates(
      tx,
      scope,
      duplicateCandidatePage.parse(fields),
    ),
  );
}

function health(scope: Scope, fields: unknown = {}) {
  return run(scope, (tx) =>
    knowledgeSourceHealth(tx, scope, sourceHealthPage.parse(fields)),
  );
}

async function project(workspaceId: string, userId: string): Promise<Scope> {
  const { id } = await authDb.project.create({
    data: {
      workspaceId,
      name: "Synthetic diagnostics",
      language: "de",
      contentLanguages: ["de", "en"],
    },
  });
  return { workspaceId, projectId: id, userId, role: "owner" };
}

const body = "Diesen synthetischen Dokumentinhalt gibt es in zwei Quellen.";
const normalized =
  "Diese synthetische Zeile enthält absichtlich unterschiedliche Wortabstände.";
const canonicalUrl = "https://example.invalid/a-private-document-path";

describe.skipIf(!enabled)("Knowledge source diagnostics", () => {
  const userId = randomUUID();
  const workspaces: string[] = [];
  let scope: Scope;
  let otherProject: Scope;
  let otherTenant: Scope;

  beforeAll(async () => {
    await authDb.user.create({
      data: {
        id: userId,
        name: "Diagnostic owner",
        email: `${userId}@example.invalid`,
      },
    });
    for (const name of ["Synthetic diagnostics", "Second synthetic tenant"]) {
      const workspace = await authDb.workspace.create({
        data: { name, members: { create: { userId, role: "owner" } } },
      });
      workspaces.push(workspace.id);
    }
    scope = await project(workspaces[0]!, userId);
    otherProject = await project(workspaces[0]!, userId);
    otherTenant = await project(workspaces[1]!, userId);
  });

  afterAll(async () => {
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({ where: { id: userId } });
    await closeDatabase();
  });

  it("reports exact, normalized and canonical groups without exposing document data", async () => {
    const left = await source(scope);
    const right = await source(scope, { publicUse: true });
    const first = await add(scope, left, "left", body, { canonicalUrl });
    const second = await add(scope, right, "right", body, {
      canonicalUrl: "https://example.invalid/another-private-path",
    });
    const replacement = await add(
      scope,
      left,
      "left-canonical",
      "Diese Version derselben kanonischen Seite enthält anderen Inhalt.",
      { canonicalUrl },
    );
    await add(scope, left, "normalized-left", normalized);
    await add(
      scope,
      right,
      "normalized-right",
      normalized.replace("Zeile enthält", "Zeile   enthält"),
    );
    const foreign = await source(otherTenant);
    const unrelated = await source(otherProject);
    await add(otherTenant, foreign, "foreign", body, { canonicalUrl });
    await add(otherProject, unrelated, "unrelated", body, { canonicalUrl });
    const english = await source(scope);
    await add(scope, english, "english", body, {
      language: "en",
      canonicalUrl,
    });
    const hidden = await source(scope, { modelUse: false });
    const scopedAudience = await source(scope, { audiences: ["support"] });
    const generated = await source(scope, { authority: "generated" });
    const paused = await source(scope);
    const replaced = await source(scope);
    const expired = await source(scope);
    const revoked = await source(scope);
    await add(scope, hidden, "hidden", body, { canonicalUrl });
    await add(scope, scopedAudience, "restricted-audience", body, {
      canonicalUrl,
    });
    await add(scope, generated, "generated", body, { canonicalUrl });
    await add(scope, paused, "paused", body, { canonicalUrl });
    await add(scope, expired, "expired", body, {
      canonicalUrl,
      validFrom: "2000-01-01T00:00:00.000Z",
      validUntil: "2001-01-01T00:00:00.000Z",
    });
    await add(scope, revoked, "revoked", body, { canonicalUrl });
    await run(scope, (tx) => revokeSource(tx, scope, [], revoked));
    await add(scope, replaced, "replaced", body, { canonicalUrl });
    await add(
      scope,
      replaced,
      "replaced",
      "Der zuvor parallele Text wurde durch diesen Inhalt ersetzt.",
      { canonicalUrl: "https://example.invalid/replacement" },
    );
    await run(scope, async (tx) => {
      const pausedRow = await tx.entity.findFirstOrThrow({
        where: { id: paused, projectId: scope.projectId },
      });
      await tx.entity.update({
        where: { id: paused },
        data: { data: { ...(pausedRow.data as object), status: "paused" } },
      });
    });

    const exact = await duplicates(scope);
    expect(exact).toMatchObject({
      language: "de",
      nextCursor: null,
      items: [
        {
          kind: "identical_document",
          occurrences: 2,
          distinctDocuments: 2,
          distinctContents: 1,
        },
      ],
    });
    expect(
      exact.items[0]!.samples.map((sample) => sample.documentVersionId),
    ).toEqual(expect.arrayContaining([first.versionId, second.versionId]));
    const chunks = await duplicates(scope, { kind: "identical_chunk" });
    expect(chunks.items).toMatchObject([
      {
        kind: "identical_chunk",
        occurrences: 2,
        distinctDocuments: 2,
        distinctContents: 1,
      },
    ]);
    expect(
      chunks.items[0]!.samples.every((sample) => Boolean(sample.chunkId)),
    ).toBe(true);
    const normalizedGroups = await duplicates(scope, {
      kind: "normalized_document",
    });
    expect(normalizedGroups.items).toMatchObject([
      { kind: "normalized_document", occurrences: 2, distinctContents: 2 },
    ]);
    const canonical = await duplicates(scope, { kind: "canonical_document" });
    expect(canonical.items).toMatchObject([
      { kind: "canonical_document", occurrences: 2, distinctContents: 2 },
    ]);
    expect(
      canonical.items[0]!.samples.map((sample) => sample.documentVersionId),
    ).toEqual(expect.arrayContaining([first.versionId, replacement.versionId]));
    expect((await duplicates(scope, { language: "en" })).items).toEqual([]);
    const serialized = JSON.stringify([
      exact,
      chunks,
      canonical,
      normalizedGroups,
    ]);
    for (const secret of [
      body,
      normalized,
      canonicalUrl,
      foreign,
      unrelated,
      hidden,
      scopedAudience,
      english,
      generated,
      paused,
      replaced,
      expired,
      revoked,
      "fingerprint",
      "Title",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    await expect(
      duplicates({ ...scope, role: "viewer" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Audience changes do not change the document generation. The diagnostic
    // must recheck the current rights rather than trust the matching hashes.
    await run(scope, (tx) =>
      setSourceAudiences(tx, scope, [], right, ["support"]),
    );
    expect((await duplicates(scope)).items).toEqual([]);
    expect(
      (await duplicates(scope, { kind: "identical_chunk" })).items,
    ).toEqual([]);
  });

  it("paginates groups by an eligible representative and limits provenance samples", async () => {
    const separate = await project(scope.workspaceId, userId);
    const id = await source(separate);
    for (let occurrence = 0; occurrence < 6; occurrence++) {
      await add(
        separate,
        id,
        `same-${occurrence}`,
        "Das ist eine synthetische Kopie.",
      );
    }
    for (let occurrence = 0; occurrence < 2; occurrence++) {
      await add(
        separate,
        id,
        `another-${occurrence}`,
        "Das ist eine zweite synthetische Kopie.",
      );
    }
    const first = await duplicates(separate, { limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBe(first.items[0]!.id);
    const second = await duplicates(separate, {
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(second.items[0]!.id).not.toBe(first.items[0]!.id);
    expect(
      [first.items[0]!, second.items[0]!].find((item) => item.occurrences === 6)
        ?.samples,
    ).toHaveLength(4);
  });

  it("reports health, conflict counts and URL failures through their native sync request", async () => {
    const separate = await project(scope.workspaceId, userId);
    const ready = await source(separate);
    const empty = await source(separate, {
      type: "verified_facts",
      modelUse: false,
      publicUse: false,
    });
    const site = await source(separate, { type: "website" });
    const bulk = await source(separate, { type: "file" });
    await add(separate, ready, "single", body);
    await run(separate, async (tx) => {
      const addEntity = (
        kind: string,
        data: Prisma.InputJsonObject,
        createdAt = new Date(),
      ) =>
        tx.entity.create({
          data: {
            workspaceId: separate.workspaceId,
            projectId: separate.projectId,
            kind,
            data,
            createdAt,
          },
        });
      const siteRun = await addEntity("knowledge_site_runs", {
        sourceId: site,
        generation: 1,
        status: "failed",
        failed: [
          { url: canonicalUrl },
          { url: "https://example.invalid/another-private-path" },
        ],
      });
      const bulkRun = await addEntity("knowledge_imports", {
        sourceId: bulk,
        status: "partial",
        failed: 3,
        failures: [{ item: "private-filename", code: "private-error" }],
      });
      for (const [sourceId, fields] of [
        [site, { site: { lastRunId: siteRun.id } }],
        [bulk, { importId: bulkRun.id }],
      ] as const) {
        const row = await tx.entity.findFirstOrThrow({
          where: { id: sourceId, projectId: separate.projectId },
        });
        await tx.entity.update({
          where: { id: sourceId },
          data: { data: { ...(row.data as object), ...fields } },
        });
      }
      await addEntity("facts", {
        sourceId: empty,
        sourceGeneration: 1,
        status: "conflicting",
        value: "private-fact-value",
      });
      const request = await addEntity("sync_requests", {
        sourceId: ready,
        expectedGeneration: 1,
        url: canonicalUrl,
        language: "de",
      });
      await addEntity("jobs", {
        topic: "ingestion",
        resourceId: request.id,
        status: "failed",
        error: "private-provider-error",
      });
      const previouslyFailed = await addEntity("sync_requests", {
        sourceId: ready,
        expectedGeneration: 1,
        url: "https://example.invalid/recovered",
        language: "de",
      });
      await addEntity(
        "jobs",
        {
          topic: "ingestion",
          resourceId: previouslyFailed.id,
          status: "failed",
        },
        new Date("2026-01-01"),
      );
      await addEntity(
        "jobs",
        {
          topic: "ingestion",
          resourceId: previouslyFailed.id,
          status: "succeeded",
        },
        new Date("2026-01-02"),
      );
    });
    const found = await health(separate);
    expect(found.items).toHaveLength(4);
    expect(
      found.items.find(({ sourceId }) => sourceId === site)?.failedImports,
    ).toBe(2);
    expect(
      found.items.find(({ sourceId }) => sourceId === bulk)?.failedImports,
    ).toBe(3);
    expect(
      found.items.find(({ sourceId }) => sourceId === ready),
    ).toMatchObject({
      documents: 1,
      chunks: 1,
      missingEmbeddings: 1,
      searchMode: "lexical",
      languages: ["de"],
      failedImports: 1,
      conflicts: 0,
    });
    expect(
      found.items.find(({ sourceId }) => sourceId === empty),
    ).toMatchObject({
      documents: 0,
      freshness: "manual",
      blockers: ["model_use_forbidden", "no_documents"],
      conflicts: 1,
      missingEmbeddings: 0,
      searchMode: "none",
    });
    const serialized = JSON.stringify(found);
    for (const secret of [
      "private-provider-error",
      "private-fact-value",
      "private-filename",
      "private-error",
      canonicalUrl,
      body,
    ])
      expect(serialized).not.toContain(secret);
    const first = await health(separate, { limit: 2 });
    const second = await health(separate, {
      limit: 2,
      cursor: first.nextCursor,
    });
    expect([...first.items, ...second.items]).toEqual(found.items);
    expect(second.nextCursor).toBeNull();
    await expect(health({ ...separate, role: "editor" })).rejects.toMatchObject(
      { code: "FORBIDDEN" },
    );
  });
});
