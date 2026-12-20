import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  externalReturnDispatchInput,
  externalReturnDispatchView,
  externalReturnLabelView,
} from "../../../../../packages/schemas/src/logistics-return-label.ts";
import { maxFileBytes } from "../../platform/files/files.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { DomainError } from "../../shared.ts";
import { inModule } from "./http.ts";
import { WRITE } from "./permissions.ts";
import {
  assertReturnLabelUploadAllowed,
  dispatchExternalReturn,
  stageExternalReturnLabel,
} from "./return-label.ts";

const uuid = z.uuid().toLowerCase();
const base = "/api/projects/:projectId/finance/returns/:id";

function options(view: z.ZodType, body?: z.ZodType) {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...schema } = z.toJSONSchema(value, {
      target: "draft-7",
      io,
    });
    return schema;
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(body && { body: contract(body, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const returnLabelRoutes: RoutesContribution = ({ app, auth }) => {
  app.post(
    base + "/external-dispatch",
    options(externalReturnDispatchView, externalReturnDispatchInput),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        dispatchExternalReturn(
          tx,
          scope,
          uuid.parse(params.id),
          externalReturnDispatchInput.parse(req.body),
        ),
      ),
  );
  app.register(async (child) => {
    const bodyLimit = maxFileBytes();
    const uploadScopes = new WeakMap<object, Scope>();
    child.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit },
      (_req, body, done) => done(null, body),
    );
    child.put<{ Params: { projectId: string; id: string } }>(
      base + "/label-file",
      {
        ...options(externalReturnLabelView),
        bodyLimit,
        onRequest: async (req) => {
          const scope = await scopeFor(auth, req, req.params.projectId, WRITE);
          await scoped(scope.workspaceId, scope.projectId, (tx) =>
            assertReturnLabelUploadAllowed(
              tx,
              scope,
              uuid.parse(req.params.id),
            ),
          );
          uploadScopes.set(req, scope);
        },
      },
      async (req) => {
        if (!Buffer.isBuffer(req.body))
          throw new DomainError("SHIPPING_LABEL_BODY_INVALID", 415);
        const scope = uploadScopes.get(req);
        if (!scope) throw new DomainError("FORBIDDEN", 403);
        return stageExternalReturnLabel(
          scope,
          uuid.parse(req.params.id),
          req.body,
        );
      },
    );
  });
};
