import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  scoped,
  scopedRead,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import {
  csvInput,
  datasetSchema,
  delimiterSchema,
  encodeCsv,
  MAX_EXPORT_ROWS,
  parseCsv,
} from "./csv.ts";
import {
  issueMappingReceipt,
  mappingAiInput,
  mappingSuggestionInput,
  mappingSuggestionOutput,
  suggestMapping,
} from "./mapping-ai.ts";
import { masterAdapters } from "./master.ts";
import { stockPriceAdapters } from "./stock-prices.ts";
import {
  applyTransfer,
  digest,
  fieldsFor,
  normalizeOptions,
  optionsSchema,
  planTransfer,
} from "./transfer.ts";
import { datasets, type Dataset, type TransferAdapter } from "./types.ts";

const adapters = { ...masterAdapters, ...stockPriceAdapters };
const PREVIEW_TTL = 30 * 60 * 1000;
const previewInput = optionsSchema.extend({ csv: csvInput });
const applyInput = z.object({ previewId: z.uuid(), csv: csvInput }).strict();
const inspectInput = z
  .object({
    csv: csvInput,
    delimiter: delimiterSchema.optional(),
    dataset: datasetSchema.optional(),
  })
  .strict();
const templateInput = optionsSchema.extend({
  name: z.string().trim().min(1).max(100),
});
const exportInput = z
  .object({
    dataset: datasetSchema,
    fields: z.array(z.string().max(100)).min(1).max(100),
    filter: z.string().trim().max(200).optional(),
    delimiter: delimiterSchema.optional(),
  })
  .strict();

function getAdapter(dataset: Dataset): TransferAdapter {
  const adapter = adapters[dataset];
  if (!adapter) throw new DomainError("NOT_FOUND", 404);
  return adapter;
}
function asArray(
  value: PermissionDef | readonly PermissionDef[],
): readonly PermissionDef[] {
  return Array.isArray(value) ? value : [value as PermissionDef];
}
async function authorizeDataset(
  tx: DbTx,
  scope: Scope,
  adapter: TransferAdapter,
  write: boolean,
  moduleChecks = new Map<string, Promise<void>>(),
) {
  let domainScope: Scope | undefined;
  for (const requirement of adapter.permissions) {
    let check = moduleChecks.get(requirement.moduleId);
    if (!check) {
      check = assertModuleEnabled(tx, scope, requirement.moduleId);
      moduleChecks.set(requirement.moduleId, check);
    }
    await check;
    const effective = moduleScope(scope, requirement.moduleId);
    for (const permission of asArray(requirement.read))
      authorize(effective, permission);
    if (write)
      for (const permission of asArray(requirement.write))
        authorize(effective, permission);
    domainScope ??= effective;
  }
  if (!domainScope) throw new DomainError("FORBIDDEN", 403);
  return domainScope;
}
async function available(
  tx: DbTx,
  scope: Scope,
  adapter: TransferAdapter,
  write: boolean,
  moduleChecks: Map<string, Promise<void>>,
) {
  try {
    await authorizeDataset(tx, scope, adapter, write, moduleChecks);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409].includes(error.status))
      return false;
    throw error;
  }
}
async function requireWritableProject(tx: DbTx, scope: Scope) {
  const project = await tx.project.findUnique({
    where: { id: scope.projectId },
    select: { paused: true, kind: true },
  });
  if (!project || project.kind !== "project")
    throw new DomainError("NOT_FOUND", 404);
  if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
}
const actor = (scope: Scope) => ({
  workspaceId: scope.workspaceId,
  projectId: scope.projectId,
  actorId: scope.userId,
});

