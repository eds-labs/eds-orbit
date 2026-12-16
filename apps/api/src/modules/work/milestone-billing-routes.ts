import { z } from "zod";
import {
  workMilestoneBillingAcceptance,
  workMilestoneBillingApproveInput,
  workMilestoneBillingProjectParams,
  workMilestoneBillingRevokeInput,
  workMilestoneBillingView,
} from "../../../../../packages/schemas/src/work-milestone-billing.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inWork } from "./http-scope.ts";
import {
  approveMilestoneBilling,
  readMilestoneBillingView,
  revokeMilestoneBilling,
} from "./milestone-billing.ts";
import { WORK_MILESTONE_BILLING_APPROVE, WORK_READ } from "./permissions.ts";

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...definition } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return definition;
}

export const milestoneBillingRoutes: RoutesContribution = ({ app, auth }) => {
  const base =
    "/api/projects/:projectId/work/milestones/:id/billing-acceptance";
  const config = { openApiResponse: "declared" } as const;
  const params = schema(workMilestoneBillingProjectParams, "input");
  const response = { 200: schema(workMilestoneBillingAcceptance, "output") };
  const validatorCompiler = () => (value: unknown) => ({ value });
  app.get(
    base,
    {
      config,
      schema: {
        params,
        response: { 200: schema(workMilestoneBillingView, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inWork(auth, req, WORK_READ, (tx, scope, p) =>
        readMilestoneBillingView(
          tx,
          scope,
          workMilestoneBillingProjectParams.parse(p).id,
        ),
      );
    },
  );
  app.post(
    base,
    {
      config,
      schema: {
        params,
        body: schema(workMilestoneBillingApproveInput, "input"),
        response,
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inWork(auth, req, WORK_MILESTONE_BILLING_APPROVE, (tx, scope, p) =>
        approveMilestoneBilling(
          tx,
          scope,
          workMilestoneBillingProjectParams.parse(p).id,
          req.body,
        ),
      );
    },
  );
  app.post(
    base + "/revoke",
    {
      config,
      schema: {
        params,
        body: schema(workMilestoneBillingRevokeInput, "input"),
        response,
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inWork(auth, req, WORK_MILESTONE_BILLING_APPROVE, (tx, scope, p) =>
        revokeMilestoneBilling(
          tx,
          scope,
          workMilestoneBillingProjectParams.parse(p).id,
          req.body,
        ),
      );
    },
  );
};
