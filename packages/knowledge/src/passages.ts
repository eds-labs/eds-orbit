import { Prisma, type DbTx } from "@orbit/db";
import { diverseContext, rrf, validateVector } from "./algorithms.js";
import {
  KnowledgeError,
  LIMITS,
  type RetrieveInput,
  type Scope,
} from "./types.js";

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
  // Measure rarity against the same eligible population as the candidate
  // search. Retired or unauthorized passages must not influence the rank.
  const terms = Prisma.sql`WITH ql AS (
    SELECT DISTINCT l FROM unnest(tsvector_to_array(to_tsvector(${config}::regconfig,${query}))) AS l
  ), population AS MATERIALIZED (SELECT c."searchVector" ${eligible}),
  qn AS (SELECT count(*)::float AS n FROM population),
  qw AS (
    SELECT ql.l, ln(1+(SELECT n FROM qn)/(1+(SELECT count(*) FROM population p
      WHERE p."searchVector" @@ quote_literal(ql.l)::tsquery))) AS w FROM ql
  ), qt AS (SELECT sum(w) AS w FROM qw)`;
  const coverage = Prisma.sql`COALESCE((SELECT sum(qw.w) FROM qw WHERE c."searchVector" @@ quote_literal(qw.l)::tsquery)/NULLIF((SELECT w FROM qt),0),0)`;
  return tx.$queryRaw<Candidate[]>(
    Prisma.sql`${terms} SELECT ${passageCandidateColumns},(CASE WHEN c."searchVector" @@ ${strict} THEN 1 ELSE 0 END)+${coverage}+0.1*ts_rank_cd(c."searchVector",${loose})+ts_rank_cd(c."identifierVector",websearch_to_tsquery('simple',${query})) AS rank ${eligible} AND (c."searchVector" @@ ${strict} OR c."searchVector" @@ ${loose} OR c."identifierVector" @@ websearch_to_tsquery('simple',${query}) OR position(lower(${query}) in lower(c.text))>0) ORDER BY CASE s.data->>'authority' WHEN 'official' THEN 0 WHEN 'website' THEN 1 ELSE 2 END,rank DESC,c.id LIMIT ${LIMITS.candidates}`,
  );
}

/** Inspect the current lexical candidate branch without persisting an evidence pack. */
export async function traceLexicalCandidates(
  tx: DbTx,
  s: Scope,
  input: Pick<RetrieveInput, "query" | "language" | "purpose"> & {
    limit?: number;
  },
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
    input.query,
    language,
    eligible,
  );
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

type PassageIndex = { profile: string; generation: number; dimensions: number };
const priority: Record<string, number> = {
  official: 0,
  website: 1,
  research: 2,
};

function indexEmbeddings(scope: Scope, index: PassageIndex) {
  return Prisma.sql`
    FROM "ChunkEmbedding" e
    WHERE e."workspaceId"=${scope.workspaceId}::uuid AND e."projectId"=${scope.projectId}::uuid
      AND e.profile=${index.profile} AND e.dimensions=${index.dimensions}
      AND e."indexGeneration"=${index.generation}
  `;
}

/** A pure passage read, shared by evidence creation and offline evaluation. */
export async function rankPassages(
  tx: DbTx,
  scope: Scope,
  index: PassageIndex,
  input: PassageRules & {
    query: string;
    queryVector?: number[];
    topK?: number;
    contextTokens?: number;
    benchmark?: boolean;
  },
) {
  const embeddings = indexEmbeddings(scope, index);
  const eligible = eligiblePassages(scope, input);
  const lexicalCorpus = input.benchmark
    ? Prisma.sql`${eligible} AND EXISTS (SELECT 1 ${embeddings} AND e."chunkId"=c.id)`
    : eligible;
  const lexicalStarted = performance.now();
  const lexical = await lexicalCandidates(
    tx,
    input.query,
    input.language,
    lexicalCorpus,
  );
  const lexicalMs = performance.now() - lexicalStarted;
  const vector = input.queryVector
    ? validateVector(input.queryVector, index.dimensions)
    : null;
  const semantic =
    vector === null
      ? []
      : await semanticCandidates(tx, scope, index, eligible, vector, true);
  const fused = rrf(lexical, semantic, LIMITS.candidates * 2).sort(
    (a, b) =>
      (priority[a.authority] ?? 9) - (priority[b.authority] ?? 9) ||
      b.score - a.score ||
      a.id.localeCompare(b.id),
  );
  const topK = Math.min(input.topK ?? LIMITS.topK, 10);
  const selected = diverseContext(fused, topK, input.contextTokens);
  const hybridMs = performance.now() - lexicalStarted;
  if (!input.benchmark || vector === null) return { selected };

  const vectorBaseline = await exactCosinePassages(
    tx,
    scope,
    index,
    input,
    vector,
  );
  return {
    selected,
    benchmark: {
      vector: vectorBaseline,
      lexical: {
        rows: diverseContext(lexical, topK, input.contextTokens).map(
          ({ id, rank }) => ({ id, score: rank }),
        ),
        latencyMs: lexicalMs,
      },
      hybrid: { rows: selected, latencyMs: hybridMs },
      candidates: { lexical, semantic, fused },
    },
  };
}

function semanticCandidates(
  tx: DbTx,
  scope: Scope,
  index: PassageIndex,
  eligible: Prisma.Sql,
  vector: string,
  withAuthority: boolean,
) {
  const priority = withAuthority
    ? Prisma.sql`CASE p.authority WHEN 'official' THEN 0 WHEN 'website' THEN 1 ELSE 2 END,`
    : Prisma.empty;
  return tx.$queryRaw<Candidate[]>(Prisma.sql`
    WITH compatible AS MATERIALIZED (SELECT e."chunkId",e.vector ${indexEmbeddings(scope, index)}),
    eligible AS MATERIALIZED (SELECT ${passageCandidateColumns} ${eligible})
    SELECT p.*,1-(e.vector <=> ${vector}::vector) AS rank
    FROM eligible p JOIN compatible e ON e."chunkId"=p.id
    ORDER BY ${priority} e.vector <=> ${vector}::vector,p.id
    LIMIT ${withAuthority ? LIMITS.candidates : 10}
  `);
}

/** Pure cosine baseline with the same project, eligibility rules and embedding population. */
export async function exactCosinePassages(
  tx: DbTx,
  scope: Scope,
  index: PassageIndex,
  rules: PassageRules,
  vector: string,
) {
  const started = performance.now();
  const candidates = await semanticCandidates(
    tx,
    scope,
    index,
    eligiblePassages(scope, rules),
    vector,
    false,
  );
  return {
    rows: candidates.map(({ id, rank }) => ({ id, score: rank })),
    latencyMs: performance.now() - started,
  };
}
