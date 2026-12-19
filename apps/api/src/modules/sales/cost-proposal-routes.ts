import { z } from "zod";
import {
  salesCostProposalPage,
  salesCostProposalQuery,
  salesCostWatchCheck,
  salesCostWatchInput,
  salesCostWatchPage,
  salesCostWatchQuery,
  salesCostWatchView,
} from "../../../../../packages/schemas/src/sales-cost-proposals.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { articlePricingRoute } from "./article-price-routes.ts";
import {
  checkCostWatch,
  configureCostWatch,
  listCostProposals,
  listCostWatches,
} from "./cost-proposals.ts";
import { inModule } from "./http.ts";
import { CALCULATION_MANAGE, CALCULATION_READ } from "./permissions.ts";

const base = "/api/projects/:projectId/sales/pricing/cost-proposals";
const uuid = z.uuid().toLowerCase();

export const salesCostProposalRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    `${base}/watches`,
    articlePricingRoute(salesCostWatchPage, {
      key: "querystring",
      schema: salesCostWatchQuery,
    }),
    (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        request,
        CALCULATION_READ,
        (tx, scope) => {
          const { articleId, page } = salesCostWatchQuery.parse(request.query);
          return listCostWatches(tx, scope, articleId, page);
        },
        { readOnly: true },
      );
    },
  );

  app.get(
    base,
    articlePricingRoute(salesCostProposalPage, {
      key: "querystring",
      schema: salesCostProposalQuery,
    }),
    (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        request,
        CALCULATION_READ,
        (tx, scope) => {
          const { watchId, page } = salesCostProposalQuery.parse(request.query);
          return listCostProposals(tx, scope, watchId, page);
        },
        { readOnly: true },
      );
    },
  );

  app.post(
    `${base}/watches`,
    articlePricingRoute(salesCostWatchView, {
      key: "body",
      schema: salesCostWatchInput,
    }),
    (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, request, CALCULATION_MANAGE, (tx, scope) =>
        configureCostWatch(tx, scope, salesCostWatchInput.parse(request.body)),
      );
    },
  );

  app.post(
    `${base}/watches/:id/check`,
    articlePricingRoute(salesCostWatchCheck, {
      key: "body",
      schema: z.strictObject({}),
    }),
    (request, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        request,
        CALCULATION_MANAGE,
        (tx, scope, { id }) => {
          z.strictObject({}).parse(request.body);
          return checkCostWatch(tx, scope, uuid.parse(id));
        },
      );
    },
  );
};
