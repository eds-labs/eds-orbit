import type { RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../shared.ts";

export const projectIdInput = z.uuid();
export const revisionInput = z.int().min(0).max(2147483646);
export const expectedInput = z.strictObject({
  expectedRevision: revisionInput,
});
export const restoreInput = expectedInput.extend({
  revision: revisionInput.min(1),
});
export const jsonObject = z.looseObject({});
export const layoutInput = z.strictObject({ layout: jsonObject });
export const draftInput = layoutInput.extend({
  expectedRevision: revisionInput,
  name: z.string().trim().min(1).max(120).optional(),
});
export const versionsInput = z.strictObject({
  beforeRevision: z.coerce.number().int().positive().max(2147483647).optional(),
});
export const permissionShape = z.object({
  view: z.boolean(),
  edit: z.boolean(),
  publish: z.boolean(),
  restore: z.boolean(),
  admin: z.boolean(),
});
export const revisionSummary = z.object({
  revision: z.int(),
  status: z.enum(["draft", "published", "archived"]),
  name: z.string(),
  schemaVersion: z.int(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  updatedBy: z.string(),
  updatedAt: z.iso.datetime(),
  publishedBy: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
});
export const revisionShape = revisionSummary.extend({
  layout: jsonObject.nullable(),
  compatible: z.boolean(),
});
function schemaFor(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

export function contract(
  response: z.ZodType,
  body?: z.ZodType,
  query?: z.ZodType,
): RouteShorthandOptions {
  return {
    bodyLimit: 65536,
    config: { openApiResponse: "declared" },
    schema: {
      ...(body ? { body: schemaFor(body, "input") } : {}),
      ...(query ? { querystring: schemaFor(query, "input") } : {}),
      response: { 200: schemaFor(response, "output") },
    },
    // Validate the unmodified request after scope and permission checks.
    validatorCompiler: () => (value) => ({ value }),
  };
}

export async function requireBusinessProject(tx: DbTx, scope: Scope) {
  const project = await tx.project.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      id: scope.projectId,
      kind: "project",
    },
    select: { id: true },
  });
  if (!project) throw new DomainError("NOT_FOUND", 404);
}
