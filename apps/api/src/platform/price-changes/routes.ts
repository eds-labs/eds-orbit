import { z } from "zod";
import type { RouteShorthandOptions } from "fastify";
import { scoped, scopedRead } from "../../../../../packages/db/src/index.ts";
import {
  priceChangeDetail, priceChangeFingerprint, priceChangePage, priceChangePreview,
  priceChangeReason, priceChangeSummary,
} from "../../../../../packages/schemas/src/price-changes.ts";
import type { RoutesContribution } from "../http/routes.ts";
import { scopeFor } from "../tenancy/auth.ts";
import { moduleScope } from "../tenancy/module-roles.ts";
import { PROJECT_READ } from "../tenancy/permissions.ts";
import type { PriceChangeAdapter } from "./contracts.ts";
import {
  decidePriceChange, listPriceChanges, pausePriceChange, previewPriceChange,
  readPriceChange, runPriceChange, stagePriceChange,
} from "./service.ts";

export { priceChangeAction, priceChangeActionType } from "./service.ts";

const uuid = z.uuid().toLowerCase();
const version = z.int().positive().max(2_147_483_647);
const preview = z.strictObject({ input: z.unknown() });
const stage = preview.extend({ fingerprint: priceChangeFingerprint, requestId: uuid, reason: priceChangeReason });
const decision = z.strictObject({
  fingerprint: priceChangeFingerprint, decision: z.enum(["approve", "reject"]), reason: priceChangeReason,
});
const run = z.strictObject({
  fingerprint: priceChangeFingerprint, expectedVersion: version, requestId: uuid, acceptWarnings: z.boolean().optional(),
});
const pause = z.strictObject({ expectedVersion: version, reason: priceChangeReason });
const page = z.strictObject({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(30).default(10),
});

export function priceChangeRoute(
  response: z.ZodType,
  input?: { key: "body" | "querystring"; schema: z.ZodType },
): RouteShorthandOptions {
  function describe(schema: z.ZodType, io: "input" | "output") {
    const { $schema: _schema, ...contract } = z.toJSONSchema(schema, { io, target: "draft-7", unrepresentable: "any" });
    return contract;
  }
  return {
    ...(input?.key === "body" && { bodyLimit: 524_288 }),
    config: {
      openApiResponse: "declared",
      ...(input?.key === "body" && { rateLimit: { max: 30, timeWindow: "1 minute" } }),
    },
    schema: {
      ...(input && { [input.key]: describe(input.schema, "input") }),
      response: { 200: describe(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

export function registerPriceChanges(
  { app, auth }: Parameters<RoutesContribution>[0], adapter: PriceChangeAdapter,
) {
  function dbContext(req: Parameters<typeof scopeFor>[1], readOnly: boolean) {
    const params = req.params as { projectId: string; id?: string };
    return scopeFor(auth, req, params.projectId, PROJECT_READ).then((member) => {
      const scope = moduleScope(member, adapter.owner);
      return { params, scope, transact: readOnly ? scopedRead : scoped };
    });
  }
  function bodyRoute<I, O>(
    path: string, input: z.ZodType<I>, output: z.ZodType<O>,
    handle: (ctx: Awaited<ReturnType<typeof dbContext>>, input: I) => Promise<O>,
    readOnly = false,
    inputContract: z.ZodType = input,
  ) {
    app.post(`${adapter.base}${path}`, priceChangeRoute(output, { key: "body", schema: inputContract }), async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return handle(await dbContext(req, readOnly), input.parse(req.body));
    });
  }

  app.get(adapter.base, priceChangeRoute(priceChangePage, { key: "querystring", schema: page }), async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { scope } = await dbContext(req, true);
    const input = page.parse(req.query);
    return scopedRead(scope.workspaceId, scope.projectId,
      (tx) => listPriceChanges(tx, scope, adapter, input.page, input.pageSize));
  });
  app.get(`${adapter.base}/:id`, priceChangeRoute(priceChangeDetail), async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { scope, params } = await dbContext(req, true);
    return scopedRead(scope.workspaceId, scope.projectId,
      (tx) => readPriceChange(tx, scope, adapter, uuid.parse(params.id)));
  });
  const inputContract = adapter.inputContract ?? z.unknown();
  bodyRoute("/preview", preview, priceChangePreview, ({ scope }, input) =>
    scopedRead(scope.workspaceId, scope.projectId, (tx) => previewPriceChange(tx, scope, adapter, input.input), undefined, { consistent: true }), true, preview.extend({ input: inputContract }));
  bodyRoute("/stage", stage, priceChangeDetail, ({ scope }, input) =>
    scoped(scope.workspaceId, scope.projectId, (tx) => stagePriceChange(tx, scope, adapter, input)), false, stage.extend({ input: inputContract }));
  bodyRoute("/:id/decision", decision, priceChangeDetail, ({ scope, params }, input) =>
    scoped(scope.workspaceId, scope.projectId, (tx) => decidePriceChange(tx, scope, adapter, uuid.parse(params.id), input)));
  bodyRoute("/:id/run", run, priceChangeSummary, ({ scope, params }, input) =>
    scoped(scope.workspaceId, scope.projectId, (tx) => runPriceChange(tx, scope, adapter, uuid.parse(params.id), input)));
  bodyRoute("/:id/pause", pause, priceChangeDetail, ({ scope, params }, input) =>
    scoped(scope.workspaceId, scope.projectId, (tx) => pausePriceChange(tx, scope, adapter, uuid.parse(params.id), input)));
}
