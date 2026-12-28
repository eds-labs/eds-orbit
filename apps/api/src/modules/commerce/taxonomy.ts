import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  attributeMapping, categoryMapping, taxonomy, taxonomyChunk, taxonomyReport, taxonomyReceipt,
} from "../../../../../packages/schemas/src/commerce-content.ts";
import { technicalUnit } from "../../../../../packages/module-contracts/src/item-attributes.ts";
import { z } from "zod";
import { commerceNativeTaxonomy } from "../inventory/contract.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { commerceTenant } from "./contract.ts";
import { commerceConflict, commerceNotFound } from "./records.ts";

type Report = Prisma.CommerceTaxonomyReportGetPayload<object>;
type Taxonomy = z.infer<typeof taxonomy>;
type Chunk = z.infer<typeof taxonomyChunk>;
const chunksSchema = z.record(z.string(), taxonomyChunk);
const empty: Taxonomy = { categories: [], attributes: [] };
const invalid = () => new DomainError("COMMERCE_TAXONOMY_INVALID", 422);
const whereFor = (scope: Scope, channelId: string) => ({ ...commerceTenant(scope), channelId });

export function reportView(report: Report) {
  return taxonomyReceipt.parse({
    ...report, sequence: String(report.sourceSequence), received: Object.keys(chunksSchema.parse(report.chunks)).length,
    complete: report.taxonomy !== null,
  });
}

export async function activeTaxonomy(tx: DbTx, scope: Scope, channelId: string) {
  const report = await tx.commerceTaxonomyReport.findFirst({
    where: { ...whereFor(scope, channelId), status: "confirmed" }, orderBy: { sourceSequence: "desc" },
  });
  return { revision: report?.sourceRevision ?? null, sequence: report?.sourceSequence ?? 0n, taxonomy: report ? taxonomy.parse(report.taxonomy) : empty };
}

function mergedDefinitions<T extends { id: string }>(base: T[], changed: T[], removed: string[]) {
  const incoming = new Set(changed.map(({ id }) => id));
  const retired = new Set(removed);
  if (incoming.size !== changed.length || retired.size !== removed.length || removed.some((id) => incoming.has(id))) throw invalid();
  return [...base.filter(({ id }) => !incoming.has(id) && !retired.has(id)), ...changed].sort((a, b) => a.id.localeCompare(b.id));
}

function validateHierarchy(current: Taxonomy) {
  const categories = new Map(current.categories.map((row) => [row.id, row]));
  const checked = new Set<string>();
  for (const { id } of categories.values()) {
    const path = new Set<string>();
    let cursor: string | null = id;
    while (cursor && !checked.has(cursor)) {
      const row = categories.get(cursor);
      if (!row || path.has(cursor)) throw invalid();
      path.add(cursor);
      cursor = row.parentId;
    }
    for (const visited of path) checked.add(visited);
  }
  if (current.attributes.some((entry) => entry.categoryIds.some((id) => !categories.has(id)))) throw invalid();
}

export async function receiveTaxonomy(tx: DbTx, scope: Scope, channelId: string, input: z.infer<typeof taxonomyReport>) {
  const { reportId, sourceRevision, sequence, mode, baseRevision, part, parts, ...data } = input;
  const sourceSequence = BigInt(sequence);
  const channel = whereFor(scope, channelId);
  const report = await tx.commerceTaxonomyReport.findFirst({
    where: { ...channel, OR: [{ id: reportId }, { sourceSequence }, { sourceRevision }] },
  });
  const chunks = chunksSchema.parse(report?.chunks ?? {});
  if (report) {
    if (report.id !== reportId || report.sourceSequence !== sourceSequence || report.sourceRevision !== sourceRevision
        || report.mode !== mode || report.baseRevision !== baseRevision || report.parts !== parts) throw commerceConflict();
    if (chunks[part]) {
      if (hash(chunks[part]) !== hash(data)) throw commerceConflict();
      return reportView(report);
    }
    if (report.status !== "pending") throw commerceConflict();
  }
  const active = await activeTaxonomy(tx, scope, channelId);
  if (sourceSequence <= active.sequence || (mode === "delta" && baseRevision !== active.revision)) throw commerceConflict();
  if (!report && await tx.commerceTaxonomyReport.count({ where: { ...channel, status: "pending" } }) >= 20)
    throw new DomainError("COMMERCE_PENDING_TAXONOMY_LIMIT", 422);
  chunks[part] = data;
  if (Buffer.byteLength(JSON.stringify(chunks)) > 2 * 1024 * 1024)
    throw new DomainError("COMMERCE_TAXONOMY_SIZE_LIMIT", 422);
  let candidate: Taxonomy | undefined;
  if (Object.keys(chunks).length === parts) {
    const ordered: Chunk[] = Object.values(chunks);
    const base = mode === "delta" ? active.taxonomy : empty;
    const merged = taxonomy.safeParse({
      categories: mergedDefinitions(base.categories, ordered.flatMap((chunk) => chunk.categories), ordered.flatMap((chunk) => chunk.removedCategoryIds)),
      attributes: mergedDefinitions(base.attributes, ordered.flatMap((chunk) => chunk.attributes), ordered.flatMap((chunk) => chunk.removedAttributeIds)),
    });
    if (!merged.success) throw invalid();
    candidate = merged.data;
    validateHierarchy(candidate);
  }
  const row = report
    ? await tx.commerceTaxonomyReport.update({ where: { workspaceId_projectId_channelId_id: { ...channel, id: report.id } }, data: { chunks, taxonomy: candidate } })
    : await tx.commerceTaxonomyReport.create({ data: { ...channel, id: reportId, sourceRevision, sourceSequence, mode, baseRevision, parts, chunks, taxonomy: candidate } });
  if (candidate) await audit(tx, scope, "commerce.taxonomy.proposed", row.id, { channelId, sequence });
  return reportView(row);
}

