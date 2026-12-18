import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { CONDITIONS_READ, PRICING_READ, READ } from "./permissions.ts";
import {
  priceQuoteInput,
  projectPriceQuote,
  publicPriceQuote,
  quoteSalePrices,
} from "./price-quote.ts";

const declared = (schema: z.ZodType, io: "input" | "output" = "output") =>
  z.toJSONSchema(schema, { target: "draft-7", io, unrepresentable: "any" });
const batch = z.strictObject({
  items: z.array(priceQuoteInput).min(1).max(10),
});
const batchResponse = z.strictObject({ items: z.array(publicPriceQuote) });
const base = "/api/projects/:projectId/sales/pricing/quote";

export const priceQuoteRoutes: RoutesContribution = ({ app, auth }) => {
  const config = {
    openApiResponse: "declared",
    rateLimit: { max: 30, timeWindow: "1 minute" },
  } as const;
  const validatorCompiler = () => (value: unknown) => ({ value });
  app.post(
    base,
    {
      config,
      validatorCompiler,
      schema: {
        body: declared(priceQuoteInput, "input"),
        response: { 200: declared(publicPriceQuote) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, async (tx, s) => {
        const [quote] = await quoteSalePrices(tx, s, [
          priceQuoteInput.parse(req.body),
        ]);
        return projectPriceQuote(quote!, can(s, PRICING_READ) && can(s, CONDITIONS_READ));
      });
    },
  );
  app.post(
    base + "/batch",
    {
      config,
      validatorCompiler,
      schema: {
        body: declared(batch, "input"),
        response: { 200: declared(batchResponse) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, async (tx, s) => ({
        items: (await quoteSalePrices(tx, s, batch.parse(req.body).items)).map(
          (quote) => projectPriceQuote(quote, can(s, PRICING_READ) && can(s, CONDITIONS_READ)),
        ),
      }));
    },
  );
};
