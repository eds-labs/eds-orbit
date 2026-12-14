import { z } from "zod";
import { scoped, scopedRead } from "../../../../../packages/db/src/index.ts";
import {
  representativeAssignmentResult,
  representativeAssignmentRevisionInput,
} from "../../../../../packages/schemas/src/representatives.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import {
  readRepresentativeAssignment,
  reviseRepresentativeAssignment,
} from "./contract.ts";
import { READ, SETTINGS } from "./permissions.ts";

const assignmentPath =
  "/api/projects/:projectId/representatives/customers/:customerId/assignment";
const assignmentParams = z.strictObject({
  projectId: z.uuid(),
  customerId: z.uuid(),
});
const assignmentQuery = z.strictObject({ at: z.iso.datetime().optional() });

function jsonSchema(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

export const routes: RoutesContribution = ({ app, auth }) => {
  const assignmentOptions = {
    config: { openApiResponse: "declared" as const },
    schema: {
      params: jsonSchema(assignmentParams, "input"),
      response: { 200: jsonSchema(representativeAssignmentResult, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };

  app.get(
    assignmentPath,
    {
      ...assignmentOptions,
      config: { ...assignmentOptions.config, orbitReadOnlyModuleCheck: true },
      schema: {
        ...assignmentOptions.schema,
        querystring: jsonSchema(assignmentQuery, "input"),
      },
    },
    async (req, reply) => {
      const { projectId, customerId } = assignmentParams.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, READ);
      const { at } = assignmentQuery.parse(req.query);
      reply.header("Cache-Control", "private, no-store");
      return scopedRead(scope.workspaceId, scope.projectId, (tx) =>
        readRepresentativeAssignment(
          tx,
          scope,
          customerId,
          at === undefined ? undefined : new Date(at),
        ),
      );
    },
  );

  app.post(
    assignmentPath,
    {
      ...assignmentOptions,
      schema: {
        ...assignmentOptions.schema,
        body: jsonSchema(representativeAssignmentRevisionInput, "input"),
      },
    },
    async (req, reply) => {
      const { projectId, customerId } = assignmentParams.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, SETTINGS);
      const input = representativeAssignmentRevisionInput.parse(req.body);
      reply.header("Cache-Control", "private, no-store");
      return scoped(scope.workspaceId, scope.projectId, (tx) =>
        reviseRepresentativeAssignment(tx, scope, customerId, input),
      );
    },
  );
};