export async function decideTaxonomy(tx: DbTx, scope: Scope, channelId: string, reportId: string, accept: boolean) {
  const channel = whereFor(scope, channelId);
  const row = await tx.commerceTaxonomyReport.findFirst({ where: { ...channel, id: reportId } });
  if (!row) throw commerceNotFound();
  if (row.status !== "pending" || (accept && !row.taxonomy)) throw commerceConflict();
  const active = await activeTaxonomy(tx, scope, channelId);
  if (accept && (row.sourceSequence <= active.sequence || (row.mode === "delta" && row.baseRevision !== active.revision))) throw commerceConflict();
  const updated = await tx.commerceTaxonomyReport.update({
    where: { workspaceId_projectId_channelId_id: { ...channel, id: reportId } },
    data: { status: accept ? "confirmed" : "rejected", confirmedAt: accept ? new Date() : null },
  });
  if (accept) await tx.commerceTaxonomyReport.updateMany({
    where: { ...channel, status: "pending", sourceSequence: { lt: row.sourceSequence } }, data: { status: "rejected" },
  });
  await audit(tx, scope, accept ? "commerce.taxonomy.confirmed" : "commerce.taxonomy.rejected", reportId, { channelId });
  return reportView(updated);
}

export function mappingValidity(kind: "category" | "attribute", raw: unknown, current: Taxonomy) {
  if (kind === "category") {
    const data = categoryMapping.parse(raw);
    return data.ids.every((id) => current.categories.some((row) => row.id === id));
  }
  const data = attributeMapping.parse(raw);
  return data.targets.every(({ id, options, expectedKind, expectedUnit }) => {
    const definition = current.attributes.find((row) => row.id === id);
    return definition && (!expectedKind || definition.kind === expectedKind)
      && (!expectedUnit || (definition.unitCode && technicalUnit(expectedUnit)?.dimension === technicalUnit(definition.unitCode)?.dimension))
      && options.every(({ externalId }) => definition.options.some((option) => option.id === externalId));
  });
}

export async function writeMappings(
  tx: DbTx, scope: Scope, channelId: string, kind: "category" | "attribute",
  entries: { nativeId: string; expectedRevision: number; data: unknown }[],
) {
  const where = whereFor(scope, channelId);
  const ids = entries.map(({ nativeId }) => nativeId);
  const [native, active, existing] = await Promise.all([
    commerceNativeTaxonomy(tx, scope, kind, { ids }), activeTaxonomy(tx, scope, channelId),
    tx.commerceTaxonomyMapping.findMany({ where: { ...where, kind, nativeId: { in: ids } } }),
  ]);
  if (native.length !== ids.length) throw commerceNotFound();
  for (const input of entries) {
    const identity = { ...where, kind, nativeId: input.nativeId };
    const previous = existing.find((row) => row.nativeId === input.nativeId);
    if ((previous?.revision ?? 0) !== input.expectedRevision) throw commerceConflict();
    const data = kind === "category" ? categoryMapping.parse(input.data ?? { ids: [], primaryId: null })
      : { targets: attributeMapping.parse(input.data ?? { targets: [] }).targets.map(({ id, options }) => ({
        id, options, expectedKind: active.taxonomy.attributes.find((entry) => entry.id === id)?.kind,
        expectedUnit: active.taxonomy.attributes.find((entry) => entry.id === id)?.unitCode,
      })) };
    if (!mappingValidity(kind, data, active.taxonomy)) throw invalid();
    if ("targets" in data) {
      const source = native.find((row) => row.id === input.nativeId)!;
      for (const target of data.targets) {
        const definition = active.taxonomy.attributes.find(({ id }) => id === target.id)!;
        if (definition.kind !== source.kind || (source.kind === "measurement"
          && (!source.unitCode || technicalUnit(source.unitCode)?.dimension !== technicalUnit(definition.unitCode!)?.dimension))
          || target.options.some(({ nativeId }) => !source.options.some(({ id }) => id === nativeId))) throw invalid();
      }
    }
    await tx.commerceTaxonomyMapping.upsert({
      where: { workspaceId_projectId_channelId_kind_nativeId: identity },
      create: { ...identity, data }, update: { data, revision: { increment: 1 } },
    });
  }
  await audit(tx, scope, "commerce.taxonomy.mappings_changed", channelId, { kind, nativeIds: ids });
  return { changed: ids.length };
}
