import { z } from "zod";
import {
  workPartnerHistoryQuery,
  workPartnerHistoryView,
  workPartnerTaskLinkInput,
  workPartnerTaskLinkView,
  workPartnerTaskUnlinkView,
} from "../../../../../packages/schemas/src/work-partner-history.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inWork } from "./http-scope.ts";
import {
  linkWorkPartnerTask,
  listWorkPartnerHistory,
  unlinkWorkPartnerTask,
} from "./partner-history.ts";
import { WORK_READ, WORK_WRITE } from "./permissions.ts";

const partner = "/api/projects/:projectId/work/partners/:id";
const historyId = z.uuid().toLowerCase();
const partnerParams = z.object({ id: historyId });
const partnerLinkParams = partnerParams.extend({ linkId: historyId });

function partnerRouteOptions(
  view: z.ZodType,
  input?: { kind: "body" | "querystring"; schema: z.ZodType },
) {
  const { $schema: _viewDraft, ...response } = z.toJSONSchema(view, {
    target: "draft-7",
  });
  const schema = { response: { 200: response } };
  if (input) {
    const { $schema: _inputDraft, ...inputSchema } = z.toJSONSchema(
      input.schema,
      { target: "draft-7", io: "input" },
    );
    Object.assign(schema, { [input.kind]: inputSchema });
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema,
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const workPartnerHistoryRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    `${partner}/history`,
    partnerRouteOptions(workPartnerHistoryView, {
      kind: "querystring",
      schema: workPartnerHistoryQuery,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inWork(auth, req, WORK_READ, (tx, scope, p) =>
        listWorkPartnerHistory(tx, scope, partnerParams.parse(p).id, req.query),
      );
    },
  );
  app.post(
    `${partner}/tasks`,
    partnerRouteOptions(workPartnerTaskLinkView, {
      kind: "body",
      schema: workPartnerTaskLinkInput,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inWork(auth, req, WORK_WRITE, (tx, scope, p) => {
        const { taskNumber } = workPartnerTaskLinkInput.parse(req.body);
        return linkWorkPartnerTask(tx, scope, partnerParams.parse(p).id, {
          number: taskNumber,
        });
      });
    },
  );
  app.delete(
    `${partner}/tasks/:linkId`,
    partnerRouteOptions(workPartnerTaskUnlinkView),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inWork(auth, req, WORK_WRITE, (tx, scope, p) => {
        const { id, linkId } = partnerLinkParams.parse(p);
        return unlinkWorkPartnerTask(tx, scope, id, linkId);
      });
    },
  );
};
