import { z } from "zod";
import {
  salesMilestoneBillingDraftView,
  salesMilestoneBillingItem,
  salesMilestoneBillingLinkInput,
  salesMilestoneBillingOrderView,
  workMilestoneBillingProjectParams,
} from "../../../../../packages/schemas/src/work-milestone-billing.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import {
  linkOrderMilestoneBilling,
  readDraftMilestoneBilling,
  readOrderMilestoneBilling,
} from "./milestone-billing.ts";
import { READ, WRITE } from "./permissions.ts";

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...definition } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return definition;
}

export const salesMilestoneBillingRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  const base = "/api/projects/:projectId/finance/sales";
  const order = base + "/orders/:id/milestone-billing";
  const config = { openApiResponse: "declared" } as const;
  const params = schema(workMilestoneBillingProjectParams, "input");
  const validatorCompiler = () => (value: unknown) => ({ value });
  app.get(
    order,
    {
      config: { ...config, orbitReadOnlyModuleCheck: true },
      schema: {
        params,
        response: { 200: schema(salesMilestoneBillingOrderView, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, scope) =>
          readOrderMilestoneBilling(
            tx,
            scope,
            workMilestoneBillingProjectParams.parse(req.params).id,
          ),
        { readOnly: true },
      );
    },
  );
  app.post(
    order,
    {
      config,
      schema: {
        params,
        body: schema(salesMilestoneBillingLinkInput, "input"),
        response: { 200: schema(salesMilestoneBillingItem, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, scope) =>
        linkOrderMilestoneBilling(
          tx,
          scope,
          workMilestoneBillingProjectParams.parse(req.params).id,
          salesMilestoneBillingLinkInput.parse(req.body),
        ),
      );
    },
  );
  app.get(
    base + "/invoice-drafts/:id/milestone-billing",
    {
      config: { ...config, orbitReadOnlyModuleCheck: true },
      schema: {
        params,
        response: { 200: schema(salesMilestoneBillingDraftView, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, scope) =>
          readDraftMilestoneBilling(
            tx,
            scope,
            workMilestoneBillingProjectParams.parse(req.params).id,
          ),
        { readOnly: true },
      );
    },
  );
};
