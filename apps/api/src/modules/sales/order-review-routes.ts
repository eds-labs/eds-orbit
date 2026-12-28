import { z } from "zod";
import {
  orderReviewHold,
  orderReviewHoldInput,
  orderReviewHoldKind,
  orderReviewId,
  orderReviewList,
  orderReviewQuery,
  orderReviewReleaseInput,
  orderReviewRule,
  orderReviewRuleInput,
  orderReviewRuleList,
  orderReviewRuleTest,
  orderReviewRuleTestInput,
  orderReviewSubmitInput,
  orderReviewVersionInput,
  orderReviewView,
  type OrderReviewAssessment,
  type OrderReviewPolicy,
  type OrderReviewReason,
  type OrderReviewRuleTestInput,
} from "../../../../../packages/schemas/src/sales-order-review.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import {
  readOrderReviewHold, requireOrderReview, saveOrderReviewHold,
} from "./order-review-access.ts";
import { evaluateOrderReview } from "./order-review-evaluation.ts";
import {
  readOrderReview, readOrderReviews, recheckOrderReview, releaseOrderReview,
  reviewEvidenceForOrder, reviewSourceForOrder, submitOrderReview,
} from "./order-review-processing.ts";
import {
  changeOrderReviewRuleState, readOrderReviewRules, resolveOrderReviewRules,
  saveOrderReviewRule, sourceForReviewRule,
} from "./order-review-rules.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";

const project = z.object({ projectId: orderReviewId });
const record = project.extend({ id: orderReviewId });
const hold = record.extend({ kind: orderReviewHoldKind });
const readOnly = { readOnly: true } as const;

