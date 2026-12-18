import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { inModule } from "./http.ts";
import { CONDITIONS_WRITE, PRICING_WRITE } from "./permissions.ts";
import {
  previewPricingDraft,
  pricingDraftPreviewInput,
  pricingDraftPreviewResult,
} from "./pricing-draft-preview.ts";

export const pricingDraftPreviewRoute: RoutesContribution = ({ app, auth }) => {
  app.post(
    "/api/projects/:projectId/sales/pricing/drafts/preview",
    {
      bodyLimit: 16 * 1024,
      config: {
        openApiResponse: "declared",
        rateLimit: { max: 30, timeWindow: "1 minute" },
      },
      schema: {
        body: z.toJSONSchema(pricingDraftPreviewInput, {
          target: "draft-7",
          io: "input",
        }),
        response: {
          200: z.toJSONSchema(pricingDraftPreviewResult, {
            target: "draft-7",
            io: "output",
          }),
        },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_WRITE,
        (tx, s) => {
          const input = pricingDraftPreviewInput.parse(req.body);
          if (input.value.kind === "matrix") authorize(s, CONDITIONS_WRITE);
          return previewPricingDraft(tx, s, input);
        },
        { readOnly: true },
      );
    },
  );
};
