import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  eligiblePassages,
  sourceExpiry,
  sourceIndexStatus,
  tracksFreshness,
  type SourceData,
} from "../../../../../packages/knowledge/src/index.ts";
import {
  languageCode,
  type Scope,
} from "../../../../../packages/schemas/src/index.ts";
import { authorize, PROJECT_OWN } from "../tenancy/permissions.ts";

export const sourceHealthPage = z
  .object({
    cursor: z.uuid().optional(),
    limit: z.number().int().min(1).max(20).default(10),
  })
  .strict();

export const duplicateCandidatePage = sourceHealthPage.extend({
  kind: z
    .enum([
      "identical_document",
      "identical_chunk",
      "normalized_document",
      "canonical_document",
    ])
    .default("identical_document"),
  language: languageCode.optional(),
});

type SourceDetails = {
  sourceId: string;
  conflicts: number;
  failedImports: number;
  languages: string[];
};

async function sourceDetails(tx: DbTx, scope: Scope, sourceIds: string[]) {
  if (!sourceIds.length) return new Map<string, SourceDetails>();
  const rows = await tx.$queryRaw<SourceDetails[]>(Prisma.sql`
    WITH sources AS MATERIALIZED (
      SELECT id, "workspaceId", "projectId", data FROM "Entity"
      WHERE "workspaceId" = ${scope.workspaceId}::uuid
        AND "projectId" = ${scope.projectId}::uuid AND kind = 'sources'
        AND id IN (${Prisma.join(sourceIds.map((id) => Prisma.sql`${id}::uuid`))})
    ), latest_imports AS (
      SELECT DISTINCT ON (s.id, r.data->>'url', r.data->>'language')
        s.id AS "sourceId", j.data->>'status' AS status
      FROM sources s
      JOIN "Entity" r ON r."workspaceId" = s."workspaceId" AND r."projectId" = s."projectId"
        AND r.kind = 'sync_requests' AND r.data->>'sourceId' = s.id::text
        AND r.data->>'expectedGeneration' = s.data->>'generation'
      JOIN "Entity" j ON j."workspaceId" = s."workspaceId" AND j."projectId" = s."projectId"
        AND j.kind = 'jobs' AND j.data->>'topic' = 'ingestion'
        AND j.data->>'resourceId' = r.id::text
      ORDER BY s.id, r.data->>'url', r.data->>'language', j."createdAt" DESC, j.id DESC
    ), import_failures AS (
      SELECT "sourceId", count(*)::int AS failed FROM latest_imports
      WHERE status IN ('failed', 'blocked_dependency') GROUP BY "sourceId"
    )
    SELECT s.id AS "sourceId", (
      SELECT count(*)::int FROM "Entity" f
      WHERE f."workspaceId" = s."workspaceId" AND f."projectId" = s."projectId" AND f.kind = 'facts'
        AND f.data->>'sourceId' = s.id::text AND f.data->>'status' = 'conflicting'
        AND f.data->>'sourceGeneration' = s.data->>'generation'
    ) AS conflicts,
    COALESCE(i.failed, 0) + GREATEST(
      CASE WHEN site.data->>'status' = 'failed' THEN 1 ELSE 0 END,
      CASE WHEN jsonb_typeof(site.data->'failed') = 'array' THEN jsonb_array_length(site.data->'failed') ELSE 0 END
    ) + COALESCE((bulk.data->>'failed')::int, 0) AS "failedImports",
    ARRAY(
      SELECT DISTINCT v.language FROM "KnowledgeDocument" d
      JOIN "DocumentVersion" v ON v."workspaceId" = d."workspaceId" AND v."projectId" = d."projectId"
        AND v."documentId" = d.id AND v.id = d."activeVersionId" AND v.state = 'active'
      WHERE d."workspaceId" = s."workspaceId" AND d."projectId" = s."projectId" AND d."sourceId" = s.id
        AND v."sourceGeneration"::text = s.data->>'generation'
      ORDER BY v.language
    ) AS languages
    FROM sources s
    LEFT JOIN import_failures i ON i."sourceId" = s.id
    LEFT JOIN "Entity" site ON site."workspaceId" = s."workspaceId" AND site."projectId" = s."projectId"
      AND site.kind = 'knowledge_site_runs' AND site.id::text = s.data#>>'{site,lastRunId}'
      AND site.data->>'sourceId' = s.id::text AND site.data->>'generation' = s.data->>'generation'
    LEFT JOIN "Entity" bulk ON bulk."workspaceId" = s."workspaceId" AND bulk."projectId" = s."projectId"
      AND bulk.kind = 'knowledge_imports' AND bulk.id::text = s.data->>'importId'
      AND bulk.data->>'sourceId' = s.id::text
  `);
  return new Map(rows.map((item) => [item.sourceId, item]));
}

