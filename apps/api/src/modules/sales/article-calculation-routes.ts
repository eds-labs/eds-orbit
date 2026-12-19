import { z } from "zod";
import {
  articleCalculationInput,
  articleCalculationView,
} from "../../../../../packages/schemas/src/sales-article-calculation.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import {
  articleCalculationPublicationDraft,
  articleCalculationPublicationInput,
  articleCalculationPublicationReview,
} from "../../../../../packages/schemas/src/sales-article-calculation-publication.ts";
import {
  salesPriceCurrency,
  salesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import {
  articleMarginInput,
  articleMarginRevision,
  articleMarginView,
} from "../../../../../packages/schemas/src/sales-article-prices.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { assertArticlePricingReference } from "../inventory/contract.ts";
import {
  previewArticlePricePublication,
  publishArticleCalculation,
  reviewArticleCalculation,
} from "./article-calculation-publication.ts";
import {
  appendArticleMarginPolicy,
  readArticleMarginPolicy,
} from "./article-margin-policy.ts";
import {
  articlePricingBase,
  articlePricingRoute,
} from "./article-price-routes.ts";
import { inModule } from "./http.ts";
import {
  CALCULATION_MANAGE,
  CALCULATION_READ,
  PRICING_APPROVE,
  PRICING_READ,
} from "./permissions.ts";

const routeId = z.uuid().toLowerCase();
const policyQuery = z.strictObject({ currency: salesPriceCurrency });

export const articleCalculationRoutes: RoutesContribution = ({ app, auth }) => {
  const base = `${articlePricingBase}/calculation`;
  app.post(
    `${base}/preview`,
    articlePricingRoute(articleCalculationView, {
      key: "body",
      schema: articleCalculationInput,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        CALCULATION_READ,
        (tx, scope, { id }) =>
          reviewArticleCalculation(
            tx,
            scope,
            routeId.parse(id),
            articleCalculationInput.parse(req.body),
          ),
        { readOnly: true },
      );
    },
  );

  app.get(
    `${base}/policy`,
    articlePricingRoute(articleMarginView, {
      key: "querystring",
      schema: policyQuery,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        CALCULATION_READ,
        async (tx, scope, { id }) => {
          authorize(scope, PRICING_READ);
          const articleId = routeId.parse(id);
          await assertArticlePricingReference(tx, scope, articleId);
          return {
            policy: await readArticleMarginPolicy(
              tx,
              scope,
              articleId,
              policyQuery.parse(req.query).currency,
            ),
            canManage: can(scope, CALCULATION_MANAGE),
          };
        },
        { readOnly: true },
      );
    },
  );

  app.post(
    `${base}/policy`,
    articlePricingRoute(articleMarginRevision, {
      key: "body",
      schema: articleMarginInput,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        CALCULATION_MANAGE,
        async (tx, scope, { id }) => {
          authorize(scope, PRICING_READ);
          authorize(scope, CALCULATION_READ);
          const articleId = routeId.parse(id);
          await assertArticlePricingReference(tx, scope, articleId);
          return appendArticleMarginPolicy(
            tx,
            scope,
            articleId,
            articleMarginInput.parse(req.body),
          );
        },
      );
    },
  );

  app.post(
    `${base}/publication/preview`,
    articlePricingRoute(articleCalculationPublicationReview, {
      key: "body",
      schema: articleCalculationPublicationDraft,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_APPROVE,
        (tx, scope, { id }) =>
          previewArticlePricePublication(
            tx,
            scope,
            routeId.parse(id),
            articleCalculationPublicationDraft.parse(req.body),
          ),
        { readOnly: true },
      );
    },
  );

  app.post(
    `${base}/publish`,
    articlePricingRoute(salesPriceRuleRevision, {
      key: "body",
      schema: articleCalculationPublicationInput,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PRICING_APPROVE, (tx, scope, { id }) =>
        publishArticleCalculation(
          tx,
          scope,
          routeId.parse(id),
          articleCalculationPublicationInput.parse(req.body),
        ),
      );
    },
  );
};
