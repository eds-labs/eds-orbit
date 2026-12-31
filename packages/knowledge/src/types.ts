import type { DbTx } from "@orbit/db";
export type Scope = { workspaceId: string; projectId: string; userId: string };
/** What a knowledge change invalidated, as impact handlers receive it. */
export type KnowledgeImpact = {
  sourceId: string;
  reason: string;
  factId?: string;
  /** True when the source or document was purged, not only invalidated. */
  purge: boolean;
  /** Evidence packs the engine marked invalidated (or purged). */
  evidenceIds: readonly string[];
  /**
   * True when one document of the source changed, not the source. Records
   * then relate to the change only through `evidenceIds`; a handler must not
   * match them by `sourceId`.
   */
  documentScoped?: true;
};
/** Dependent records a handler invalidated, reported in the engine's result. */
export type ImpactResult = { contentIds?: readonly string[] };
/**
 * Reacts to a knowledge change inside the caller's transaction (WP3.1). The
 * engine never writes another module's records; modules register a handler
 * and the platform passes every registered handler into each engine call.
 */
export type ImpactHandler = (
  tx: DbTx,
  s: Scope,
  impact: KnowledgeImpact,
) => Promise<ImpactResult | void>;
export const RETRIEVER_VERSION = "hybrid-rrf-v2";
export const HYBRID_EVALUATION_RANKING = "hybrid_rrf_v2";
export const EMBEDDING_PROFILE = "openai:text-embedding-3-small:1536:chunk-v1";
export const CHUNK_VERSION = "structure-v1";
export const LIMITS = {
  maxBytes: 2_000_000,
  maxChunks: 500,
  candidates: 40,
  topK: 8,
  maxPerDocument: 3,
  contextTokens: 6000,
};
export type Purpose = "public" | "internal";
/**
 * The audience that lets every module use a source (WP3.5). A source without
 * `audiences` has it implicitly, so existing sources keep their behaviour.
 */
export const ALL_AUDIENCES = "all";
export type SourceData = {
  status: "active" | "paused" | "revoked";
  generation: number;
  publicUse: boolean;
  modelUse: boolean;
  authority: "official" | "website" | "research" | "generated";
  maxAgeHours: number;
  allowedOrigins: string[];
  allowedPaths: string[];
  embargoUntil?: string;
  /**
   * Module ids that may retrieve this source, or `["all"]` (WP3.5). Absent
   * means all modules. It is not part of the index manifest and changing it
   * keeps the source generation, so it never invalidates an index.
   */
  audiences?: string[];
  /** The source kind; `verified_facts` holds reviewed facts and their quotes. */
  type?: string;
};
export type FactInput = {
  id?: string;
  key: string;
  value: string;
  valueType: "text" | "decimal" | "date" | "status" | "url";
  currency?: string;
  unit?: string;
  language: string;
  market?: string;
  sourceId: string;
  validFrom: string;
  validUntil?: string;
  status: "candidate" | "verified";
  publicUse: boolean;
  modelUse: boolean;
  supersedesId?: string;
  resolveConflictIds?: string[];
};
export type FactData = Omit<FactInput, "status"> & {
  verifiedBy: string | null;
  verifiedAt: string | null;
  sourceGeneration: number;
  recordedAt: string;
  status: "candidate" | "verified" | "conflicting" | "superseded" | "revoked";
  reviewReason?: "source_changed";
};
export type ChunkInput = {
  position: number;
  heading: string;
  anchor: string;
  text: string;
  chunkHash: string;
  tokenEstimate: number;
};
export type EvidenceItem = {
  chunkId: string;
  documentVersionId: string;
  sourceId: string;
  sourceGeneration: number;
  authority: string;
  title: string;
  text: string;
  anchor: string;
  canonicalUrl: string | null;
  score: number;
  reasons: string[];
  publicUse: boolean;
  modelUse: boolean;
  fetchedAt: string;
  validUntil: string | null;
};
export type EvidenceFact = {
  id: string;
  version: number;
  key: string;
  value: string;
  valueType: string;
  currency?: string;
  unit?: string;
  sourceId: string;
  sourceGeneration: number;
  validFrom: string;
  validUntil?: string;
  publicUse: boolean;
  modelUse: boolean;
};
export type EvidenceData = {
  status: "ready" | "insufficient_evidence" | "invalidated";
  purpose: Purpose;
  forModel: boolean;
  query: string;
  language: string;
  at: string;
  createdAt: string;
  generation: number;
  retrieverVersion: string;
  indexProfile: string;
  indexId?: string;
  indexGeneration?: number;
  mode: "hybrid" | "lexical_degraded";
  facts: EvidenceFact[];
  items: EvidenceItem[];
  gaps: string[];
  excluded: { sourceId: string; reason: string }[];
  hash: string;
  durationMs: number;
  estimatedTokens: number;
  /** The module that retrieved this evidence; absent for shared-only retrieval. */
  consumer?: string;
};
export type IngestInput = {
  sourceId: string;
  externalId: string;
  title: string;
  text: string;
  mimeType: string;
  language: string;
  expectedGeneration?: number;
  canonicalUrl?: string;
  validFrom?: string;
  validUntil?: string;
  sourceUpdatedAt?: string;
  embeddings?: number[][];
  profile?: string;
  /**
   * The change concerns this document only (site runs): it reaches only the
   * evidence citing the document's previous version and leaves the source's
   * facts and everything else built on the source alone.
   */
  documentScoped?: boolean;
};
export type RetrieveInput = {
  query: string;
  purpose: Purpose;
  at?: string | Date;
  language?: string;
  factKeys?: string[];
  sourceIds?: string[];
  market?: string;
  queryVector?: number[];
  profile?: string;
  forModel?: boolean;
  topK?: number;
  /**
   * The consumer module (WP3.5). Only sources whose audiences include it, or
   * all modules, are eligible. Without it, only sources open to all modules
   * are eligible, so a caller that names no module never reads a restricted
   * source.
   */
  consumer?: string;
};
export class KnowledgeError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
