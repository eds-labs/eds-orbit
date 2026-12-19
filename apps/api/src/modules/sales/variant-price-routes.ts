import { z } from "zod";
import {
  salesVariantPolicyInput,
  salesVariantPolicyQuery,
  salesVariantPolicyRevision,
  salesVariantPolicyView,
} from "../../../../../packages/schemas/src/sales-variant-pricing.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { PRICING_APPROVE, PRICING_READ } from "./permissions.ts";
import {
  publishVariantPricePolicy,
  readVariantPricePolicy,
} from "./variant-price-policy.ts";

const path =
  "/api/projects/:projectId/sales/pricing/articles/:id/variant-policy";
const id = z.uuid().toLowerCase();
const declare = (schema: z.ZodType, io: "input" | "output" = "output") =>
  z.toJSONSchema(schema, { target: "draft-7", io });
const validatorCompiler = () => (value: unknown) => ({ value });
const config = { openApiResponse: "declared" } as const;

export const variantPriceRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    path,
    {
      config,
      validatorCompiler,
      schema: {
        querystring: declare(salesVariantPolicyQuery, "input"),
        response: { 200: declare(salesVariantPolicyView) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_READ,
        (tx, s, params) => {
          const { on, listId, ...target } = salesVariantPolicyQuery.parse(
            req.query,
          );
          return readVariantPricePolicy(
            tx,
            s,
            id.parse(params.id),
            { ...target, listId: listId ?? null },
            on ?? new Date().toISOString().slice(0, 10),
          );
        },
        { readOnly: true },
      );
    },
  );

  app.post(
    path,
    {
      config: { ...config, rateLimit: { max: 30, timeWindow: "1 minute" } },
      validatorCompiler,
      schema: {
        body: declare(salesVariantPolicyInput, "input"),
        response: { 200: declare(salesVariantPolicyRevision) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PRICING_APPROVE, (tx, s, params) =>
        publishVariantPricePolicy(
          tx,
          s,
          id.parse(params.id),
          salesVariantPolicyInput.parse(req.body),
        ),
      );
    },
  );
};
