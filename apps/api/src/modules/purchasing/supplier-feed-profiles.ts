import { randomUUID } from "node:crypto";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  type RunSupplierFeed,
  type SetSupplierFeedProfile,
  type SupplierFeedKind,
  type SupplierFeedProfile,
  type SupplierFeedRun,
  supplierFeedFixtureByteLimit,
  supplierFeedKind,
  supplierFeedRun,
  supplierPriceFeedConfig,
  supplierStockFeedConfig,
} from "../../../../../packages/schemas/src/supplier-feed-profiles.ts";
import { supplierCsvByteLimit } from "../../../../../packages/schemas/src/supplier-import-preview.ts";
import { fileRow, filesConfig } from "../../platform/files/files.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { audit, data, DomainError, hash } from "../../shared.ts";
import { purchasingArticleReferences } from "../inventory/contract.ts";
import { STOCK_SETTINGS } from "./permissions.ts";
import { requireSupplierImportActor } from "./supplier-import-batches.ts";
import { assertActiveImportSupplier } from "./supplier-import-preview.ts";

export const SUPPLIER_FEED_TOPIC = "purchasing_supplier_feed";

export const supplierFeedScope = ({
  workspaceId,
  projectId,
}: Pick<Scope, "workspaceId" | "projectId">) => ({ workspaceId, projectId });

type StoredProfile = Prisma.PurchasingSupplierFeedProfileGetPayload<object>;
type StoredRun = { id: string; createdAt: Date; data: Prisma.JsonValue };

export function supplierFeedsAvailable() {
  const config = loadConfig();
  return (
    config.EXECUTION_MODE === "test" &&
    config.FILES_BACKEND === "database" &&
    filesConfig() !== null
  );
}

export function assertSupplierFeedAvailable() {
  if (!supplierFeedsAvailable())
    throw new DomainError("SUPPLIER_FEED_UNAVAILABLE", 404);
}

export async function assertSupplierFeedNotPaused(tx: DbTx, scope: Scope) {
  const project = await tx.project.findFirstOrThrow({
    where: { id: scope.projectId, workspaceId: scope.workspaceId },
    select: { paused: true },
  });
  if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
}

export async function supplierFeedActor(tx: DbTx, scope: Scope) {
  const actor = await requireSupplierImportActor(tx, scope, STOCK_SETTINGS);
  await purchasingArticleReferences(tx, actor, []);
  return actor;
}

export async function supplierFeedFile(
  tx: DbTx,
  scope: Scope,
  fileId: string,
  config: SupplierFeedProfile["config"],
) {
  const file = await fileRow(tx, scope, fileId);
  if (file.moduleId !== "purchasing") throw new DomainError("NOT_FOUND", 404);
  const format = config.format ?? "csv";
  const mime = config.transport
    ? "text/plain"
    : format === "xml"
      ? "application/xml"
      : "text/csv";
  if (file.mime !== mime || file.size < 1)
    throw new DomainError("SUPPLIER_FEED_FILE_INVALID", 422);
  const limit = config.transport
    ? supplierFeedFixtureByteLimit
    : supplierCsvByteLimit;
  if (file.size > limit)
    throw new DomainError(
      config.transport
        ? "SUPPLIER_FEED_FIXTURE_TOO_LARGE"
        : format === "xml"
          ? "SUPPLIER_XML_TOO_LARGE"
          : "SUPPLIER_CSV_TOO_LARGE",
      413,
    );
  return file;
}

export function parseSupplierFeedConfig(
  kind: SupplierFeedKind,
  input: unknown,
) {
  const result = (
    kind === "stock" ? supplierStockFeedConfig : supplierPriceFeedConfig
  ).safeParse(input);
  if (!result.success)
    throw new DomainError("SUPPLIER_FEED_CONFIG_INVALID", 422);
  return result.data;
}

export function supplierFeedRunView(row: StoredRun): SupplierFeedRun {
  const payload = data(row);
  const error = payload.error;
  const parsed = supplierFeedRun.safeParse({
    id: row.id,
    status: payload.status,
    attempts: payload.attempts,
    queuedAt: row.createdAt.toISOString(),
    errorCode:
      ["blocked_dependency", "retry_scheduled", "failed"].includes(
        payload.status,
      ) &&
      typeof error === "string" &&
      /^[A-Z0-9_]{1,100}$/.test(error)
        ? error
        : null,
  });
  if (!parsed.success) throw new DomainError("SUPPLIER_FEED_RUN_INVALID", 409);
  return parsed.data;
}

