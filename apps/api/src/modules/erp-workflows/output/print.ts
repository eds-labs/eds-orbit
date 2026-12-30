import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  outputId,
  printJobView,
  printRouteInput,
  type PrintAck,
  type PrintClaim,
  type PrintDocumentKind,
  type PrintJobView,
  type PrintLocation,
  type PrintReconcile,
  type PrintRouteInput,
} from "../../../../../../packages/schemas/src/erp-document-output.ts";
import {
  DomainError,
  audit,
  create,
  entity,
  hash,
  list,
  update,
} from "../../../platform/shared.ts";
import { moduleScope } from "../../../platform/tenancy/module-roles.ts";
import { assertSalesPickStockAccess } from "../../inventory/contract.ts";
import { assertDispatchTransportRead } from "../../logistics/contract.ts";
import { requirePrintTestExecutor } from "./access.ts";
import { tenant } from "../action-contract.ts";
import {
  assertPrintSourceAccess,
  printPdfHash,
  readCurrentLabel,
  resolvePrintArtifact,
  type PrintSource,
} from "./artifacts.ts";

import {
  ERP_PRINT_ARTIFACT_KIND as artifacts,
  ERP_PRINT_JOB_KIND as jobs,
  ERP_PRINT_REQUEST_KIND as requests,
  ERP_PRINT_ROUTE_KIND as routes,
} from "./kinds.ts";
const leaseMs = 10 * 60 * 1000;

const routeData = z.object({ route: printRouteInput });
const jobData = printJobView.omit({ id: true, createdAt: true }).extend({
  artifactId: outputId.optional(),
  labelFileId: outputId.optional(),
  routeId: outputId.optional(),
  routeRevision: z.int().positive().optional(),
  fingerprint: z.string(),
  claimedBy: z.string().optional(),
});
const requestData = z.object({
  operationKey: z.string(),
  signature: z.string(),
  jobIds: z.array(outputId),
});
type JobData = z.infer<typeof jobData>;
type Row = Awaited<ReturnType<typeof entity>>;

export async function listPrintRoutes(tx: DbTx, scope: Scope) {
  return (await list(tx, scope, routes)).map(({ id, version, data }) => ({
    id,
    revision: version,
    ...routeData.parse(data),
  }));
}

export async function savePrintRoute(
  tx: DbTx,
  scope: Scope,
  route: PrintRouteInput,
  edit?: { id: string; expectedRevision: number },
) {
  const entries = await listPrintRoutes(tx, scope);
  if (
    entries.some(
      ({ id, route: existing }) =>
        id !== edit?.id &&
        existing.document === route.document &&
        existing.site === route.site &&
        existing.workplace === route.workplace,
    )
  )
    throw new DomainError("ERP_PRINT_ROUTE_CONFLICT", 409);
  const old = edit && (await entity(tx, scope, routes, edit.id));
  if (old && old.version !== edit?.expectedRevision)
    throw new DomainError("VERSION_CONFLICT", 409);
  const saved = old
    ? await update(tx, scope, old, { route })
    : await create(tx, scope, routes, { route });
  await audit(tx, scope, "erp.print.route_saved", saved.id, {
    revision: saved.version,
  });
  return { id: saved.id, revision: saved.version, route };
}

export async function resolvePrintRoute(
  tx: DbTx,
  scope: Scope,
  kind: PrintDocumentKind,
  location: PrintLocation,
) {
  const entries = (await listPrintRoutes(tx, scope)).filter(
    ({ route }) => route.document === kind && route.site === location.site,
  );
  const exact = location.workplace
    ? entries.filter(({ route }) => route.workplace === location.workplace)
    : [];
  const matches = exact.length
    ? exact
    : entries.filter(({ route }) => !route.workplace);
  const selected = matches.length === 1 ? matches[0] : undefined;
  const routing = selected?.route ?? null;
  let errorCode = null;
  if (!routing)
    errorCode = matches.length
      ? "ERP_PRINT_ROUTE_CONFLICT"
      : "ERP_PRINT_ROUTE_REQUIRED";
  else if (!routing.available) errorCode = "ERP_PRINT_PRINTER_UNAVAILABLE";
  else if (routing.format !== "pdf") errorCode = "ERP_PRINT_FORMAT_UNAVAILABLE";
  else if (kind !== "label" && routing.paper.startsWith("label_"))
    errorCode = "ERP_PRINT_PAPER_UNSUPPORTED";
  return {
    routing,
    routeId: selected?.id,
    routeRevision: selected?.revision,
    errorCode,
  };
}

