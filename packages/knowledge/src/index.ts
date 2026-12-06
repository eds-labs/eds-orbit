import { Prisma, type DbTx } from "@orbit/db";
import { randomUUID } from "node:crypto";
import {
  chunkText,
  diverseContext,
  hash,
  normalizeText,
  overlap,
  rrf,
  servesConsumer,
  tokenEstimate,
  validAt,
  validateVector,
} from "./algorithms.js";
import {
  ALL_AUDIENCES,
  EMBEDDING_PROFILE,
  KnowledgeError,
  LIMITS,
  RETRIEVER_VERSION,
  type EvidenceData,
  type EvidenceFact,
  type EvidenceItem,
  type FactData,
  type FactInput,
  type ImpactHandler,
  type IngestInput,
  type KnowledgeImpact,
  type RetrieveInput,
  type Scope,
  type SourceData,
} from "./types.js";
export * from "./types.js";
export * from "./algorithms.js";
export * from "./safe-fetch.js";
export * from "./credentials.js";
export * from "./extract.js";
export * from "./indexes.js";
export * from "./freshness.js";
import {
  getActiveIndex,
  assertActiveEmbeddingProfile,
  evidenceOriginEvaluated,
} from "./indexes.js";
const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const where = (s: Scope) => ({
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
export function sourceData(value: unknown): SourceData {
  const d = value as SourceData;
  if (
    !d ||
    d.status !== "active" ||
    !Number.isInteger(d.generation) ||
    d.generation < 1
  )
    throw new KnowledgeError("SOURCE_UNAVAILABLE");
  if (
    !["official", "website", "research", "generated"].includes(d.authority) ||
    !Number.isFinite(d.maxAgeHours) ||
    d.maxAgeHours <= 0
  )
    throw new KnowledgeError("INVALID_SOURCE_POLICY");
  return d;
}
async function getSource(tx: DbTx, s: Scope, id: string) {
  const source = await tx.entity.findFirst({
    where: { ...where(s), id, kind: "sources" },
  });
  if (!source) throw new KnowledgeError("SOURCE_UNAVAILABLE");
  return { source, data: sourceData(source.data) };
}
async function revise(tx: DbTx, s: Scope, id: string, data: unknown) {
  const old = await tx.entity.findFirst({ where: { ...where(s), id } });
  if (!old) throw new KnowledgeError("NOT_FOUND");
  await tx.entityVersion.createMany({
    data: [
      {
        ...where(s),
        entityId: id,
        version: old.version,
        data: old.data as Prisma.InputJsonValue,
      },
    ],
    skipDuplicates: true,
  });
  return tx.entity.update({
    where: { id },
    data: { version: { increment: 1 }, data: json(data) },
  });
}
async function audit(
  tx: DbTx,
  s: Scope,
  action: string,
  id: string,
  metadata: unknown = {},
) {
  await tx.auditEvent.create({
    data: {
      ...where(s),
      actorId: s.userId,
      action,
      resourceId: id,
      metadata: json(metadata),
    },
  });
}
/**
 * Invalidates the evidence that depends on a source or fact, then lets every
 * impact handler invalidate its own dependent records in the same
 * transaction. Handlers run even when no evidence was affected: records can
 * reference the source directly. `contentIds` keeps its historic name in the
 * result; it is the union of what the handlers report. With `documentVersion`
 * only evidence citing that version counts (null: no version, so nothing).
 */
async function invalidate(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  sourceId: string,
  reason: string,
  factId?: string,
  purge = false,
  documentVersion?: { id: string | null },
) {
  const evidence = await tx.entity.findMany({
    where: { ...where(s), kind: "evidence" },
  });
  const evidenceIds = new Set<string>();
  for (const e of evidence) {
    const d = e.data as unknown as EvidenceData;
    const affected = documentVersion
      ? d.items?.some((i) => i.documentVersionId === documentVersion.id)
      : d.items?.some((i) => i.sourceId === sourceId) ||
        d.facts?.some((f) =>
          factId ? f.id === factId : f.sourceId === sourceId,
        );
    if (affected) {
      evidenceIds.add(e.id);
      // Repeated runs for one source must not rewrite evidence that already
      // carries this reason; purging still rewrites.
      if (!purge && d.status === "invalidated" && d.gaps?.includes(reason))
        continue;
      await revise(tx, s, e.id, {
        ...d,
        status: "invalidated",
        gaps: [...new Set([...(d.gaps ?? []), reason])],
        ...(purge
          ? { items: [], facts: [], query: "[removed with source]" }
          : {}),
      });
      if (purge)
        await tx.entityVersion.deleteMany({
          where: { ...where(s), entityId: e.id },
        });
    }
  }
  const impact: KnowledgeImpact = {
    sourceId,
    reason,
    ...(factId ? { factId } : {}),
    purge,
    evidenceIds: [...evidenceIds],
    ...(documentVersion ? { documentScoped: true as const } : {}),
  };
  const contentIds = new Set<string>();
  for (const handle of handlers) {
    const result = await handle(tx, s, impact);
    for (const id of result?.contentIds ?? []) contentIds.add(id);
  }
  return { evidenceIds: [...evidenceIds], contentIds: [...contentIds] };
}
export async function ingest(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  input: IngestInput,
) {
  const { data: source } = await getSource(tx, s, input.sourceId);
  const expected = input.expectedGeneration ?? source.generation;
  if (expected !== source.generation)
    throw new KnowledgeError("STALE_SOURCE_GENERATION");
  if (input.embeddings && !source.modelUse)
    throw new KnowledgeError("MODEL_USE_FORBIDDEN");
  const embeddingIndex = input.embeddings
    ? await assertActiveEmbeddingProfile(
        tx,
        s,
        input.profile ?? EMBEDDING_PROFILE,
      )
    : null;
  if (input.profile && input.profile !== EMBEDDING_PROFILE && !input.embeddings)
    throw new KnowledgeError("UNSUPPORTED_EMBEDDING_PROFILE");
  const text = normalizeText(input.text),
    chunks = chunkText(text),
    contentHash = hash(
      JSON.stringify({
        text,
        title: input.title,
        language: input.language,
        mimeType: input.mimeType,
        validFrom: input.validFrom ?? null,
        validUntil: input.validUntil ?? null,
        canonicalUrl: input.canonicalUrl ?? null,
        sourceUpdatedAt: input.sourceUpdatedAt ?? null,
        chunkingVersion: "structure-v1",
      }),
    );
  const now = new Date();
  const tombstones = await tx.entity.findMany({
    where: { ...where(s), kind: "revocations" },
  });
  if (
    tombstones.some((t) => {
      const d = t.data as Record<string, unknown>;
      return d.sourceId === input.sourceId && d.externalId === input.externalId;
    })
  )
    throw new KnowledgeError("DOCUMENT_REVOKED");
  if (
    (input.validFrom && !Number.isFinite(Date.parse(input.validFrom))) ||
    (input.validUntil && !Number.isFinite(Date.parse(input.validUntil))) ||
    (input.sourceUpdatedAt &&
      !Number.isFinite(Date.parse(input.sourceUpdatedAt)))
  )
    throw new KnowledgeError("INVALID_VALIDITY");
  if (
    input.validUntil &&
    new Date(input.validUntil) <= new Date(input.validFrom ?? now)
  )
    throw new KnowledgeError("INVALID_VALIDITY");
  if (input.embeddings) {
    if (input.embeddings.length !== chunks.length)
      throw new KnowledgeError("INCOMPLETE_EMBEDDINGS");
    input.embeddings.forEach((v) =>
      validateVector(v, embeddingIndex!.dimensions),
    );
  }
  let doc = await tx.knowledgeDocument.findUnique({
    where: {
      workspaceId_projectId_sourceId_externalId: {
        ...where(s),
        sourceId: input.sourceId,
        externalId: input.externalId,
      },
    },
  });
  if (doc?.activeVersionId) {
    const active = await tx.documentVersion.findFirst({
      where: { ...where(s), id: doc.activeVersionId },
    });
    if (
      active?.contentHash === contentHash &&
      active.sourceGeneration === expected
    ) {
      await tx.documentVersion.update({
        where: { id: active.id },
        data: { fetchedAt: now },
      });
      const sourceRow = await tx.entity.findFirstOrThrow({
        where: { id: input.sourceId, ...where(s) },
      });
      await tx.entity.update({
        where: { id: sourceRow.id },
        data: {
          data: json({
            ...(sourceRow.data as object),
            lastSuccessfulSyncAt: now.toISOString(),
          }),
        },
      });
      return {
        documentId: doc.id,
        versionId: active.id,
        unchanged: true,
        chunks: await tx.knowledgeChunk.count({
          where: { ...where(s), documentVersionId: active.id },
        }),
        embedded: await tx.chunkEmbedding.count({
          where: { ...where(s), chunk: { documentVersionId: active.id } },
        }),
      };
    }
  }
  if (!doc)
    doc = await tx.knowledgeDocument.create({
      data: {
        ...where(s),
        sourceId: input.sourceId,
        externalId: input.externalId,
        canonicalUrl: input.canonicalUrl,
      },
    });
  const last = await tx.documentVersion.aggregate({
    where: { ...where(s), documentId: doc.id },
    _max: { version: true },
  });
  const version = await tx.documentVersion.create({
    data: {
      ...where(s),
      documentId: doc.id,
      version: (last._max.version ?? 0) + 1,
      title: input.title,
      language: input.language,
      contentHash,
      text,
      mimeType: input.mimeType,
      extractorVersion:
        input.mimeType === "application/pdf"
          ? "pdfjs-6-process-v1"
          : input.mimeType ===
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            ? "mammoth-1-v1"
            : "safe-text-v1",
      sourceGeneration: expected,
      sourceUpdatedAt: input.sourceUpdatedAt
        ? new Date(input.sourceUpdatedAt)
        : null,
      validFrom: input.validFrom ? new Date(input.validFrom) : now,
      validUntil: input.validUntil ? new Date(input.validUntil) : null,
      state: "prepared",
    },
  });
  for (const c of chunks) {
    const chunk = await tx.knowledgeChunk.create({
      data: {
        ...where(s),
        documentVersionId: version.id,
        ...c,
        heading: c.heading ? input.title + " — " + c.heading : input.title,
        language: input.language,
      },
    });
    if (input.embeddings) {
      const vector = validateVector(
        input.embeddings[c.position]!,
        embeddingIndex!.dimensions,
      );
      await tx.$executeRaw`INSERT INTO "ChunkEmbedding" ("id","workspaceId","projectId","chunkId","profile","model","dimensions","indexGeneration","vector") VALUES (${randomUUID()}::uuid,${s.workspaceId}::uuid,${s.projectId}::uuid,${chunk.id}::uuid,${embeddingIndex!.profile},${embeddingIndex!.model},${embeddingIndex!.dimensions},${embeddingIndex!.generation},${vector}::vector)`;
    }
  }
  // Caller holds the project transaction lock; stale external jobs must carry expectedGeneration.
  const checked = await getSource(tx, s, input.sourceId);
  if (checked.data.generation !== expected)
    throw new KnowledgeError("STALE_SOURCE_GENERATION");
  if (doc.activeVersionId) {
    await tx.documentVersion.update({
      where: { id: doc.activeVersionId },
      data: { state: "superseded" },
    });
    const dependentFacts = input.documentScoped
      ? []
      : await tx.entity.findMany({
          where: { ...where(s), kind: "facts" },
        });
    for (const fact of dependentFacts) {
      const fd = fact.data as unknown as FactData;
      if (fd.sourceId === input.sourceId && fd.status === "verified")
        await revise(tx, s, fact.id, {
          ...fd,
          status: "candidate",
          reviewReason: "source_changed",
        });
    }
  }
  await tx.documentVersion.update({
    where: { id: version.id },
    data: { state: "active" },
  });
  await tx.knowledgeDocument.update({
    where: { id: doc.id },
    data: {
      activeVersionId: version.id,
      canonicalUrl: input.canonicalUrl ?? doc.canonicalUrl,
    },
  });
  const impact = await invalidate(
    tx,
    s,
    handlers,
    input.sourceId,
    "source_changed",
    undefined,
    false,
    input.documentScoped ? { id: doc.activeVersionId } : undefined,
  );
  await tx.entity.update({
    where: { id: input.sourceId },
    data: {
      data: json({
        ...(checked.source.data as object),
        lastSuccessfulSyncAt: now.toISOString(),
      }),
    },
  });
  await audit(tx, s, "knowledge.ingested", doc.id, {
    versionId: version.id,
    chunks: chunks.length,
    embedded: Boolean(input.embeddings),
  });
  return {
    documentId: doc.id,
    versionId: version.id,
    unchanged: false,
    chunks: chunks.length,
    embedded: input.embeddings ? chunks.length : 0,
    impact,
  };
}
export async function setFact(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  input: FactInput,
) {
  const { data: source } = await getSource(tx, s, input.sourceId);
  if (source.authority === "generated")
    throw new KnowledgeError("GENERATED_CONTENT_NOT_AUTHORITY");
  if (
    !input.key ||
    !input.value ||
    !Number.isFinite(Date.parse(input.validFrom)) ||
    (input.validUntil &&
      new Date(input.validUntil) <= new Date(input.validFrom))
  )
    throw new KnowledgeError("INVALID_FACT");
  if (input.validUntil && !Number.isFinite(Date.parse(input.validUntil)))
    throw new KnowledgeError("INVALID_FACT");
  if (input.valueType === "decimal" && !/^-?\d+(\.\d+)?$/.test(input.value))
    throw new KnowledgeError("INVALID_DECIMAL");
  if (input.valueType === "decimal" && !input.currency && !input.unit)
    throw new KnowledgeError("FACT_UNIT_REQUIRED");
  if (
    input.valueType === "date" &&
    (!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(input.value) ||
      !Number.isFinite(Date.parse(input.value)))
  )
    throw new KnowledgeError("INVALID_FACT_DATE");
  if (
    input.valueType === "status" &&
    !["available", "beta", "planned", "discontinued"].includes(input.value)
  )
    throw new KnowledgeError("INVALID_PRODUCT_STATUS");
  if (input.currency && !/^[A-Z]{3}$/.test(input.currency))
    throw new KnowledgeError("INVALID_CURRENCY");
  if (
    (input.publicUse && !source.publicUse) ||
    (input.modelUse && !source.modelUse)
  )
    throw new KnowledgeError("FACT_RIGHTS_EXCEED_SOURCE");
  const all = await tx.entity.findMany({
    where: { ...where(s), kind: "facts" },
  });
  const peers = all.filter((f) => {
    const d = f.data as unknown as FactData;
    return (
      f.id !== input.id &&
      d.key === input.key &&
      d.language === input.language &&
      (d.market ?? "global") === (input.market ?? "global") &&
      ["verified", "conflicting"].includes(d.status) &&
      overlap(d, input)
    );
  });
  const replacing = new Set(input.resolveConflictIds ?? []);
  if (input.resolveConflictIds !== undefined) {
    if (
      input.status !== "verified" ||
      replacing.size === 0 ||
      replacing.size > 50 ||
      replacing.size !== input.resolveConflictIds.length ||
      replacing.size !== peers.length ||
      !peers.every((f) => replacing.has(f.id)) ||
      (input.supersedesId && !replacing.has(input.supersedesId))
    )
      throw new KnowledgeError("INCOMPLETE_CONFLICT_RESOLUTION");
  }
  if (input.supersedesId) replacing.add(input.supersedesId);
  const conflicts = peers.filter(
    (f) =>
      !replacing.has(f.id) &&
      (f.data as unknown as FactData).value !== input.value,
  );
  for (const id of replacing) {
    const old = all.find((f) => f.id === id);
    if (!old) throw new KnowledgeError("FACT_NOT_FOUND");
    const prior = old.data as unknown as FactData;
    if (
      old.id === input.id ||
      old.id === input.id ||
      prior.key !== input.key ||
      prior.language !== input.language ||
      (prior.market ?? "global") !== (input.market ?? "global")
    )
      throw new KnowledgeError("INVALID_SUPERSESSION");
    await revise(tx, s, old.id, { ...prior, status: "superseded" });
    await invalidate(
      tx,
      s,
      handlers,
      prior.sourceId,
      "fact_superseded",
      old.id,
    );
  }
  const data = {
    ...input,
    status: conflicts.length ? "conflicting" : input.status,
    verifiedAt: input.status === "verified" ? new Date().toISOString() : null,
    verifiedBy: input.status === "verified" ? s.userId : null,
    recordedAt: new Date().toISOString(),
    sourceGeneration: source.generation,
  };
  for (const old of conflicts) {
    await revise(tx, s, old.id, {
      ...(old.data as object),
      status: "conflicting",
    });
    await invalidate(
      tx,
      s,
      handlers,
      (old.data as unknown as FactData).sourceId,
      "fact_conflict",
      old.id,
    );
  }
  if (input.id && !all.some((f) => f.id === input.id))
    throw new KnowledgeError("FACT_NOT_FOUND");
  const fact = input.id
    ? await revise(tx, s, input.id, data)
    : await tx.entity.create({
        data: { ...where(s), kind: "facts", data: json(data) },
      });
  await invalidate(tx, s, handlers, input.sourceId, "fact_changed", fact.id);
  await audit(tx, s, "fact.versioned", fact.id, {
    version: fact.version,
    status: data.status,
  });
  return fact;
}
/**
 * What a passage must satisfy to be retrieved: the moment, the content
 * language, the purpose, whether it goes to an external model, the
 * consumer module (WP3.5) and an optional mandatory source set.
 */
export type PassageRules = {
  at: Date;
  language: string;
  purpose: RetrieveInput["purpose"];
  forModel: boolean;
  consumer?: string;
  sourceIds?: readonly string[];
};
/**
 * The one eligibility rule for passages, as the `FROM … WHERE …` of a query
 * over chunks `c`, versions `v`, documents `d` and sources `s`: an active
 * source of an allowed authority whose rights fit the purpose and the model
 * use, open to the consumer, the document's active version of the source's
 * current generation, valid and fresh at `at`, in the language. `retrieve`
 * and `eligiblePassage` both use it, so a fetch by id can never return what
 * retrieval could not.
 */
export function eligiblePassages(s: Scope, rules: PassageRules) {
  const { at, language, purpose, forModel, consumer, sourceIds } = rules;
  const sourceFilter = sourceIds?.length
    ? Prisma.sql`AND s.id IN (${Prisma.join(sourceIds.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  // Mirrors servesConsumer: absent (or null) audiences serve every caller.
  const audienceFilter = Prisma.sql`AND (COALESCE(s.data->'audiences','null'::jsonb)='null'::jsonb OR (jsonb_typeof(s.data->'audiences')='array' AND (s.data->'audiences' @> '["all"]'::jsonb OR (${consumer !== undefined} AND s.data->'audiences' @> jsonb_build_array(${consumer ?? ""}::text)))))`;
  return Prisma.sql`FROM "KnowledgeChunk" c JOIN "DocumentVersion" v ON v.id=c."documentVersionId" AND v."workspaceId"=c."workspaceId" AND v."projectId"=c."projectId" JOIN "KnowledgeDocument" d ON d.id=v."documentId" AND d."workspaceId"=v."workspaceId" AND d."projectId"=v."projectId" JOIN "Entity" s ON s.id=d."sourceId" AND s."workspaceId"=d."workspaceId" AND s."projectId"=d."projectId" WHERE c."workspaceId"=${s.workspaceId}::uuid AND c."projectId"=${s.projectId}::uuid ${sourceFilter} AND s.kind='sources' AND s.data->>'status'='active' AND s.data->>'authority' IN ('official','website','research') AND v.state='active' AND d."activeVersionId"=v.id AND v."sourceGeneration"=(s.data->>'generation')::int AND v."validFrom"<=${at} AND (v."validUntil" IS NULL OR v."validUntil">${at}) AND v."fetchedAt"+((s.data->>'maxAgeHours')::double precision*interval '1 hour')>${at} AND c.language=${language} AND (${purpose !== "public"} OR (s.data->>'publicUse'='true' AND (s.data->>'embargoUntil' IS NULL OR (s.data->>'embargoUntil')::timestamptz<=${at}))) AND (${!forModel} OR s.data->>'modelUse'='true') ${audienceFilter}`;
}
export type EligiblePassage = {
  chunkId: string;
  documentVersionId: string;
  sourceId: string;
  title: string;
  /** The start of the document version's text, at most `maxTextChars` characters. */
  text: string;
  /** The UTF-8 length of the whole version text. */
  textBytes: number;
  canonicalUrl: string | null;
  fetchedAt: Date;
};
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
/**
 * One chunk by id with its document version, only when it passes
 * `eligiblePassages` under `rules` (exactly what `retrieve` could return);
 * null for an unknown, malformed or ineligible id alike.
 */
export async function eligiblePassage(
  tx: DbTx,
  s: Scope,
  chunkId: string,
  rules: PassageRules,
  maxTextChars: number,
): Promise<EligiblePassage | null> {
  if (!UUID.test(chunkId)) return null;
  if (!Number.isSafeInteger(maxTextChars) || maxTextChars < 1)
    throw new KnowledgeError("INVALID_TEXT_LIMIT");
  const rows = await tx.$queryRaw<
    Array<Omit<EligiblePassage, "textBytes"> & { textBytes: number | bigint }>
  >(
    Prisma.sql`SELECT c.id AS "chunkId",c."documentVersionId",d."sourceId",v.title,left(v.text,${maxTextChars}::int) AS text,octet_length(v.text) AS "textBytes",d."canonicalUrl",v."fetchedAt" ${eligiblePassages(s, rules)} AND c.id=${chunkId}::uuid LIMIT 1`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    textBytes: Number(row.textBytes),
    canonicalUrl: safeCitation(row.canonicalUrl),
  };
}
type Candidate = {
  id: string;
  documentVersionId: string;
  sourceId: string;
  sourceGeneration: number;
  authority: string;
  title: string;
  text: string;
  heading: string;
  anchor: string;
  canonicalUrl: string | null;
  chunkHash: string;
  fetchedAt: Date;
  validUntil: Date | null;
  publicUse: boolean;
  modelUse: boolean;
  rank: number;
};
const passageCandidateColumns = Prisma.sql`c.id,c."documentVersionId",d."sourceId",v."sourceGeneration",s.data->>'authority' AS authority,v.title,c.text,c.heading,c.anchor,d."canonicalUrl",c."chunkHash",v."fetchedAt",v."validUntil",(s.data->>'publicUse'='true') AS "publicUse",(s.data->>'modelUse'='true') AS "modelUse"`;

async function lexicalCandidates(
  tx: DbTx,
  s: Scope,
  query: string,
  language: string,
  eligible: Prisma.Sql,
) {
  const config = language === "de" ? "german" : "english";
  // Passages with every query term rank first (the strict query, as
  // before); passages with only some of them follow by cover density (the
  // loose query: the same terms and phrases joined by OR), so a question in
  // natural language still finds the passages that answer it. A query with
  // an excluded term ("-word") stays strict: OR would turn the exclusion
  // into a match of nearly everything.
  const strict = Prisma.sql`websearch_to_tsquery(${config}::regconfig,${query})`;
  const loose = Prisma.sql`(CASE WHEN strpos(${strict}::text,'!')>0 THEN ${strict} ELSE replace(${strict}::text,' & ',' | ')::tsquery END)`;
  // Partial matches rank by how much of the query they cover, each term
  // weighted by its rarity among the project's chunks (inverse document
  // frequency): a passage with the rare words of a question outranks an
  // overview that repeats a word found in nearly every passage, such as the
  // product name.
  const terms = Prisma.sql`WITH ql AS (SELECT DISTINCT l FROM unnest(tsvector_to_array(to_tsvector(${config}::regconfig,${query}))) AS l), qn AS (SELECT count(*)::float AS n FROM "KnowledgeChunk" k WHERE k."workspaceId"=${s.workspaceId}::uuid AND k."projectId"=${s.projectId}::uuid), qw AS (SELECT ql.l, ln(1+(SELECT n FROM qn)/(1+(SELECT count(*) FROM "KnowledgeChunk" k WHERE k."workspaceId"=${s.workspaceId}::uuid AND k."projectId"=${s.projectId}::uuid AND k."searchVector" @@ quote_literal(ql.l)::tsquery))) AS w FROM ql), qt AS (SELECT sum(w) AS w FROM qw)`;
  const coverage = Prisma.sql`COALESCE((SELECT sum(qw.w) FROM qw WHERE c."searchVector" @@ quote_literal(qw.l)::tsquery)/NULLIF((SELECT w FROM qt),0),0)`;
  return tx.$queryRaw<Candidate[]>(
    Prisma.sql`${terms} SELECT ${passageCandidateColumns},(CASE WHEN c."searchVector" @@ ${strict} THEN 1 ELSE 0 END)+${coverage}+0.1*ts_rank_cd(c."searchVector",${loose})+ts_rank_cd(c."identifierVector",websearch_to_tsquery('simple',${query})) AS rank ${eligible} AND (c."searchVector" @@ ${strict} OR c."searchVector" @@ ${loose} OR c."identifierVector" @@ websearch_to_tsquery('simple',${query}) OR position(lower(${query}) in lower(c.text))>0) ORDER BY CASE s.data->>'authority' WHEN 'official' THEN 0 WHEN 'website' THEN 1 ELSE 2 END,rank DESC,c.id LIMIT ${LIMITS.candidates}`,
  );
}

/** Inspect the current lexical candidate branch without persisting an evidence pack. */
export async function traceLexicalCandidates(
  tx: DbTx,
  s: Scope,
  input: Pick<RetrieveInput, "query" | "language" | "purpose"> & { limit?: number },
) {
  if (!input.query.trim() || input.query.length > 2000)
    throw new KnowledgeError("INVALID_QUERY");
  if (input.purpose !== "public" && input.purpose !== "internal")
    throw new KnowledgeError("INVALID_RETRIEVAL_PURPOSE");
  const limit = input.limit ?? LIMITS.topK;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10)
    throw new KnowledgeError("INVALID_RESULT_LIMIT");
  const language = input.language ?? "en";
  const eligible = eligiblePassages(s, {
    at: new Date(),
    language,
    purpose: input.purpose,
    forModel: true,
  });
  const candidates = await lexicalCandidates(
    tx,
    s,
    input.query,
    language,
    eligible,
  );
  // Raw scores depend on inverse-document frequency across the whole project,
  // including candidates that source rights and audiences prevented us from exposing.
  return {
    mode: "lexical" as const,
    language,
    purpose: input.purpose,
    candidates: candidates.slice(0, limit).map((candidate, position) => ({
      chunkId: candidate.id,
      documentVersionId: candidate.documentVersionId,
      sourceId: candidate.sourceId,
      authority: candidate.authority,
      lexicalPosition: position + 1,
    })),
  };
}
export async function retrieve(tx: DbTx, s: Scope, input: RetrieveInput) {
  const start = performance.now(),
    at = new Date(input.at ?? Date.now());
  if (
    !Number.isFinite(at.getTime()) ||
    !input.query.trim() ||
    input.query.length > 2000
  )
    throw new KnowledgeError("INVALID_QUERY");
  const activeIndex =
    input.queryVector || input.profile
      ? await assertActiveEmbeddingProfile(
          tx,
          s,
          input.profile ?? EMBEDDING_PROFILE,
        )
      : await getActiveIndex(tx, s);
  const language = input.language ?? "en",
    profile = activeIndex.profile;
  const forModel = input.forModel ?? false;
  const sources = await tx.entity.findMany({
    where: { ...where(s), kind: "sources" },
  });
  const allowed = new Map<string, SourceData>();
  const excluded: EvidenceData["excluded"] = [];
  for (const source of sources) {
    if (input.sourceIds?.length && !input.sourceIds.includes(source.id))
      continue;
    try {
      const d = sourceData(source.data);
      if (d.authority === "generated")
        throw new KnowledgeError("generated_derived");
      if (
        input.purpose === "public" &&
        (!d.publicUse || (d.embargoUntil && new Date(d.embargoUntil) > at))
      )
        throw new KnowledgeError("public_use_forbidden");
      if (forModel && !d.modelUse)
        throw new KnowledgeError("model_use_forbidden");
      if (!servesConsumer(d.audiences, input.consumer))
        throw new KnowledgeError("audience_excluded");
      allowed.set(source.id, d);
    } catch (e) {
      excluded.push({
        sourceId: source.id,
        reason: e instanceof KnowledgeError ? e.code : "source_unavailable",
      });
    }
  }
  const gaps: string[] = [];
  for (const id of input.sourceIds ?? [])
    if (!allowed.has(id)) gaps.push("required_source_unavailable:" + id);
  const factRows = await tx.entity.findMany({
    where: { ...where(s), kind: "facts" },
  });
  const facts: EvidenceFact[] = [];
  // Adds one fact under the source, rights, validity and size rules;
  // `relevant` decides whether the query asks for it.
  const consider = (
    f: (typeof factRows)[number],
    relevant: (d: FactData) => boolean,
  ) => {
    const d = f.data as unknown as FactData;
    if (facts.some((x) => x.id === f.id)) return;
    if (
      !allowed.has(d.sourceId) ||
      d.language !== language ||
      (d.market ?? "global") !== (input.market ?? "global") ||
      !validAt(d.validFrom, d.validUntil, at)
    )
      return;
    if (!relevant(d)) return;
    if (
      d.sourceGeneration !== allowed.get(d.sourceId)!.generation ||
      (input.purpose === "public" && !d.publicUse) ||
      (forModel && !d.modelUse)
    )
      return;
    if (d.status === "conflicting") {
      gaps.push("conflicting_fact:" + d.key);
      return;
    }
    if (d.status !== "verified") return;
    if (tokenEstimate(JSON.stringify(facts)) + tokenEstimate(d.value) > 2000) {
      gaps.push("fact_context_limit");
      return;
    }
    facts.push({
      id: f.id,
      version: f.version,
      key: d.key,
      value: d.value,
      valueType: d.valueType,
      currency: d.currency,
      unit: d.unit,
      sourceId: d.sourceId,
      sourceGeneration: d.sourceGeneration,
      validFrom: d.validFrom,
      validUntil: d.validUntil,
      publicUse: d.publicUse,
      modelUse: d.modelUse,
    });
  };
  for (const f of factRows)
    consider(f, (d) =>
      input.factKeys?.length
        ? input.factKeys.includes(d.key)
        : input.query.toLowerCase().includes(d.key.toLowerCase()) ||
          d.key
            .toLowerCase()
            .split(/[._-]/)
            .some((k) => k.length >= 3 && input.query.toLowerCase().includes(k)),
    );
  for (const key of input.factKeys ?? [])
    if (!facts.some((f) => f.key === key)) gaps.push("missing_fact:" + key);
  const versions = await tx.documentVersion.findMany({
    where: { ...where(s), state: "active" },
    select: {
      id: true,
      fetchedAt: true,
      validFrom: true,
      validUntil: true,
      document: { select: { sourceId: true } },
    },
    take: 500,
  });
  for (const v of versions) {
    const policy = allowed.get(v.document.sourceId);
    if (!policy) continue;
    if (v.fetchedAt.getTime() + policy.maxAgeHours * 3600000 <= at.getTime())
      excluded.push({
        sourceId: v.document.sourceId,
        reason: "stale_document:" + v.id,
      });
    else if (!validAt(v.validFrom, v.validUntil, at))
      excluded.push({
        sourceId: v.document.sourceId,
        reason: "document_outside_validity:" + v.id,
      });
  }
  const eligible = eligiblePassages(s, {
    at,
    language,
    purpose: input.purpose,
    forModel,
    consumer: input.consumer,
    sourceIds: input.sourceIds,
  });
  const lexical = await lexicalCandidates(tx, s, input.query, language, eligible);
  let semantic: Candidate[] = [];
  if (input.queryVector) {
    const vector = validateVector(input.queryVector, activeIndex.dimensions);
    semantic = await tx.$queryRaw<Candidate[]>(
      Prisma.sql`WITH compatible AS MATERIALIZED (SELECT "chunkId",vector FROM "ChunkEmbedding" WHERE "workspaceId"=${s.workspaceId}::uuid AND "projectId"=${s.projectId}::uuid AND profile=${profile} AND dimensions=${activeIndex.dimensions} AND "indexGeneration"=${activeIndex.generation}) SELECT ${passageCandidateColumns},(SELECT 1-(e.vector <=> ${vector}::vector) FROM compatible e WHERE e."chunkId"=c.id LIMIT 1) AS rank ${eligible} AND EXISTS(SELECT 1 FROM compatible e WHERE e."chunkId"=c.id) ORDER BY CASE s.data->>'authority' WHEN 'official' THEN 0 WHEN 'website' THEN 1 ELSE 2 END,rank DESC,c.id LIMIT ${LIMITS.candidates}`,
    );
  }
  const priority: Record<string, number> = {
    official: 0,
    website: 1,
    research: 2,
  };
  const fused = rrf(lexical, semantic, LIMITS.candidates * 2).sort(
    (a, b) =>
      (priority[a.authority] ?? 9) - (priority[b.authority] ?? 9) ||
      b.score - a.score ||
      a.id.localeCompare(b.id),
  );
  const selected = diverseContext(
    fused,
    Math.min(input.topK ?? LIMITS.topK, 10),
    LIMITS.contextTokens - tokenEstimate(JSON.stringify(facts)),
  );
  const items: EvidenceItem[] = selected.map((c) => ({
    chunkId: c.id,
    documentVersionId: c.documentVersionId,
    sourceId: c.sourceId,
    sourceGeneration: c.sourceGeneration,
    authority: c.authority,
    title: c.title,
    text: c.text,
    anchor: c.anchor,
    canonicalUrl: safeCitation(c.canonicalUrl),
    score: c.score,
    reasons: c.reasons,
    publicUse: c.publicUse,
    modelUse: c.modelUse,
    fetchedAt: c.fetchedAt.toISOString(),
    validUntil: c.validUntil?.toISOString() ?? null,
  }));
  // A verified-facts source (a reviewed knowledge proposal: one passage,
  // its quote, and one fact) answers with its fact when the search finds
  // its passage: such facts carry generated keys no query names. Not for
  // an explicit factKeys request, which stays exact.
  if (!input.factKeys?.length) {
    const passageSources = new Set(
      items
        .map((item) => item.sourceId)
        .filter((id) => allowed.get(id)?.type === "verified_facts"),
    );
    if (passageSources.size)
      for (const f of factRows)
        consider(f, (d) => passageSources.has(d.sourceId));
  }
  if (!facts.length && !items.length) gaps.push("insufficient_evidence");
  const project = await tx.project.findFirstOrThrow({
    where: { workspaceId: s.workspaceId, id: s.projectId },
  });
  const data: EvidenceData = {
    status: gaps.length ? "insufficient_evidence" : "ready",
    purpose: input.purpose,
    forModel,
    query: input.query,
    language,
    at: at.toISOString(),
    createdAt: new Date().toISOString(),
    generation: project.generation,
    retrieverVersion: RETRIEVER_VERSION,
    indexProfile: profile,
    indexId: activeIndex.id,
    indexGeneration: activeIndex.generation,
    mode: input.queryVector ? "hybrid" : "lexical_degraded",
    facts,
    items,
    gaps: [...new Set(gaps)],
    excluded,
    hash: "",
    durationMs: Math.round(performance.now() - start),
    estimatedTokens:
      tokenEstimate(items.map((c) => c.text).join("\n")) +
      tokenEstimate(JSON.stringify(facts)),
    // Only set when named, so evidence of shared-only retrieval keeps its shape.
    ...(input.consumer === undefined ? {} : { consumer: input.consumer }),
  };
  data.hash = hash(JSON.stringify({ ...data, durationMs: undefined }));
  return tx.entity.create({
    data: { ...where(s), kind: "evidence", data: json(data) },
  });
}
export function safeCitation(value: string | null) {
  if (!value) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    u.search = "";
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}
export const EDITORIAL_EVIDENCE_CHANGES = [
  "fact_changed",
  "fact_superseded",
  "fact_conflict",
  "source_changed",
] as const;

export async function validateEvidence(
  tx: DbTx,
  s: Scope,
  evidenceId: string,
  at: Date | string = new Date(),
  options: { approvedEditorialRevision?: boolean } = {},
) {
  const e = await tx.entity.findFirst({
    where: { ...where(s), id: evidenceId, kind: "evidence" },
  });
  if (!e) return { valid: false, reasons: ["evidence_unavailable"] };
  const d = e.data as unknown as EvidenceData;
  const reasons: string[] = [];
  const point = new Date(at);
  // Another generation is fine when it was live-evaluated at creation; the
  // item checks below still cover every change to what the evidence cites.
  if (
    d.indexId &&
    (await getActiveIndex(tx, s)).id !== d.indexId &&
    !(await evidenceOriginEvaluated(tx, s, d.indexId, d.createdAt))
  )
    reasons.push("index_generation_changed");
  const editorial = options.approvedEditorialRevision === true;
  if (
    (d.status !== "ready" && !(editorial && d.status === "invalidated")) ||
    d.purpose !== "public"
  )
    reasons.push("evidence_not_public_ready");
  const all = [...d.facts, ...d.items];
  if (!all.length) reasons.push("insufficient_evidence");
  for (const item of all) {
    try {
      const { data: source } = await getSource(tx, s, item.sourceId);
      // Internal evidence (never usable publicly: it is never public-ready)
      // needs only the model right; public evidence needs both.
      if (
        (d.purpose === "public" && !source.publicUse) ||
        (d.forModel && !source.modelUse) ||
        source.generation !== item.sourceGeneration ||
        (d.purpose === "public" &&
          source.embargoUntil &&
          new Date(source.embargoUntil) > point)
      )
        reasons.push("source_rights_changed");
      if (!servesConsumer(source.audiences, d.consumer))
        reasons.push("source_audience_changed");
    } catch {
      reasons.push("source_unavailable");
    }
  }
  for (const fact of d.facts) {
    const f = await tx.entity.findFirst({
      where: { ...where(s), id: fact.id, kind: "facts" },
    });
    const data = f?.data as unknown as FactData | undefined;
    if (
      !f ||
      !data ||
      (!editorial && f.version !== fact.version) ||
      (editorial && data.sourceId !== fact.sourceId) ||
      (data.status !== "verified" &&
        !(
          editorial &&
          (["superseded", "conflicting"].includes(data.status) ||
            (data.status === "candidate" &&
              data.reviewReason === "source_changed"))
        )) ||
      (d.purpose === "public" && !data.publicUse) ||
      (d.forModel && !data.modelUse) ||
      !validAt(data.validFrom, data.validUntil, point)
    )
      reasons.push("fact_changed_or_expired");
  }
  for (const item of d.items) {
    const v = await tx.documentVersion.findFirst({
      where: {
        ...where(s),
        id: item.documentVersionId,
        state: editorial ? { in: ["active", "superseded"] } : "active",
      },
      include: { document: true },
    });
    if (
      !v ||
      (editorial
        ? !v.document.activeVersionId
        : v.document.activeVersionId !== v.id) ||
      !validAt(v.validFrom, v.validUntil, point)
    ) {
      reasons.push("document_changed_or_expired");
      continue;
    }
    const source = await tx.entity.findFirst({
      where: { ...where(s), id: item.sourceId, kind: "sources" },
    });
    const maxAge = (source?.data as unknown as SourceData)?.maxAgeHours ?? 0;
    if (v.fetchedAt.getTime() + maxAge * 3600000 <= point.getTime())
      reasons.push("source_stale");
    const chunk = await tx.knowledgeChunk.findFirst({
      where: { ...where(s), id: item.chunkId, documentVersionId: v.id },
    });
    if (!chunk) reasons.push("chunk_unavailable");
  }
  return { valid: reasons.length === 0, reasons: [...new Set(reasons)] };
}
export async function withdrawFact(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  id: string,
  expectedVersion: number,
) {
  const fact = await tx.entity.findFirst({
    where: { ...where(s), id, kind: "facts" },
  });
  if (!fact) throw new KnowledgeError("FACT_NOT_FOUND");
  if (fact.version !== expectedVersion)
    throw new KnowledgeError("VERSION_CONFLICT");
  const d = fact.data as unknown as FactData;
  if (d.status === "revoked")
    return {
      fact,
      unchanged: true,
      impact: { evidenceIds: [], contentIds: [] },
    };
  const revoked = await revise(tx, s, id, {
    ...d,
    status: "revoked",
    revokedAt: new Date().toISOString(),
    revokedBy: s.userId,
  });
  const impact = await invalidate(
    tx,
    s,
    handlers,
    d.sourceId,
    "fact_revoked",
    id,
  );
  await audit(tx, s, "fact.withdrawn", id, { version: revoked.version });
  return { fact: revoked, unchanged: false, impact };
}
export async function revokeSource(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  sourceId: string,
) {
  const source = await tx.entity.findFirst({
    where: { ...where(s), id: sourceId, kind: "sources" },
  });
  if (!source) throw new KnowledgeError("SOURCE_UNAVAILABLE");
  const d = source.data as unknown as SourceData;
  if (d.status === "revoked") return { revoked: true, unchanged: true };
  await revise(tx, s, sourceId, {
    ...d,
    status: "revoked",
    generation: d.generation + 1,
    revokedAt: new Date().toISOString(),
    publicUse: false,
    modelUse: false,
  });
  const impact = await invalidate(
    tx,
    s,
    handlers,
    sourceId,
    "source_revoked",
    undefined,
    true,
  );
  const facts = await tx.entity.findMany({
    where: { ...where(s), kind: "facts" },
  });
  for (const f of facts) {
    if ((f.data as unknown as FactData).sourceId === sourceId) {
      await revise(tx, s, f.id, {
        sourceId,
        status: "revoked",
        value: "[removed]",
        key: (f.data as unknown as FactData).key,
      });
      await tx.entityVersion.deleteMany({
        where: { ...where(s), entityId: f.id },
      });
    }
  }
  const removed = await tx.knowledgeDocument.deleteMany({
    where: { ...where(s), sourceId },
  });
  await audit(tx, s, "knowledge.revoked", sourceId, {
    generation: d.generation + 1,
    documentsRemoved: removed.count,
  });
  return { revoked: true, documentsRemoved: removed.count, impact };
}
export async function setSourceRights(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  id: string,
  changes: {
    publicUse?: boolean;
    modelUse?: boolean;
    paused?: boolean;
    authority?: SourceData["authority"];
    maxAgeHours?: number;
  },
) {
  const source = await tx.entity.findFirst({
    where: { ...where(s), id, kind: "sources" },
  });
  if (!source) throw new KnowledgeError("SOURCE_UNAVAILABLE");
  const old = source.data as unknown as SourceData;
  if (old.status === "revoked") throw new KnowledgeError("SOURCE_REVOKED");
  if (
    (changes.authority !== undefined &&
      !["official", "website", "research", "generated"].includes(
        changes.authority,
      )) ||
    (changes.maxAgeHours !== undefined &&
      (!Number.isInteger(changes.maxAgeHours) ||
        changes.maxAgeHours < 1 ||
        changes.maxAgeHours > 8760))
  )
    throw new KnowledgeError("INVALID_SOURCE_POLICY");
  const next = {
    ...old,
    ...(changes.publicUse === undefined
      ? {}
      : { publicUse: changes.publicUse }),
    ...(changes.modelUse === undefined ? {} : { modelUse: changes.modelUse }),
    ...(changes.authority === undefined
      ? {}
      : { authority: changes.authority }),
    ...(changes.maxAgeHours === undefined
      ? {}
      : { maxAgeHours: changes.maxAgeHours }),
    status:
      changes.paused === undefined
        ? old.status
        : changes.paused
          ? "paused"
          : "active",
    generation: old.generation + 1,
  };
  await revise(tx, s, id, next);
  const impact = await invalidate(
    tx,
    s,
    handlers,
    id,
    "source_permissions_changed",
  );
  await audit(tx, s, "knowledge.rights_changed", id, {
    generation: next.generation,
    // Which settings changed, never their values beyond the rights flags.
    changed: Object.keys(changes).filter(
      (key) => changes[key as keyof typeof changes] !== undefined,
    ),
  });
  return {
    sourceId: id,
    generation: next.generation,
    impact,
    reindexRequired: true,
  };
}
/**
 * Re-attaches a source's stored documents to its current generation
 * (plans/knowledge-indexing-repair.md). A rights change, pause or setting
 * bumps the generation, which fences jobs and evidence of the old one but
 * also leaves every stored version on the old generation, so nothing of the
 * source can be retrieved until it is ingested again; a manual or uploaded
 * source has nothing to sync from. This copies each outdated active version
 * unchanged (text, title, language, validity and fetch time, so freshness is
 * not extended) into a new version of the current generation with freshly
 * cut chunks, carries over embeddings of identical chunks in the active
 * index, and supersedes the old version. Idempotent: versions already on the
 * current generation are left alone, so a repeated run changes nothing.
 * Evidence and dependent content were invalidated by the generation bump;
 * verified facts keep their status (their source did not change content).
 */
export async function restampSource(tx: DbTx, s: Scope, sourceId: string) {
  const row = await tx.entity.findFirst({
    where: { ...where(s), id: sourceId, kind: "sources" },
  });
  if (!row) throw new KnowledgeError("SOURCE_UNAVAILABLE");
  const source = row.data as unknown as SourceData;
  if (source.status === "revoked") throw new KnowledgeError("SOURCE_REVOKED");
  const documents = await tx.knowledgeDocument.findMany({
    where: { ...where(s), sourceId, activeVersionId: { not: null } },
    select: { id: true, activeVersionId: true },
  });
  const activeIndex = await tx.knowledgeIndex.findFirst({
    where: { ...where(s), state: "active" },
  });
  let restamped = 0,
    chunks = 0,
    carriedEmbeddings = 0;
  for (const document of documents) {
    const old = await tx.documentVersion.findFirst({
      where: { ...where(s), id: document.activeVersionId! },
      include: { chunks: { orderBy: { position: "asc" } } },
    });
    if (!old || old.sourceGeneration === source.generation) continue;
    const last = await tx.documentVersion.aggregate({
      where: { ...where(s), documentId: document.id },
      _max: { version: true },
    });
    const version = await tx.documentVersion.create({
      data: {
        ...where(s),
        documentId: document.id,
        version: (last._max.version ?? 0) + 1,
        title: old.title,
        language: old.language,
        contentHash: old.contentHash,
        text: old.text,
        mimeType: old.mimeType,
        extractorVersion: old.extractorVersion,
        sourceGeneration: source.generation,
        sourceUpdatedAt: old.sourceUpdatedAt,
        fetchedAt: old.fetchedAt,
        validFrom: old.validFrom,
        validUntil: old.validUntil,
        state: "prepared",
      },
    });
    const vectors = new Map<string, string>();
    if (activeIndex) {
      const stored = await tx.$queryRaw<
        Array<{ chunkHash: string; vector: string }>
      >`SELECT c."chunkHash", e.vector::text AS vector FROM "ChunkEmbedding" e JOIN "KnowledgeChunk" c ON c.id=e."chunkId" WHERE e."workspaceId"=${s.workspaceId}::uuid AND e."projectId"=${s.projectId}::uuid AND c."documentVersionId"=${old.id}::uuid AND e.profile=${activeIndex.profile} AND e."indexGeneration"=${activeIndex.generation}`;
      for (const item of stored) vectors.set(item.chunkHash, item.vector);
    }
    for (const c of chunkText(old.text)) {
      const chunk = await tx.knowledgeChunk.create({
        data: {
          ...where(s),
          documentVersionId: version.id,
          ...c,
          heading: c.heading ? old.title + " — " + c.heading : old.title,
          language: old.language,
        },
      });
      chunks++;
      const vector = activeIndex && vectors.get(chunk.chunkHash);
      if (vector) {
        await tx.$executeRaw`INSERT INTO "ChunkEmbedding" ("id","workspaceId","projectId","chunkId","profile","model","dimensions","indexGeneration","vector") VALUES (${randomUUID()}::uuid,${s.workspaceId}::uuid,${s.projectId}::uuid,${chunk.id}::uuid,${activeIndex.profile},${activeIndex.model},${activeIndex.dimensions},${activeIndex.generation},${vector}::vector)`;
        carriedEmbeddings++;
      }
    }
    await tx.documentVersion.update({
      where: { id: old.id },
      data: { state: "superseded" },
    });
    await tx.documentVersion.update({
      where: { id: version.id },
      data: { state: "active" },
    });
    await tx.knowledgeDocument.update({
      where: { id: document.id },
      data: { activeVersionId: version.id },
    });
    restamped++;
  }
  if (restamped)
    await audit(tx, s, "knowledge.restamped", sourceId, {
      generation: source.generation,
      documents: restamped,
      chunks,
      carriedEmbeddings,
    });
  return {
    sourceId,
    generation: source.generation,
    documents: restamped,
    chunks,
    carriedEmbeddings,
  };
}

/** The states of a source's search index (plans/knowledge-indexing-repair.md). */
export type SourceIndexState =
  "pending" | "indexing" | "ready" | "failed" | "stale";
export type SourceIndexStatus = {
  sourceId: string;
  name: string;
  state: SourceIndexState;
  /** Why nothing (or not everything) of the source can be found right now. */
  blockers: string[];
  documents: number;
  chunks: number;
  embeddedChunks: number;
  /** "hybrid" once every current chunk has an embedding, else "lexical". */
  searchMode: "hybrid" | "lexical" | "none";
  /** Active versions left on an older source generation (need a reindex). */
  outdatedDocuments: number;
  staleDocuments: number;
  /** The newest import of a current version (restamps keep the import time). */
  lastIndexedAt: string | null;
  jobs: { pending: number; failed: number; lastError: string | null };
};

/**
 * Why each source's documents can or cannot be retrieved now, with counts:
 * the same conditions `eligiblePassages` applies (status, authority,
 * generation, validity, freshness) plus the embedding coverage of the
 * active index and the embedding jobs of its documents. Purpose and
 * consumer rights are reported as blockers only where they exclude every
 * use (modelUse false still allows the owner's own retrieval inspection).
 */
export async function sourceIndexStatus(
  tx: DbTx,
  s: Scope,
  options: {
    at?: Date;
    sourceIds?: readonly string[];
    /**
     * Work records of the caller's job queue ({ topic, resourceId,
     * sourceId?, status, error? }): the engine names no other module's
     * entity kinds, so the platform passes them in.
     */
    jobs?: ReadonlyArray<Record<string, unknown>>;
  } = {},
): Promise<SourceIndexStatus[]> {
  const at = options.at ?? new Date();
  if (options.sourceIds?.length === 0) return [];
  const sources = await tx.entity.findMany({
    where: {
      ...where(s),
      kind: "sources",
      ...(options.sourceIds ? { id: { in: [...options.sourceIds] } } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
  const activeIndex = await tx.knowledgeIndex.findFirst({
    where: { ...where(s), state: "active" },
  });
  const jobs = options.jobs ?? [];
  const result: SourceIndexStatus[] = [];
  for (const row of sources) {
    const d = row.data as unknown as SourceData & { name?: string };
    if (d.status === "revoked") continue;
    const versions = await tx.documentVersion.findMany({
      where: {
        ...where(s),
        state: "active",
        document: { sourceId: row.id },
      },
      select: {
        id: true,
        documentId: true,
        sourceGeneration: true,
        fetchedAt: true,
        validFrom: true,
        validUntil: true,
        _count: { select: { chunks: true } },
      },
    });
    const current = versions.filter((v) => v.sourceGeneration === d.generation);
    const chunks = current.reduce((n, v) => n + v._count.chunks, 0);
    const embeddedChunks =
      activeIndex && current.length
        ? await tx.chunkEmbedding.count({
            where: {
              ...where(s),
              profile: activeIndex.profile,
              indexGeneration: activeIndex.generation,
              chunk: { documentVersionId: { in: current.map((v) => v.id) } },
            },
          })
        : 0;
    const stale = current.filter(
      (v) =>
        v.fetchedAt.getTime() + d.maxAgeHours * 3600000 <= at.getTime() ||
        !validAt(v.validFrom, v.validUntil, at),
    ).length;
    const documentIds = new Set(versions.map((v) => v.documentId));
    const sourceJobs = jobs.filter(
      (j) =>
        (j.topic === "embedding" && documentIds.has(String(j.resourceId))) ||
        (j.topic === "ingestion" && j.sourceId === row.id),
    );
    const pendingJobs = sourceJobs.filter((j) =>
      ["queued", "running", "retry_scheduled"].includes(String(j.status)),
    );
    const failedJobs = sourceJobs.filter((j) =>
      ["failed", "blocked_dependency"].includes(String(j.status)),
    );
    const blockers: string[] = [];
    if (d.status === "paused") blockers.push("source_paused");
    if (d.authority === "generated") blockers.push("generated_authority");
    if (!d.modelUse) blockers.push("model_use_forbidden");
    if (!versions.length) blockers.push("no_documents");
    const outdated = versions.length - current.length;
    if (outdated) blockers.push("outdated_generation");
    if (stale) blockers.push("stale_documents");
    const searchable =
      d.status === "active" &&
      d.authority !== "generated" &&
      current.length - stale > 0;
    const state: SourceIndexState = failedJobs.length
      ? "failed"
      : pendingJobs.some((j) => j.status === "running")
        ? "indexing"
        : outdated || pendingJobs.length
          ? "pending"
          : stale && stale === current.length && current.length
            ? "stale"
            : searchable
              ? "ready"
              : versions.length
                ? "pending"
                : "ready";
    result.push({
      sourceId: row.id,
      name: String(d.name ?? ""),
      state,
      blockers,
      documents: versions.length,
      chunks,
      embeddedChunks,
      searchMode: !searchable
        ? "none"
        : chunks && embeddedChunks >= chunks
          ? "hybrid"
          : "lexical",
      outdatedDocuments: outdated,
      staleDocuments: stale,
      lastIndexedAt: current.length
        ? new Date(
            Math.max(...current.map((v) => v.fetchedAt.getTime())),
          ).toISOString()
        : null,
      jobs: {
        pending: pendingJobs.length,
        failed: failedJobs.length,
        lastError: failedJobs.length
          ? String(
              failedJobs[0]!.error ?? failedJobs[0]!.errorCode ?? "failed",
            ).slice(0, 200)
          : null,
      },
    });
  }
  return result;
}
const AUDIENCE_ID = /^[a-z][a-z0-9_-]{0,39}$/;
/**
 * Sets which modules may retrieve a source (WP3.5). `"all"` (or an empty
 * restriction list) stores no `audiences`, the default shape. Unlike a rights
 * change it keeps the source generation: audiences are not part of the index
 * manifest, so documents, chunks and index generations stay valid. Narrowing
 * invalidates the evidence and dependent records built on the source, since
 * they may have been retrieved by a module that is now excluded; widening
 * invalidates nothing.
 */
export async function setSourceAudiences(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  id: string,
  audiences: readonly string[],
) {
  if (
    !audiences.length ||
    audiences.length > 10 ||
    audiences.some((a) => !AUDIENCE_ID.test(a))
  )
    throw new KnowledgeError("INVALID_SOURCE_AUDIENCES");
  const source = await tx.entity.findFirst({
    where: { ...where(s), id, kind: "sources" },
  });
  if (!source) throw new KnowledgeError("SOURCE_UNAVAILABLE");
  const old = source.data as unknown as SourceData;
  if (old.status === "revoked") throw new KnowledgeError("SOURCE_REVOKED");
  const restricted = audiences.includes(ALL_AUDIENCES)
    ? undefined
    : [...new Set(audiences)].sort();
  const before = servesConsumer(old.audiences, undefined)
    ? undefined
    : [...new Set(Array.isArray(old.audiences) ? old.audiences : [])].sort();
  if (JSON.stringify(before) === JSON.stringify(restricted))
    return {
      sourceId: id,
      audiences: restricted ?? [ALL_AUDIENCES],
      unchanged: true,
    };
  const { audiences: _previous, ...rest } = old;
  await revise(
    tx,
    s,
    id,
    restricted ? { ...rest, audiences: restricted } : rest,
  );
  const narrowed =
    restricted !== undefined &&
    (before === undefined || before.some((a) => !restricted.includes(a)));
  const impact = narrowed
    ? await invalidate(tx, s, handlers, id, "source_audience_changed")
    : { evidenceIds: [], contentIds: [] };
  await audit(tx, s, "knowledge.audiences_changed", id, {
    audiences: restricted ?? [ALL_AUDIENCES],
    narrowed,
  });
  return {
    sourceId: id,
    audiences: restricted ?? [ALL_AUDIENCES],
    unchanged: false,
    impact,
  };
}
export async function revokeDocument(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  documentId: string,
  versionId?: string,
) {
  const document = await tx.knowledgeDocument.findFirst({
    where: { ...where(s), id: documentId },
  });
  if (!document) throw new KnowledgeError("DOCUMENT_UNAVAILABLE");
  if (
    versionId &&
    !(await tx.documentVersion.findFirst({
      where: { ...where(s), id: versionId, documentId },
    }))
  )
    throw new KnowledgeError("DOCUMENT_UNAVAILABLE");
  // Fence all previously prepared work for the source, including duplicate outbox deliveries.
  const source = await tx.entity.findFirstOrThrow({
    where: { ...where(s), id: document.sourceId, kind: "sources" },
  });
  const d = source.data as unknown as SourceData;
  await revise(tx, s, source.id, { ...d, generation: d.generation + 1 });
  const impact = await invalidate(
    tx,
    s,
    handlers,
    source.id,
    "document_revoked",
    undefined,
    true,
  );
  if (versionId) {
    if (document.activeVersionId === versionId)
      await tx.knowledgeDocument.update({
        where: { id: documentId },
        data: { activeVersionId: null },
      });
    await tx.documentVersion.delete({ where: { id: versionId } });
  } else await tx.knowledgeDocument.delete({ where: { id: documentId } });
  const tombstone = await tx.entity.create({
    data: {
      ...where(s),
      kind: "revocations",
      data: {
        sourceId: source.id,
        externalId: document.externalId,
        documentId,
        versionId: versionId ?? null,
        generation: d.generation + 1,
        revokedAt: new Date().toISOString(),
        reason: "owner_document_revocation",
      },
    },
  });
  await audit(tx, s, "knowledge.document_revoked", documentId, {
    versionId: versionId ?? null,
    tombstoneId: tombstone.id,
  });
  return { revoked: true, impact, tombstoneId: tombstone.id };
}

/**
 * Retires a document that its source no longer offers. Unlike
 * `revokeDocument` this writes no tombstone and purges nothing, so the same
 * externalId can be ingested again as a new version. Only what cites this
 * document is affected, as for a document-scoped `ingest`.
 */
export async function retireDocument(
  tx: DbTx,
  s: Scope,
  handlers: readonly ImpactHandler[],
  documentId: string,
) {
  const document = await tx.knowledgeDocument.findFirst({
    where: { ...where(s), id: documentId },
  });
  if (!document) throw new KnowledgeError("DOCUMENT_UNAVAILABLE");
  if (!document.activeVersionId) return { retired: false };
  await tx.documentVersion.update({
    where: { id: document.activeVersionId },
    data: { state: "superseded" },
  });
  await tx.knowledgeDocument.update({
    where: { id: documentId },
    data: { activeVersionId: null },
  });
  await invalidate(
    tx,
    s,
    handlers,
    document.sourceId,
    "document_retired",
    undefined,
    false,
    { id: document.activeVersionId },
  );
  await audit(tx, s, "knowledge.document_retired", documentId, {
    versionId: document.activeVersionId,
  });
  return { retired: true };
}
export async function attachEmbeddings(
  tx: DbTx,
  s: Scope,
  input: {
    sourceId: string;
    versionId: string;
    expectedGeneration: number;
    profile: string;
    vectors: { chunkId: string; vector: number[] }[];
  },
) {
  const { data: source } = await getSource(tx, s, input.sourceId);
  if (!source.modelUse) throw new KnowledgeError("MODEL_USE_FORBIDDEN");
  if (source.generation !== input.expectedGeneration)
    throw new KnowledgeError("STALE_SOURCE_GENERATION");
  const activeIndex = await assertActiveEmbeddingProfile(tx, s, input.profile);
  const version = await tx.documentVersion.findFirst({
    where: {
      ...where(s),
      id: input.versionId,
      state: "active",
      sourceGeneration: source.generation,
    },
    include: { document: true, chunks: true },
  });
  if (
    !version ||
    version.document.sourceId !== input.sourceId ||
    version.document.activeVersionId !== version.id
  )
    throw new KnowledgeError("STALE_DOCUMENT_VERSION");
  const now = Date.now();
  if (
    version.validFrom.getTime() > now ||
    (version.validUntil && version.validUntil.getTime() <= now) ||
    version.fetchedAt.getTime() + source.maxAgeHours * 3600000 <= now
  )
    throw new KnowledgeError("DOCUMENT_NOT_FRESH");
  if (
    input.vectors.length !== version.chunks.length ||
    new Set(input.vectors.map((v) => v.chunkId)).size !== version.chunks.length
  )
    throw new KnowledgeError("INCOMPLETE_EMBEDDINGS");
  for (const item of input.vectors) {
    if (!version.chunks.some((c) => c.id === item.chunkId))
      throw new KnowledgeError("CHUNK_UNAVAILABLE");
    const vector = validateVector(item.vector, activeIndex.dimensions);
    await tx.$executeRaw`INSERT INTO "ChunkEmbedding" ("id","workspaceId","projectId","chunkId","profile","model","dimensions","indexGeneration","vector") VALUES (${randomUUID()}::uuid,${s.workspaceId}::uuid,${s.projectId}::uuid,${item.chunkId}::uuid,${activeIndex.profile},${activeIndex.model},${activeIndex.dimensions},${activeIndex.generation},${vector}::vector) ON CONFLICT ("chunkId","profile","indexGeneration") DO NOTHING`;
  }
  await audit(tx, s, "knowledge.embedded", version.id, {
    profile: input.profile,
    chunks: input.vectors.length,
  });
  return { embedded: input.vectors.length };
}

/** Persist one bounded document-embedding batch without exposing a partial set as complete. */
export async function attachEmbeddingBatch(
  tx: DbTx,
  s: Scope,
  input: {
    sourceId: string;
    versionId: string;
    expectedGeneration: number;
    expectedIndexGeneration: number;
    profile: string;
    vectors: { chunkId: string; vector: number[] }[];
  },
) {
  const { data: source } = await getSource(tx, s, input.sourceId);
  if (!source.modelUse) throw new KnowledgeError("MODEL_USE_FORBIDDEN");
  if (source.generation !== input.expectedGeneration)
    throw new KnowledgeError("STALE_SOURCE_GENERATION");
  const activeIndex = await assertActiveEmbeddingProfile(tx, s, input.profile);
  if (activeIndex.generation !== input.expectedIndexGeneration)
    throw new KnowledgeError("EMBEDDING_INDEX_CHANGED");
  const version = await tx.documentVersion.findFirst({
    where: {
      ...where(s),
      id: input.versionId,
      state: "active",
      sourceGeneration: source.generation,
    },
    include: { document: true, chunks: true },
  });
  if (
    !version ||
    version.document.sourceId !== input.sourceId ||
    version.document.activeVersionId !== version.id
  )
    throw new KnowledgeError("STALE_DOCUMENT_VERSION");
  const now = Date.now();
  if (
    version.validFrom.getTime() > now ||
    (version.validUntil && version.validUntil.getTime() <= now) ||
    version.fetchedAt.getTime() + source.maxAgeHours * 3600000 <= now
  )
    throw new KnowledgeError("DOCUMENT_NOT_FRESH");
  if (
    !input.vectors.length ||
    input.vectors.length > 32 ||
    new Set(input.vectors.map((v) => v.chunkId)).size !== input.vectors.length
  )
    throw new KnowledgeError("INVALID_EMBEDDING_BATCH");
  const chunkIds = new Set(version.chunks.map((chunk) => chunk.id));
  for (const item of input.vectors) {
    if (!chunkIds.has(item.chunkId))
      throw new KnowledgeError("CHUNK_UNAVAILABLE");
    const vector = validateVector(item.vector, activeIndex.dimensions);
    await tx.$executeRaw`INSERT INTO "ChunkEmbedding" ("id","workspaceId","projectId","chunkId","profile","model","dimensions","indexGeneration","vector") VALUES (${randomUUID()}::uuid,${s.workspaceId}::uuid,${s.projectId}::uuid,${item.chunkId}::uuid,${activeIndex.profile},${activeIndex.model},${activeIndex.dimensions},${activeIndex.generation},${vector}::vector) ON CONFLICT ("chunkId","profile","indexGeneration") DO NOTHING`;
  }
  const stored = await tx.chunkEmbedding.count({
    where: {
      ...where(s),
      profile: activeIndex.profile,
      indexGeneration: activeIndex.generation,
      chunk: { documentVersionId: version.id },
    },
  });
  const complete = stored === version.chunks.length;
  await audit(tx, s, "knowledge.embedding_batch_attached", version.id, {
    profile: input.profile,
    chunks: input.vectors.length,
    stored,
    total: version.chunks.length,
    complete,
  });
  if (complete)
    await audit(tx, s, "knowledge.embedded", version.id, {
      profile: input.profile,
      chunks: stored,
    });
  return {
    embedded: input.vectors.length,
    stored,
    total: version.chunks.length,
    complete,
  };
}