function options(view: z.ZodType, params: z.ZodType, parts: {
  body?: z.ZodType; query?: z.ZodType;
} = {}) {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...schema } = z.toJSONSchema(value, { target: "draft-7", io });
    return schema;
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      params: contract(params, "input"),
      ...(parts.body && { body: contract(parts.body, "input") }),
      ...(parts.query && { querystring: contract(parts.query, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

function syntheticAssessment(
  scenario: NonNullable<OrderReviewRuleTestInput["scenario"]>,
  policy: OrderReviewPolicy,
): OrderReviewAssessment {
  const cases: Record<Exclude<typeof scenario, "valid">, OrderReviewReason> = {
    missing_address: { code: "SHIPPING_ADDRESS_REQUIRED", level: "hard" },
    unpaid: { code: "ORDER_REVIEW_PAYMENT_REQUIRED", level: "waiting" },
    unmapped: { code: "COMMERCE_ORDER_LINE_UNMAPPED", level: "hard" },
    short_stock: { code: "ORDER_REVIEW_STOCK_SHORT", level: policy.stock === "backorder" ? "informational" : "review" },
    blocked: { code: "SALES_CUSTOMER_REVIEW_HOLD", level: "hard" },
    price_mismatch: { code: "ORDER_REVIEW_PRICE_MISMATCH", level: "review" },
    tax_mismatch: { code: "ORDER_REVIEW_TAX_MISMATCH", level: "hard" },
    shipping_method_missing: { code: "SHIPPING_METHOD_REQUIRED", level: "hard" },
    discount_pending: { code: "SALES_DISCOUNT_APPROVAL_REQUIRED", level: "hard" },
  };
  const reasons: OrderReviewReason[] = scenario === "valid"
    ? (policy.payments.length ? [] : [{ code: "ORDER_REVIEW_PAYMENT_METHOD_UNCONFIGURED", level: "review" }])
    : [cases[scenario]];
  return {
    reasons,
    partialDeliveryAllowed: policy.partialDelivery,
    readyAfterRelease: (scenario === "valid" && !reasons.length) || (
      scenario === "short_stock" && policy.stock === "backorder" && policy.partialDelivery
    ),
  };
}

export const orderReviewRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/finance/sales";
  const rules = base + "/order-review-rules";
  const reviews = base + "/order-reviews";
  const holds = base + "/order-review-holds/:kind/:id";

  app.get(rules, options(orderReviewRuleList, project), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, readOrderReviewRules, readOnly);
  });
  app.post(rules, options(orderReviewRule, project, { body: orderReviewRuleInput }), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope) =>
      saveOrderReviewRule(tx, scope, orderReviewRuleInput.parse(req.body)),
    ),
  );
  app.post(rules + "/test", options(orderReviewRuleTest, project, { body: orderReviewRuleTestInput }), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, async (tx, scope) => {
      await requireOrderReview(tx, scope, SETTINGS);
      const input = orderReviewRuleTestInput.parse(req.body);
      const evidence = input.orderId ? await reviewEvidenceForOrder(tx, scope, input.orderId) : undefined;
      const source = input.orderId
        ? evidence?.source ?? await reviewSourceForOrder(tx, scope, input.orderId)
        : input.source ?? sourceForReviewRule(input.scope);
      const resolved = await resolveOrderReviewRules(tx, scope, source, input);
      let assessment: OrderReviewAssessment;
      if (input.orderId && evidence) {
        assessment = orderReviewAssessmentView(await evaluateOrderReview(
          tx, scope, input.orderId, resolved.policy, evidence.paymentEvidence,
          { commerceImport: evidence.commerceImport, importedTotals: evidence.totals, handoff: evidence.handoff, releasedChannelPrices: evidence.releasedChannelPrices, enforceImportedPriceApproval: evidence.enforceImportedPriceApproval },
        ));
        assessment.reasons.push(...evidence.reasons);
        if (evidence.reasons.some(({ level }) => level === "hard" || level === "waiting"))
          assessment.readyAfterRelease = false;
      } else {
        assessment = syntheticAssessment(input.scenario!, resolved.policy);
      }
      if (resolved.conflict) assessment.reasons.push({ code: "ORDER_REVIEW_RULE_CONFLICT", level: "review" });
      return { ...resolved, assessment };
    }, readOnly);
  });
  for (const [action, state] of [["publish", "active"], ["pause", "paused"]] as const) {
    app.post(rules + "/:id/" + action, options(orderReviewRule, record, { body: orderReviewVersionInput }), (req) =>
      inModule(auth, req, SETTINGS, async (tx, scope, params) => {
        const { expectedVersion } = orderReviewVersionInput.parse(req.body);
        return changeOrderReviewRuleState(tx, scope, orderReviewId.parse(params.id), expectedVersion, state);
      }),
    );
  }
  app.get(reviews, options(orderReviewList, project, { query: orderReviewQuery }), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope) =>
      readOrderReviews(tx, scope, orderReviewQuery.parse(req.query)), readOnly,
    );
  });
  app.get(reviews + "/:id", options(orderReviewView, record), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope, params) =>
      readOrderReview(tx, scope, orderReviewId.parse(params.id)), readOnly,
    );
  });
  app.post(reviews + "/submit", options(orderReviewView, project, { body: orderReviewSubmitInput }), (req) =>
    inModule(auth, req, WRITE, (tx, scope) =>
      submitOrderReview(tx, scope, orderReviewSubmitInput.parse(req.body)),
    ),
  );
  app.post(reviews + "/:id/recheck", options(orderReviewView, record, { body: orderReviewVersionInput }), (req) =>
    inModule(auth, req, WRITE, (tx, scope, params) =>
      recheckOrderReview(tx, scope, orderReviewId.parse(params.id), orderReviewVersionInput.parse(req.body)),
    ),
  );
  app.post(reviews + "/:id/release", options(orderReviewView, record, { body: orderReviewReleaseInput }), (req) =>
    inModule(auth, req, WRITE, (tx, scope, params) =>
      releaseOrderReview(tx, scope, orderReviewId.parse(params.id), orderReviewReleaseInput.parse(req.body)),
    ),
  );
  app.get(holds, options(orderReviewHold, hold), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope) => {
      const { kind, id } = hold.parse(req.params);
      return readOrderReviewHold(tx, scope, kind, id);
    }, readOnly);
  });
  app.put(holds, options(orderReviewHold, hold, { body: orderReviewHoldInput }), (req) =>
    inModule(auth, req, WRITE, (tx, scope) => {
      const { kind, id } = hold.parse(req.params);
      return saveOrderReviewHold(tx, scope, kind, id, orderReviewHoldInput.parse(req.body));
    }),
  );
};

function orderReviewAssessmentView({
  reasons, expectedVersion, approvalHash, partialDeliveryAllowed, readyAfterRelease,
}: OrderReviewAssessment): OrderReviewAssessment {
  return { reasons, expectedVersion, approvalHash, partialDeliveryAllowed, readyAfterRelease };
}