function effectiveData(row: Row, now = new Date()): JobData {
  const data = jobData.parse(row.data);
  const current = data.attempts.at(-1);
  if (
    data.state !== "claimed" ||
    !current ||
    current.expiresAt > now.toISOString()
  )
    return data;
  return {
    ...data,
    state: "unknown",
    errorCode: "ERP_PRINT_RESULT_UNKNOWN",
    attempts: [
      ...data.attempts.slice(0, -1),
      { ...current, state: "unknown", recordedAt: current.expiresAt },
    ],
  };
}

function publicJob(row: Row): PrintJobView {
  const {
    artifactId: _artifact,
    labelFileId: _label,
    routeId: _route,
    routeRevision: _revision,
    fingerprint: _fingerprint,
    claimedBy: _actor,
    ...data
  } = effectiveData(row);
  return { id: row.id, createdAt: row.createdAt.toISOString(), ...data };
}

async function findOperation(
  tx: DbTx,
  scope: Scope,
  operationKey: string,
  signature: string,
) {
  const row = await tx.entity.findFirst({
    where: {
      ...tenant(scope),
      kind: requests,
      data: { path: ["operationKey"], equals: operationKey },
    },
  });
  if (!row) return null;
  const saved = requestData.parse(row.data);
  if (saved.signature !== signature)
    throw new DomainError("ERP_PRINT_REQUEST_CONFLICT", 409);
  return Promise.all(
    saved.jobIds.map(async (id) =>
      publicJob(await entity(tx, scope, jobs, id)),
    ),
  );
}