/** Owner-facing inventory and health counts. Failed imports are counts only. */
export async function knowledgeSourceHealth(
  tx: DbTx,
  scope: Scope,
  args: z.infer<typeof sourceHealthPage>,
  at = new Date(),
) {
  authorize(scope, PROJECT_OWN);
  const rows = await tx.entity.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      kind: "sources",
      ...(args.cursor ? { id: { gt: args.cursor } } : {}),
    },
    select: { id: true, data: true },
    orderBy: { id: "asc" },
    take: args.limit + 1,
  });
  const page = rows.slice(0, args.limit);
  const sourceIds = page
    .filter((row) => (row.data as unknown as SourceData).status !== "revoked")
    .map((row) => row.id);
  const index = new Map(
    (await sourceIndexStatus(tx, scope, { at, sourceIds })).map((row) => [
      row.sourceId,
      row,
    ]),
  );
  const details = await sourceDetails(tx, scope, sourceIds);
  const items = page.map((row) => {
    const source = row.data as unknown as SourceData & {
      name?: string;
      lastSuccessfulSyncAt?: string;
    };
    const state = index.get(row.id);
    const counts = details.get(row.id);
    const tracks = tracksFreshness(source);
    const freshness = tracks
      ? sourceExpiry(source, at.valueOf()).state
      : "inactive";
    const chunks = state?.chunks ?? 0;
    const embeddedChunks = state?.embeddedChunks ?? 0;
    return {
      sourceId: row.id,
      name: (source.name ?? "").slice(0, 200),
      status: source.status,
      authority: source.authority,
      type: source.type ?? null,
      modelUse: source.modelUse === true,
      publicUse: source.publicUse === true,
      freshness,
      documents: state?.documents ?? 0,
      chunks,
      embeddedChunks,
      activeIndexGeneration: state?.activeIndexGeneration ?? null,
      candidateCoverage: state?.candidateCoverage ?? null,
      missingEmbeddings:
        tracks && source.modelUse && source.authority !== "generated"
          ? Math.max(0, chunks - embeddedChunks)
          : 0,
      searchMode: state?.searchMode ?? "none",
      blockers: state?.blockers ?? ["source_revoked"],
      conflicts: counts?.conflicts ?? 0,
      failedImports: counts?.failedImports ?? 0,
      languages: counts?.languages ?? [],
    };
  });
  return {
    items,
    nextCursor:
      rows.length > args.limit ? items[items.length - 1]!.sourceId : null,
  };
}

type CandidateSample = {
  sourceId: string;
  documentId: string;
  documentVersionId: string;
  version: number;
  language: string;
  chunkId?: string;
};
type Candidate = {
  id: string;
  occurrences: number;
  distinctDocuments: number;
  distinctContents: number;
  samples: CandidateSample[];
};

/** Uses the exact live MCP passage eligibility. Only aggregate counts and IDs leave the database. */
export async function knowledgeDuplicateCandidates(
  tx: DbTx,
  scope: Scope,
  args: z.infer<typeof duplicateCandidatePage>,
  at = new Date(),
) {
  authorize(scope, PROJECT_OWN);
  const language =
    args.language ??
    (
      await tx.project.findFirstOrThrow({
        where: { workspaceId: scope.workspaceId, id: scope.projectId },
        select: { language: true },
      })
    ).language;
  const eligible = eligiblePassages(scope, {
    at,
    language,
    purpose: "internal",
    forModel: true,
  });
  const commonColumns = Prisma.sql`
    d.id AS "documentId", d."sourceId", v.id AS "documentVersionId", v.version, v.language
  `;
  const exactBody = Prisma.sql`sha256(convert_to(v.text, 'UTF8'))`;
  const documentFingerprint = {
    identical_document: exactBody,
    normalized_document: Prisma.sql`sha256(convert_to(btrim(regexp_replace(normalize(v.text, NFC), '[[:space:]]+', ' ', 'g')), 'UTF8'))`,
    canonical_document: Prisma.sql`sha256(convert_to(nullif(d."canonicalUrl", ''), 'UTF8'))`,
  };
  const candidates =
    args.kind === "identical_chunk"
      ? Prisma.sql`SELECT c.id, c.id AS "chunkId", ${commonColumns},
        c."chunkHash" AS fingerprint, c."chunkHash" AS "contentFingerprint" ${eligible}`
      : Prisma.sql`SELECT v.id, NULL::uuid AS "chunkId", ${commonColumns},
        ${documentFingerprint[args.kind]} AS fingerprint, ${exactBody} AS "contentFingerprint"
      FROM (SELECT DISTINCT v.id ${eligible}) ids
      JOIN "DocumentVersion" v ON v.id = ids.id
        AND v."workspaceId" = ${scope.workspaceId}::uuid AND v."projectId" = ${scope.projectId}::uuid
      JOIN "KnowledgeDocument" d ON d.id = v."documentId"
        AND d."workspaceId" = v."workspaceId" AND d."projectId" = v."projectId"`;
  const rows = await tx.$queryRaw<Candidate[]>(Prisma.sql`
    WITH candidates AS (
      ${candidates}
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY fingerprint ORDER BY id) AS rank
      FROM candidates WHERE fingerprint IS NOT NULL
    ), groups AS (
      SELECT (min(id::text) FILTER (WHERE rank = 1))::uuid AS id, count(*)::int AS occurrences,
        count(DISTINCT "documentId")::int AS "distinctDocuments",
        count(DISTINCT "contentFingerprint")::int AS "distinctContents",
        jsonb_agg(jsonb_strip_nulls(jsonb_build_object('sourceId', "sourceId", 'documentId', "documentId",
          'documentVersionId', "documentVersionId", 'version', version, 'language', language, 'chunkId', "chunkId"))
          ORDER BY id) FILTER (WHERE rank <= 4) AS samples
      FROM ranked GROUP BY fingerprint
      HAVING count(*) > 1 ${
        args.kind === "normalized_document"
          ? Prisma.sql`AND count(DISTINCT "contentFingerprint") > 1`
          : Prisma.empty
      }
    )
    SELECT * FROM groups ${args.cursor ? Prisma.sql`WHERE id > ${args.cursor}::uuid` : Prisma.empty}
    ORDER BY id LIMIT ${args.limit + 1}
  `);
  const items = rows
    .slice(0, args.limit)
    .map((row) => ({ kind: args.kind, ...row }));
  return {
    language,
    items,
    nextCursor: rows.length > args.limit ? items[items.length - 1]!.id : null,
  };
}