export const erpDataTransferRoutes: RoutesContribution = ({
  app,
  auth,
  config,
}) => {
  const path = "/api/projects/:projectId/erp/data-transfer";
  const enabledProjects = new Set(
    config.ORBIT_ERP_DATA_TRANSFER_PROJECTS.split(",")
      .map((id) => id.trim().toLowerCase())
      .filter(Boolean),
  );
  if (!enabledProjects.size) return;
  const mappingAi = config.ORBIT_ERP_DATA_TRANSFER_AI === "true";

  async function resolveScope(req: FastifyRequest) {
    const { projectId: raw } = req.params as { projectId: string };
    const projectId = z.uuid().parse(raw).toLowerCase();
    if (!enabledProjects.has(projectId))
      throw new DomainError("NOT_FOUND", 404);
    return scopeFor(auth, req, projectId);
  }
  const routeOptions = { bodyLimit: 3 * 1024 * 1024 };

  app.get(path, async (req, reply) => {
    const scope = await resolveScope(req);
    reply.header("Cache-Control", "private, no-store");
    return scopedRead(scope.workspaceId, scope.projectId, async (tx) => {
      const result = [];
      const moduleChecks = new Map<string, Promise<void>>();
      const project = await tx.project.findUnique({
        where: { id: scope.projectId },
        select: { paused: true, kind: true },
      });
      if (project?.kind !== "project") throw new DomainError("NOT_FOUND", 404);
      for (const dataset of datasetSchema.options) {
        const adapter = adapters[dataset];
        if (
          !adapter ||
          !(await available(tx, scope, adapter, false, moduleChecks))
        )
          continue;
        result.push({
          key: dataset,
          label: datasets[dataset],
          fields: fieldsFor(adapter),
          canImport:
            !project.paused &&
            (await available(tx, scope, adapter, true, moduleChecks)),
          canExport: true,
        });
      }
      return {
        datasets: result,
        ...(mappingAi && result.some(({ canImport }) => canImport)
          ? { mappingAi: true }
          : {}),
      };
    });
  });
  app.post(`${path}/inspect`, routeOptions, async (req, reply) => {
    const scope = await resolveScope(req);
    const { csv, delimiter, dataset } = inspectInput.parse(req.body);
    reply.header("Cache-Control", "private, no-store");
    const canImport = await scopedRead(
      scope.workspaceId,
      scope.projectId,
      async (tx) => {
        await requireWritableProject(tx, scope);
        if (dataset) {
          await authorizeDataset(tx, scope, getAdapter(dataset), true);
          return true;
        }
        const moduleChecks = new Map<string, Promise<void>>();
        for (const adapter of Object.values(adapters))
          if (
            adapter &&
            (await available(tx, scope, adapter, true, moduleChecks))
          )
            return true;
        return false;
      },
    );
    if (!canImport) throw new DomainError("FORBIDDEN", 403);
    const parsed = parseCsv(csv, delimiter);
    const ai =
      mappingAi && dataset && parsed.records.length
        ? issueMappingReceipt(
            config.AUTH_SECRET,
            scope,
            dataset,
            parsed.headers,
          )
        : undefined;
    return {
      ...(ai ? { mappingAi: ai } : {}),
      headers: parsed.headers,
      delimiter: parsed.delimiter,
      rowCount: parsed.records.length,
      rows: parsed.records.slice(0, 5).map(({ values }) => values),
    };
  });
  if (mappingAi) {
    app.post(
      `${path}/suggest-mapping`,
      {
        bodyLimit: 64 * 1024,
        config: { openApiResponse: "declared" },
        schema: {
          body: z.toJSONSchema(mappingSuggestionInput, {
            target: "draft-7",
            io: "input",
          }),
          response: {
            200: z.toJSONSchema(mappingSuggestionOutput, { target: "draft-7" }),
          },
        },
        validatorCompiler: () => (value: unknown) => ({ value }),
      },
      async (req, reply) => {
        const scope = await resolveScope(req);
        const input = mappingSuggestionInput.parse(req.body);
        const adapter = getAdapter(input.dataset);
        const guard = async (tx: DbTx, current: Scope) => {
          await requireWritableProject(tx, current);
          await authorizeDataset(tx, current, adapter, true);
        };
        await scopedRead(scope.workspaceId, scope.projectId, (tx) =>
          guard(tx, scope),
        );
        const prepared = mappingAiInput(
          config.AUTH_SECRET,
          scope,
          input,
          fieldsFor(adapter),
        );
        reply.header("Cache-Control", "private, no-store");
        return suggestMapping(scope, prepared, async (tx, current) => {
          const latest = await actorScope(
            current.workspaceId,
            current.projectId,
            current.userId,
          );
          if (!latest) throw new DomainError("FORBIDDEN", 403);
          await guard(tx, latest);
        });
      },
    );
  }
  app.post(`${path}/preview`, routeOptions, async (req, reply) => {
    const scope = await resolveScope(req);
    const { csv, ...options } = previewInput.parse(req.body);
    const adapter = getAdapter(options.dataset);
    reply.header("Cache-Control", "private, no-store");
    const plan = await scopedRead(
      scope.workspaceId,
      scope.projectId,
      async (tx) => {
        await requireWritableProject(tx, scope);
        const effective = await authorizeDataset(tx, scope, adapter, true);
        return planTransfer(tx, effective, adapter, options, csv);
      },
      undefined,
      { consistent: true },
    );
    const run = plan.counts.error
      ? null
      : await scoped(scope.workspaceId, scope.projectId, async (tx) => {
          await requireWritableProject(tx, scope);
          await authorizeDataset(tx, scope, adapter, true);
          return tx.erpTransferRun.create({
            data: {
              ...actor(scope),
              dataset: options.dataset,
              fileHash: digest(csv),
              fingerprint: plan.fingerprint,
              options: { ...options, delimiter: plan.delimiter },
              expiresAt: new Date(Date.now() + PREVIEW_TTL),
            },
            select: { id: true },
          });
        });
    return {
      previewId: run?.id ?? null,
      rows: plan.entries.map(({ row }) => row),
      counts: plan.counts,
    };
  });
  app.post(`${path}/apply`, routeOptions, async (req, reply) => {
    const scope = await resolveScope(req);
    const { previewId, csv } = applyInput.parse(req.body);
    reply.header("Cache-Control", "private, no-store");
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      const run = await tx.erpTransferRun.findFirst({
        where: { id: previewId, ...actor(scope) },
      });
      if (!run) throw new DomainError("NOT_FOUND", 404);
      if (run.fileHash !== digest(csv))
        throw new DomainError("ERP_CSV_FILE_CHANGED", 409);
      const options = optionsSchema.parse(run.options);
      const adapter = getAdapter(options.dataset);
      const effective = await authorizeDataset(tx, scope, adapter, true);
      if (run.result) return run.result;
      await requireWritableProject(tx, scope);
      if (run.expiresAt <= new Date())
        throw new DomainError("ERP_CSV_PREVIEW_EXPIRED", 409);
      const plan = await planTransfer(tx, effective, adapter, options, csv);
      if (plan.fingerprint !== run.fingerprint || plan.counts.error)
        throw new DomainError("ERP_CSV_PREVIEW_CHANGED", 409);
      const result = await applyTransfer(
        tx,
        effective,
        adapter,
        options,
        run.id,
        plan,
      );
      await tx.erpTransferRun.update({
        where: { id: run.id },
        data: { result },
      });
      await audit(tx, scope, "erp.csv.import", run.id, {
        dataset: options.dataset,
        ...result,
      });
      return result;
    });
  });
  app.get(`${path}/templates`, async (req, reply) => {
    const scope = await resolveScope(req);
    const { dataset } = z
      .object({ dataset: datasetSchema })
      .strict()
      .parse(req.query);
    const adapter = getAdapter(dataset);
    reply.header("Cache-Control", "private, no-store");
    return scopedRead(scope.workspaceId, scope.projectId, async (tx) => {
      await authorizeDataset(tx, scope, adapter, true);
      const templates = await tx.erpTransferTemplate.findMany({
        where: { ...actor(scope), dataset },
        orderBy: { name: "asc" },
        take: 100,
      });
      return {
        templates: templates.map(({ id, name, options }) => ({
          id,
          name,
          ...optionsSchema.parse(options),
        })),
      };
    });
  });
  app.post(`${path}/templates`, async (req) => {
    const scope = await resolveScope(req);
    const { name, ...options } = templateInput.parse(req.body);
    const adapter = getAdapter(options.dataset);
    normalizeOptions(options, adapter);
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await requireWritableProject(tx, scope);
      await authorizeDataset(tx, scope, adapter, true);
      const where = { ...actor(scope), dataset: options.dataset };
      const key = {
        projectId: scope.projectId,
        actorId: scope.userId,
        dataset: options.dataset,
        name,
      };
      const existing = await tx.erpTransferTemplate.findUnique({
        where: { projectId_actorId_dataset_name: key },
        select: { id: true },
      });
      if (!existing && (await tx.erpTransferTemplate.count({ where })) >= 100)
        throw new DomainError("ERP_CSV_TEMPLATE_LIMIT", 409);
      const template = await tx.erpTransferTemplate.upsert({
        where: { projectId_actorId_dataset_name: key },
        create: { ...where, name, options },
        update: { options },
        select: { id: true },
      });
      return { id: template.id, name, ...options };
    });
  });
  app.post(`${path}/export`, async (req, reply) => {
    const scope = await resolveScope(req);
    const { dataset, fields, filter, delimiter } = exportInput.parse(req.body);
    const adapter = getAdapter(dataset);
    const allowed = new Set(adapter.fields.map(({ key }) => key));
    if (
      new Set(fields).size !== fields.length ||
      fields.some((field) => !allowed.has(field))
    )
      throw new DomainError("ERP_CSV_INVALID_EXPORT_FIELDS", 422);
    const { rows, snapshotDate } = await scoped(
      scope.workspaceId,
      scope.projectId,
      async (tx) => {
        const effective = await authorizeDataset(tx, scope, adapter, false);
        const all = await adapter.list(tx, effective);
        if (all.length > MAX_EXPORT_ROWS)
          throw new DomainError("ERP_CSV_EXPORT_LIMIT", 422);
        const query = filter?.toLowerCase();
        const selected = query
          ? all.filter((row) =>
              fields.some((field) => row[field]?.toLowerCase().includes(query)),
            )
          : all;
        await audit(tx, scope, "erp.csv.export", scope.projectId, {
          dataset,
          count: selected.length,
        });
        return {
          rows: selected,
          snapshotDate: new Date().toISOString().slice(0, 10),
        };
      },
    );
    const dated = dataset === "openingStock" || dataset === "stockCorrections";
    const filename = `orbit-${dataset}${dated ? "-" + snapshotDate : ""}.csv`;
    return reply
      .header("Cache-Control", "private, no-store")
      .header("Content-Disposition", `attachment; filename="${filename}"`)
      .type("text/csv; charset=utf-8")
      .send(encodeCsv(fields, rows, delimiter));
  });
};
