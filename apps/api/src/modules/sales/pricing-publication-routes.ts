import type { RouteShorthandOptions } from "fastify";
import { z } from "zod";
import {
  salesPricingPublicationInput,
  salesPricingPublicationPreview,
  salesPricingPublicationPreviewInput,
  salesPricingPublicationReceipt,
  salesPricingPublicationState,
} from "../../../../../packages/schemas/src/sales-pricing-publications.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { PRICING_APPROVE, PRICING_READ } from "./permissions.ts";
import {
  previewPricingPublication,
  publishPricingPublication,
  readPricingPublication,
} from "./pricing-publication-store.ts";

const base = "/api/projects/:projectId/sales/pricing/publications";

function jsonSchema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _version, ...definition } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return definition;
}

function route(output: z.ZodType, body?: z.ZodType): RouteShorthandOptions {
  return {
    ...(body ? { bodyLimit: 16 * 1024 } : {}),
    config: {
      openApiResponse: "declared",
      ...(body ? { rateLimit: { max: 30, timeWindow: "1 minute" } } : {}),
    },
    schema: {
      ...(body ? { body: jsonSchema(body, "input") } : {}),
      response: { 200: jsonSchema(output, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

export const pricingPublicationRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(base, route(salesPricingPublicationState), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, PRICING_READ, readPricingPublication, {
      readOnly: true,
    });
  });
  app.post(
    `${base}/preview`,
    route(salesPricingPublicationPreview, salesPricingPublicationPreviewInput),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_APPROVE,
        (tx, s) =>
          previewPricingPublication(
            tx,
            s,
            salesPricingPublicationPreviewInput.parse(req.body),
          ),
        { readOnly: true },
      );
    },
  );
  app.post(
    base,
    route(salesPricingPublicationReceipt, salesPricingPublicationInput),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PRICING_APPROVE, (tx, s) =>
        publishPricingPublication(
          tx,
          s,
          salesPricingPublicationInput.parse(req.body),
        ),
      );
    },
  );
};