async function view(
  tx: DbTx,
  scope: Scope,
  profile: StoredProfile,
): Promise<SupplierFeedProfile> {
  const file = await tx.file.findFirst({
    where: {
      ...supplierFeedScope(scope),
      id: profile.fileId,
      moduleId: "purchasing",
      deletedAt: null,
    },
    select: { name: true },
  });
  const lastRun = await tx.entity.findFirst({
    where: {
      ...supplierFeedScope(scope),
      kind: "jobs",
      AND: [
        { data: { path: ["topic"], equals: SUPPLIER_FEED_TOPIC } },
        { data: { path: ["resourceId"], equals: profile.id } },
      ],
    },
    select: { id: true, createdAt: true, data: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const kind = supplierFeedKind.parse(profile.kind);
  return {
    id: profile.id,
    kind,
    fileId: profile.fileId,
    fileName: file?.name ?? null,
    version: profile.version,
    enabled: profile.enabled,
    intervalMinutes: profile.intervalMinutes,
    config: parseSupplierFeedConfig(kind, profile.config),
    nextFetchAt: profile.nextFetchAt?.toISOString() ?? null,
    updatedAt: profile.updatedAt.toISOString(),
    lastRun: lastRun ? supplierFeedRunView(lastRun) : null,
  };
}

export async function listSupplierFeedProfiles(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
) {
  const where = supplierFeedScope(scope);
  const supplier = await tx.purchasingSupplier.findFirst({
    where: { ...where, id: supplierId },
    select: { id: true },
  });
  if (!supplier) throw new DomainError("NOT_FOUND", 404);
  const rows = await tx.purchasingSupplierFeedProfile.findMany({
    where: { ...where, supplierId },
    orderBy: { kind: "asc" },
  });
  const profiles: SupplierFeedProfile[] = [];
  for (const row of rows) profiles.push(await view(tx, scope, row));
  return { available: supplierFeedsAvailable(), profiles };
}

export async function setSupplierFeedProfile(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  kind: SupplierFeedKind,
  input: SetSupplierFeedProfile,
) {
  assertSupplierFeedAvailable();
  const actor = await supplierFeedActor(tx, scope);
  await assertActiveImportSupplier(tx, actor, supplierId);
  const config = parseSupplierFeedConfig(kind, input.config);
  await supplierFeedFile(tx, actor, input.fileId, config);
  const where = { ...supplierFeedScope(actor), supplierId, kind };
  const existing = await tx.purchasingSupplierFeedProfile.findFirst({ where });
  if ((existing?.version ?? 0) !== input.expectedVersion)
    throw new DomainError("VERSION_CONFLICT", 409);
  const updatedAt = new Date();
  const values = {
    fileId: input.fileId,
    enabled: input.enabled,
    intervalMinutes: input.intervalMinutes,
    config,
    configuredBy: actor.userId,
    nextFetchAt: input.enabled ? updatedAt : null,
    updatedAt,
  };
  const row = existing
    ? await tx.purchasingSupplierFeedProfile.update({
        where: { id: existing.id, version: input.expectedVersion },
        data: { ...values, version: { increment: 1 } },
      })
    : await tx.purchasingSupplierFeedProfile.create({
        data: { ...where, ...values, id: randomUUID(), version: 1 },
      });
  if (input.enabled) {
    await tx.project.updateMany({
      where: {
        id: actor.projectId,
        workspaceId: actor.workspaceId,
        workDueAt: { gt: updatedAt },
      },
      data: { workDueAt: updatedAt },
    });
  }
  await audit(tx, actor, "purchasing.feed.profile_saved", row.id, {
    supplierId,
    kind,
    version: row.version,
    enabled: row.enabled,
  });
  return view(tx, actor, row);
}

export async function enqueueSupplierFeed(
  tx: DbTx,
  scope: Scope,
  profile: Pick<StoredProfile, "id" | "version">,
  key: string,
  trigger: "manual" | "scheduled",
  scheduledAt: Date,
  requestHash?: string,
) {
  return enqueue(tx, scope, SUPPLIER_FEED_TOPIC, profile.id, key, new Date(), {
    profileVersion: String(profile.version),
    scheduledAt: scheduledAt.toISOString(),
    trigger,
    ...(requestHash ? { requestHash } : {}),
  });
}

export async function runSupplierFeed(
  tx: DbTx,
  scope: Scope,
  supplierId: string,
  kind: SupplierFeedKind,
  input: RunSupplierFeed,
) {
  assertSupplierFeedAvailable();
  const actor = await supplierFeedActor(tx, scope);
  const key = `purchasing-supplier-feed:manual:${input.requestId}`;
  const requestHash = hash({
    supplierId,
    kind,
    expectedVersion: input.expectedVersion,
  });
  const where = supplierFeedScope(actor);
  const existing = await tx.entity.findFirst({
    where: {
      ...where,
      kind: "jobs",
      AND: [
        { data: { path: ["topic"], equals: SUPPLIER_FEED_TOPIC } },
        { data: { path: ["idempotencyKey"], equals: key } },
      ],
    },
  });
  if (existing) {
    if (data(existing).requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return supplierFeedRunView(existing);
  }
  await assertSupplierFeedNotPaused(tx, actor);
  await assertActiveImportSupplier(tx, actor, supplierId);
  const profile = await tx.purchasingSupplierFeedProfile.findFirst({
    where: { ...where, supplierId, kind },
  });
  if (!profile) throw new DomainError("NOT_FOUND", 404);
  if (profile.version !== input.expectedVersion)
    throw new DomainError("VERSION_CONFLICT", 409);
  const config = parseSupplierFeedConfig(kind, profile.config);
  await supplierFeedFile(tx, actor, profile.fileId, config);
  const job = await enqueueSupplierFeed(
    tx,
    actor,
    profile,
    key,
    "manual",
    new Date(),
    requestHash,
  );
  await audit(tx, actor, "purchasing.feed.run_queued", profile.id, {
    supplierId,
    kind,
    jobId: job.id,
    version: profile.version,
  });
  return supplierFeedRunView(job);
}