export async function queuePrint(
  tx: DbTx,
  scope: Scope,
  operationKey: string,
  location: PrintLocation,
  sources: PrintSource[],
  workflowRunId?: string,
) {
  for (const { kind } of sources)
    await assertPrintSourceAccess(tx, scope, kind);
  const signature = hash({ location, sources });
  const previous = await findOperation(tx, scope, operationKey, signature);
  if (previous) {
    if (!operationKey.startsWith("workflow:")) return previous;
    return Promise.all(
      previous.map(async (job) => {
        if (job.state !== "failed") return job;
        const latest = await tx.entity.findFirst({
          where: {
            ...tenant(scope),
            kind: jobs,
            data: {
              path: ["fingerprint"],
              equals: hash({
                kind: job.kind,
                sourceId: job.sourceId,
                sha256: job.sha256,
              }),
            },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        return latest ? publicJob(latest) : job;
      }),
    );
  }
  const result = [];
  for (const source of sources) {
    const routing = await resolvePrintRoute(tx, scope, source.kind, location);
    const template = routing.routing?.template ?? "native";
    const artifact = await resolvePrintArtifact(tx, scope, source, template);
    const sha256 = printPdfHash(artifact.bytes);
    const fingerprint = hash({
      kind: source.kind,
      sourceId: source.sourceId,
      sha256,
    });
    const existing = await tx.entity.findFirst({
      where: {
        ...tenant(scope),
        kind: jobs,
        data: { path: ["fingerprint"], equals: fingerprint },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (existing) {
      result.push(publicJob(existing));
      continue;
    }
    const stored =
      source.kind === "label"
        ? undefined
        : await create(tx, scope, artifacts, {
            bytes: artifact.bytes.toString("base64"),
          });
    const data: JobData = {
      kind: source.kind,
      sourceId: source.sourceId,
      reference: artifact.reference,
      filename: artifact.filename,
      sha256,
      location,
      ...routing,
      template,
      artifactId: stored?.id,
      fingerprint,
      labelFileId: artifact.labelFileId,
      sourceVersion: artifact.sourceVersion,
      documentLanguage: artifact.documentLanguage,
      pickState: artifact.pickState,
      workflowRunId,
      state: routing.errorCode ? "blocked" : "queued",
      reprintOf: null,
      attempts: [],
    };
    const job = await create(tx, scope, jobs, clean(data));
    await audit(tx, scope, "erp.print.queued", job.id, {
      kind: data.kind,
      sourceId: data.sourceId,
      state: data.state,
    });
    result.push(publicJob(job));
  }
  await create(tx, scope, requests, {
    operationKey,
    signature,
    jobIds: result.map(({ id }) => id),
    ...(workflowRunId && { workflowRunId }),
  });
  return result;
}

function clean(data: JobData): Record<string, unknown> {
  return JSON.parse(JSON.stringify(data));
}

async function saveJob(
  tx: DbTx,
  scope: Scope,
  row: Row,
  data: JobData,
  action: string,
) {
  const saved = await update(tx, scope, row, clean(data));
  await audit(tx, scope, `erp.print.${action}`, row.id, {
    state: data.state,
    attemptId: data.attempts.at(-1)?.id,
  });
  return publicJob(saved);
}

export async function listPrintJobs(tx: DbTx, scope: Scope, before?: Date) {
  const visible = new Set<PrintDocumentKind>([
    "delivery",
    "confirmation",
    "invoice",
  ]);
  for (const [kind, assert] of [
    [
      "label",
      () => assertDispatchTransportRead(tx, moduleScope(scope, "logistics")),
    ],
    ["pick_list", () => assertSalesPickStockAccess(tx, scope)],
  ] as const) {
    try {
      await assert();
      visible.add(kind);
    } catch (error) {
      if (!(error instanceof DomainError) || ![403, 404].includes(error.status))
        throw error;
    }
  }
  const rows = await tx.entity.findMany({
    where: {
      ...tenant(scope),
      kind: jobs,
      ...(before && { createdAt: { lt: before } }),
      OR: [...visible].map((kind) => ({
        data: { path: ["kind"], equals: kind },
      })),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
  });
  return rows.map(publicJob);
}

export async function hasStationPrintWork(
  tx: DbTx,
  scope: Scope,
  location: { site: string; workplace: string },
) {
  return !!await tx.entity.findFirst({
    where: {
      ...tenant(scope),
      kind: jobs,
      AND: [
        { data: { path: ["location", "site"], equals: location.site } },
        { data: { path: ["location", "workplace"], equals: location.workplace } },
        { OR: ["queued", "claimed", "accepted", "unknown"].map((state) => ({
          data: { path: ["state"], equals: state },
        })) },
      ],
    },
    select: { id: true },
  });
}

export async function listStationPrintStatus(
  tx: DbTx,
  scope: Scope,
  location: { site: string; workplace: string },
  sources: { kind: "label" | "delivery"; sourceId: string; labelFileId?: string }[],
) {
  const result = [];
  for (const source of sources) {
    await assertPrintSourceAccess(tx, scope, source.kind);
    const row = await tx.entity.findFirst({
      where: {
        ...tenant(scope),
        kind: jobs,
        AND: [
          { data: { path: ["kind"], equals: source.kind } },
          { data: { path: ["sourceId"], equals: source.sourceId } },
          { data: { path: ["location", "site"], equals: location.site } },
          { data: { path: ["location", "workplace"], equals: location.workplace } },
          ...(source.labelFileId ? [{
            data: { path: ["labelFileId"], equals: source.labelFileId },
          }] : []),
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (row) result.push({ kind: source.kind, sourceId: source.sourceId, id: row.id, state: effectiveData(row).state });
  }
  return result;
}

async function readJob(tx: DbTx, scope: Scope, id: string) {
  const row = await entity(tx, scope, jobs, id);
  const data = effectiveData(row);
  await assertPrintSourceAccess(tx, scope, data.kind);
  return { row, data };
}

export async function inspectPrintJob(tx: DbTx, scope: Scope, id: string) {
  return publicJob((await readJob(tx, scope, id)).row);
}

export type PrintDevice = {
  stationId: string;
  deviceId: string;
  site: string;
  routes: Record<string, string>;
};

async function checkDeviceRoute(
  tx: DbTx,
  scope: Scope,
  data: JobData,
  device: PrintDevice,
) {
  const routeId = device.routes[data.kind];
  if (
    !routeId ||
    data.location.workplace !== device.stationId ||
    data.location.site !== device.site
  )
    throw new DomainError("NOT_FOUND", 404);
  const route = await resolvePrintRoute(tx, scope, data.kind, data.location);
  if (
    route.routeId !== routeId ||
    route.errorCode ||
    route.routing?.format !== "pdf" ||
    route.routing.template !== data.template ||
    (data.routeId &&
      (data.routeId !== routeId || data.routeRevision !== route.routeRevision))
  )
    throw new DomainError(route.errorCode ?? "ERP_PRINT_ROUTE_CHANGED", 409);
  return route;
}

async function requireBrowserPrint(tx: DbTx, scope: Scope, data: JobData) {
  const workplace = outputId.safeParse(data.location.workplace);
  if (
    workplace.success &&
    (await tx.packWorkstation.findFirst({
      where: { ...tenant(scope), id: workplace.data },
      select: { id: true },
    }))
  )
    throw new DomainError("ERP_PRINT_DEVICE_REQUIRED", 409);
}

function requirePrintDeviceAttempt(
  data: JobData,
  attemptId: string,
  device: PrintDevice,
) {
  const attempt = data.attempts.at(-1);
  if (
    attempt?.id !== attemptId ||
    attempt.executor !== "device" ||
    attempt.deviceId !== device.deviceId ||
    attempt.stationId !== device.stationId
  )
    throw new DomainError("ERP_PRINT_ATTEMPT_CHANGED", 409);
  return attempt;
}

export async function inspectDevicePrint(
  tx: DbTx,
  scope: Scope,
  id: string,
  device: PrintDevice,
) {
  const { row, data } = await readJob(tx, scope, id);
  const route = await checkDeviceRoute(tx, scope, data, device);
  return {
    job: publicJob(row),
    routeId: route.routeId!,
    routeRevision: route.routeRevision!,
  };
}

export async function claimDevicePrint(
  tx: DbTx,
  scope: Scope,
  id: string,
  requestId: string,
  device: PrintDevice,
) {
  const { row, data } = await readJob(tx, scope, id);
  const route = await checkDeviceRoute(tx, scope, data, device);
  const current = data.attempts.at(-1);
  if (current?.requestId === requestId) {
    requirePrintDeviceAttempt(data, current.id, device);
    return publicJob(row);
  }
  if (
    data.state === "claimed" &&
    data.claimedBy === scope.userId &&
    current?.executor === "device" &&
    current.deviceId === device.deviceId &&
    current.stationId === device.stationId
  )
    return publicJob(row);
  if (data.state !== "queued")
    throw new DomainError("ERP_PRINT_NOT_CLAIMABLE", 409);
  await assertCurrentArtifact(tx, scope, data);
  const now = new Date();
  const attempt = {
    id: randomUUID(),
    requestId,
    executor: "device" as const,
    state: "claimed" as const,
    deviceId: device.deviceId,
    stationId: device.stationId,
    at: now.toISOString(),
    expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
  };
  return saveJob(
    tx,
    scope,
    row,
    {
      ...data,
      ...route,
      claimedBy: scope.userId,
      state: "claimed",
      errorCode: null,
      attempts: [...data.attempts, attempt],
    },
    "claimed",
  );
}

export async function renewDevicePrint(
  tx: DbTx,
  scope: Scope,
  id: string,
  attemptId: string,
  device: PrintDevice,
) {
  const { row, data } = await readJob(tx, scope, id);
  const attempt = requirePrintDeviceAttempt(data, attemptId, device);
  await checkDeviceRoute(tx, scope, data, device);
  if (data.state !== "claimed" || data.claimedBy !== scope.userId)
    throw new DomainError("ERP_PRINT_RECONCILIATION_REQUIRED", 409);
  return saveJob(
    tx,
    scope,
    row,
    {
      ...data,
      attempts: [
        ...data.attempts.slice(0, -1),
        { ...attempt, expiresAt: new Date(Date.now() + leaseMs).toISOString() },
      ],
    },
    "claim_renewed",
  );
}

async function assertCurrentArtifact(tx: DbTx, scope: Scope, data: JobData) {
  if (data.kind === "label")
    await readCurrentLabel(tx, scope, {
      kind: "label",
      sourceId: data.sourceId,
      expectedLabelId: data.labelFileId,
    });
}

export async function readPrintPdf(
  tx: DbTx,
  scope: Scope,
  id: string,
  claim?: { attemptId: string; device: PrintDevice },
) {
  const { data } = await readJob(tx, scope, id);
  if (claim) {
    const attempt = requirePrintDeviceAttempt(
      data,
      claim.attemptId,
      claim.device,
    );
    await checkDeviceRoute(tx, scope, data, claim.device);
    if (attempt.state !== "claimed" || data.claimedBy !== scope.userId)
      throw new DomainError("ERP_PRINT_NOT_CLAIMABLE", 409);
  } else await requireBrowserPrint(tx, scope, data);
  let bytes: Buffer;
  if (data.kind === "label") {
    const artifact = await resolvePrintArtifact(
      tx,
      scope,
      {
        kind: "label",
        sourceId: data.sourceId,
        expectedLabelId: data.labelFileId,
      },
      data.template,
    );
    bytes = artifact.bytes;
  } else {
    if (!data.artifactId)
      throw new DomainError("ERP_PRINT_PDF_UNAVAILABLE", 409);
    const artifact = await entity(tx, scope, artifacts, data.artifactId);
    const stored = z.object({ bytes: z.string() }).parse(artifact.data);
    bytes = Buffer.from(stored.bytes, "base64");
  }
  if (printPdfHash(bytes) !== data.sha256)
    throw new DomainError("ERP_PRINT_PDF_INTEGRITY", 409);
  return { bytes, filename: data.filename };
}

export async function refreshPrintRouting(tx: DbTx, scope: Scope, id: string) {
  const { row, data } = await readJob(tx, scope, id);
  if (data.attempts.length || !["blocked", "queued"].includes(data.state))
    throw new DomainError("ERP_PRINT_NOT_CLAIMABLE", 409);
  await assertCurrentArtifact(tx, scope, data);
  const routing = await resolvePrintRoute(tx, scope, data.kind, data.location);
  if (routing.routing && routing.routing.template !== data.template)
    routing.errorCode = "ERP_PRINT_ROUTE_CHANGED";
  const updated: JobData = {
    ...data,
    ...routing,
    state: routing.errorCode ? "blocked" : "queued",
  };
  if (hash(clean(updated)) === hash(clean(data))) return publicJob(row);
  return saveJob(tx, scope, row, updated, "routing_refreshed");
}

export async function claimPrint(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: PrintClaim,
) {
  const { row, data } = await readJob(tx, scope, id);
  await requireBrowserPrint(tx, scope, data);
  const current = data.attempts.at(-1);
  if (input.executor === "test") requirePrintTestExecutor();
  if (
    data.state === "claimed" &&
    data.claimedBy === scope.userId &&
    current?.executor === input.executor &&
    (input.executor === "browser" || input.routeId === data.routeId)
  )
    return publicJob(row);
  if (!["queued", "blocked"].includes(data.state))
    throw new DomainError("ERP_PRINT_NOT_CLAIMABLE", 409);
  await assertCurrentArtifact(tx, scope, data);
  let snapshot = data;
  if (input.executor === "test") {
    const routing = await resolvePrintRoute(
      tx,
      scope,
      data.kind,
      data.location,
    );
    if (
      routing.errorCode ||
      routing.routeId !== input.routeId ||
      routing.routing?.template !== data.template
    ) {
      throw new DomainError(
        routing.errorCode ?? "ERP_PRINT_ROUTE_CHANGED",
        409,
      );
    }
    if (
      data.routeId &&
      (data.routeId !== routing.routeId ||
        data.routeRevision !== routing.routeRevision)
    ) {
      throw new DomainError("ERP_PRINT_ROUTE_CHANGED", 409);
    }
    snapshot = { ...data, ...routing };
  }
  const now = new Date();
  const attempt = {
    id: randomUUID(),
    executor: input.executor,
    state: "claimed" as const,
    at: now.toISOString(),
    expiresAt: new Date(now.getTime() + leaseMs).toISOString(),
  };
  return saveJob(
    tx,
    scope,
    row,
    {
      ...snapshot,
      claimedBy: scope.userId,
      state: "claimed",
      errorCode: null,
      attempts: [...data.attempts, attempt],
    },
    "claimed",
  );
}

export async function acknowledgePrint(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: PrintAck,
  device?: PrintDevice,
) {
  const { row, data } = await readJob(tx, scope, id);
  if (device) {
    requirePrintDeviceAttempt(data, input.attemptId, device);
    await checkDeviceRoute(tx, scope, data, device);
  } else await requireBrowserPrint(tx, scope, data);
  const previous = data.attempts.at(-1);
  if (
    !previous ||
    previous.id !== input.attemptId ||
    data.claimedBy !== scope.userId
  )
    throw new DomainError("ERP_PRINT_ATTEMPT_CHANGED", 409);
  if (previous.executor === "test") requirePrintTestExecutor();
  if (
    previous.state === input.outcome &&
    previous.receipt === input.receipt &&
    !previous.reconciledAt
  )
    return publicJob(row);
  if (previous.executor === "browser" && input.outcome === "accepted")
    throw new DomainError("ERP_PRINT_BROWSER_CONFIRMATION_REQUIRED", 409);
  if (
    (previous.executor === "test" || previous.executor === "device") &&
    ["accepted", "printed"].includes(input.outcome) &&
    !input.receipt
  )
    throw new DomainError("ERP_PRINT_RECEIPT_REQUIRED", 409);
  if (
    data.state !== "claimed" &&
    !(
      data.state === "accepted" &&
      ["printed", "failed", "unknown"].includes(input.outcome)
    )
  )
    throw new DomainError("ERP_PRINT_RECONCILIATION_REQUIRED", 409);
  const errorCode =
    input.outcome === "unknown"
      ? "ERP_PRINT_RESULT_UNKNOWN"
      : input.outcome === "failed"
        ? "ERP_PRINT_EXECUTION_FAILED"
        : null;
  return saveJob(
    tx,
    scope,
    row,
    {
      ...data,
      state: input.outcome,
      errorCode,
      attempts: [
        ...data.attempts.slice(0, -1),
        {
          ...previous,
          state: input.outcome,
          ...(input.receipt && { receipt: input.receipt }),
          recordedAt: new Date().toISOString(),
        },
      ],
    },
    "acknowledged",
  );
}

export async function reconcilePrint(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: PrintReconcile,
) {
  const { row, data } = await readJob(tx, scope, id);
  const attempt = data.attempts.at(-1);
  if (!attempt || attempt.id !== input.attemptId)
    throw new DomainError("ERP_PRINT_ATTEMPT_CHANGED", 409);
  if (
    attempt.reconciledAt &&
    attempt.state === input.outcome &&
    attempt.reconciliationReason === input.reason
  )
    return publicJob(row);
  if (!["unknown", "accepted"].includes(data.state))
    throw new DomainError("ERP_PRINT_RECONCILIATION_NOT_REQUIRED", 409);
  return saveJob(
    tx,
    scope,
    row,
    {
      ...data,
      state: input.outcome,
      errorCode:
        input.outcome === "failed" ? "ERP_PRINT_EXECUTION_FAILED" : null,
      attempts: [
        ...data.attempts.slice(0, -1),
        {
          ...attempt,
          state: input.outcome,
          reconciledAt: new Date().toISOString(),
          reconciliationReason: input.reason,
        },
      ],
    },
    "reconciled",
  );
}

export async function reprint(
  tx: DbTx,
  scope: Scope,
  id: string,
  requestId: string,
  reason: string,
) {
  const { data } = await readJob(tx, scope, id);
  const signature = hash({ id, reason });
  const operationKey = `reprint:${requestId}`;
  const existing = await findOperation(tx, scope, operationKey, signature);
  if (existing?.[0]) return existing[0];
  if (
    await tx.entity.findFirst({
      where: {
        ...tenant(scope),
        kind: jobs,
        data: { path: ["reprintOf"], equals: id },
      },
      select: { id: true },
    })
  )
    throw new DomainError("ERP_PRINT_REPRINT_ALREADY_EXISTS", 409);
  if (!["printed", "failed"].includes(data.state))
    throw new DomainError("ERP_PRINT_REPRINT_NOT_ALLOWED", 409);
  await assertCurrentArtifact(tx, scope, data);
  const routing = await resolvePrintRoute(tx, scope, data.kind, data.location);
  if (routing.routing && routing.routing.template !== data.template)
    routing.errorCode = "ERP_PRINT_ROUTE_CHANGED";
  const created = await create(
    tx,
    scope,
    jobs,
    clean({
      ...data,
      ...routing,
      state: routing.errorCode ? "blocked" : "queued",
      claimedBy: undefined,
      attempts: [],
      reprintOf: id,
      reprintReason: reason,
    }),
  );
  await create(tx, scope, requests, {
    operationKey,
    signature,
    jobIds: [created.id],
  });
  await audit(tx, scope, "erp.print.reprint_created", created.id, {
    originalId: id,
    reason,
  });
  return publicJob(created);
}
