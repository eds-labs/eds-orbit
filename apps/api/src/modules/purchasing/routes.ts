import {
  deliveryTerm,
  deliveryTermCreate,
  deliveryTermPage,
  deliveryTermQuery,
  deliveryTermUpdate,
  supplierDeliveryTermUpdate,
  supplierDeliveryTermView,
} from "../../../../../packages/schemas/src/purchasing-delivery-terms.ts";
import {
  createDeliveryTerm,
  getSupplierDeliveryTerm,
  listDeliveryTerms,
  updateDeliveryTerm,
  updateSupplierDeliveryTerm,
} from "./delivery-terms.ts";
import type {
  FastifyReply,
  FastifyRequest,
  RouteShorthandOptions,
} from "fastify";
import { z } from "zod";
import {
  partnerProfileChoices,
  partnerProfileQuery,
} from "../../../../../packages/schemas/src/partner-profile-picker.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  supplierAgreementQuery,
  supplierAgreementUpdate,
  supplierAgreementView,
} from "../../../../../packages/schemas/src/purchasing-supplier-agreement.ts";
import {
  readSupplierAgreement,
  updateSupplierAgreement,
} from "./supplier-agreement.ts";
import { purchaseOrderColumn } from "../../../../../packages/schemas/src/purchasing-orders.ts";
import {
  supplierDeliveryDaysUpdate,
  supplierDeliveryDaysView,
} from "../../../../../packages/schemas/src/purchasing-delivery-days.ts";
import {
  supplierDropshippingView,
  supplierDropshippingUpdate,
} from "../../../../../packages/schemas/src/purchasing-dropshipping.ts";
import {
  supplierDropshippingFeeUpdate,
  supplierDropshippingFeeView,
} from "../../../../../packages/schemas/src/purchasing-dropshipping-fee.ts";
import {
  supplierOrderMinimumUpdate,
  supplierOrderMinimumView,
} from "../../../../../packages/schemas/src/purchasing-order-minimum.ts";
import {
  supplierFreightUpdate,
  supplierFreightView,
} from "../../../../../packages/schemas/src/purchasing-freight.ts";
import {
  supplierPaymentMethodOptionsView,
  supplierPaymentTermOptionsQuery,
  supplierPaymentTermOptionsView,
} from "../../../../../packages/schemas/src/purchasing-payment-terms.ts";
import {
  readSupplierFreight,
  updateSupplierFreight,
} from "./supplier-freight.ts";
import {
  readSupplierDeliveryDays,
  updateSupplierDeliveryDays,
} from "./supplier-delivery-days.ts";
import {
  readSupplierOrderMinimum,
  updateSupplierOrderMinimum,
} from "./supplier-order-minimum.ts";
import {
  readSupplierDropshippingFee,
  updateSupplierDropshippingFee,
} from "./dropshipping-fee.ts";
import {
  readSupplierDropshipping,
  updateSupplierDropshipping,
} from "./dropshipping-policy.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import {
  directoryPreferenceSchema,
  readListPreference,
  writeListPreference,
} from "../../platform/modules/record-list-preference.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { userScoped } from "../../platform/tenancy/scope.ts";
import {
  searchPartnerIdentities,
  supplierDocumentDetails,
} from "../crm/contract.ts";
import { DomainError } from "../../shared.ts";
import {
  supplierDocumentOptions,
  supplierDocumentQuery,
} from "../../../../../packages/schemas/src/purchasing-supplier-document.ts";
import { purchasingArticleSearch } from "../inventory/contract.ts";
import * as sources from "./sources.ts";
import * as prices from "./prices.ts";
import { supplierImportPreviewRoutes } from "./supplier-import-routes.ts";
import { supplierStockRoutes } from "./supplier-stock-routes.ts";
import { supplierPriceListRoutes } from "./price-list-routes.ts";
import { purchaseCostBasisRoutes } from "./cost-basis-routes.ts";
import { supplierFeedProfileRoutes } from "./supplier-feed-profile-routes.ts";
import { supplierImportBatchRoutes } from "./supplier-import-batch-routes.ts";
import { purchaseOrderDraftRoutes } from "./order-draft-routes.ts";
import { purchasingReplenishmentRoutes } from "./replenishment.ts";
import { purchaseOrderRoutes } from "./order-routes.ts";
import { purchaseReplacementRoutes } from "./order-replacement-routes.ts";
import { purchaseSupplierReturnRoutes } from "./supplier-return-routes.ts";
import {
  createPurchaseReceipt,
  purchaseReceipt,
  purchaseReceiptPage,
  purchaseReceiptPositions,
  purchaseReceiptQuery,
} from "../../../../../packages/schemas/src/purchasing-receipts.ts";
import {
  listPurchaseReceipts,
  purchaseReceiptPositionOptions,
  readPurchaseReceipt,
  recordPurchaseReceipt,
} from "./order-receipts.ts";
import {
  DELIVERY_DAYS_MANAGE,
  DROPSHIPPING_MANAGE,
  FREIGHT_MANAGE,
  ORDER_MINIMUM_MANAGE,
  SUPPLIER_AGREEMENT_MANAGE,
  SUPPLIER_DOCUMENT_READ,
  ORDER_RECEIVE,
  PRICE_READ,
  PRICE_PUBLISH,
  PRICE_WRITE,
  READ,
  SETTINGS,
  STOCK_READ,
  WRITE,
} from "./permissions.ts";
import * as schemas from "../../../../../packages/schemas/src/purchasing.ts";
import {
  priceComparisonQuery,
  priceComparisonView,
} from "../../../../../packages/schemas/src/purchasing-comparison.ts";
import { compareArticlePrices } from "./price-comparison.ts";
import {
  purchasingPartnerOrdersQuery,
  purchasingPartnerOrdersView,
  purchasingPartnerPriceHistoryQuery,
  purchasingPartnerPriceHistoryView,
  purchasingPartnerReliabilityQuery,
  purchasingPartnerReliabilityView,
  purchasingPriceRevisionView,
} from "../../../../../packages/schemas/src/purchasing-partner-history.ts";
import {
  partnerOrders,
  partnerPriceHistory,
  partnerReliability,
} from "./partner-history.ts";
import * as suppliers from "./suppliers.ts";

function jsonSchema(schema: z.ZodType, io: "input" | "output") {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

function route(
  response: z.ZodType,
  input?: { body: z.ZodType } | { querystring: z.ZodType },
): RouteShorthandOptions {
  return {
    config: { openApiResponse: "declared" },
    schema: {
      ...(input && "body" in input
        ? { body: jsonSchema(input.body, "input") }
        : {}),
      ...(input && "querystring" in input
        ? { querystring: jsonSchema(input.querystring, "input") }
        : {}),
      response: { 200: jsonSchema(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

const listId = "purchasing.suppliers";
const orderListId = "purchasing.orders";
export const routes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/purchasing";
  const supplierPath = `${base}/suppliers`;
  const groupPath = `${base}/supplier-groups`;
  const preferencePath = `${base}/supplier-list-preference`;
  const id = (req: FastifyRequest) =>
    schemas.uuid.parse((req.params as { id: string }).id);

  app.addHook(
    "onSend",
    async (_req: FastifyRequest, reply: FastifyReply, payload) => {
      reply.header("Cache-Control", "private, no-store");
      return payload;
    },
  );

  async function inPurchasing<T>(
    request: FastifyRequest,
    permission: PermissionDef,
    task: (tx: DbTx, scope: Scope) => Promise<T>,
    personal = false,
  ) {
    const { projectId } = request.params as { projectId: string };
    const scope = await scopeFor(auth, request, projectId, permission);
    const work = async (tx: DbTx) => {
      await assertModuleEnabled(tx, scope, "purchasing");
      return task(tx, scope);
    };
    return personal
      ? userScoped(scope, work)
      : scoped(scope.workspaceId, scope.projectId, work);
  }

  const deliveryTermsPath = `${base}/delivery-terms`;
  app.get(
    deliveryTermsPath,
    route(deliveryTermPage, { querystring: deliveryTermQuery }),
    (req) =>
      inPurchasing(req, READ, (tx, scope) =>
        listDeliveryTerms(tx, scope, deliveryTermQuery.parse(req.query)),
      ),
  );
  app.post(
    deliveryTermsPath,
    route(deliveryTerm, { body: deliveryTermCreate }),
    (req) =>
      inPurchasing(req, SETTINGS, (tx, scope) =>
        createDeliveryTerm(tx, scope, deliveryTermCreate.parse(req.body)),
      ),
  );
  app.patch(
    `${deliveryTermsPath}/:id`,
    route(deliveryTerm, { body: deliveryTermUpdate }),
    (req) =>
      inPurchasing(req, SETTINGS, (tx, scope) =>
        updateDeliveryTerm(
          tx,
          scope,
          id(req),
          deliveryTermUpdate.parse(req.body),
        ),
      ),
  );
  const supplierDeliveryTermPath = `${supplierPath}/:id/delivery-term`;
  app.get(supplierDeliveryTermPath, route(supplierDeliveryTermView), (req) =>
    inPurchasing(req, READ, (tx, scope) =>
      getSupplierDeliveryTerm(tx, scope, id(req)),
    ),
  );
  app.put(
    supplierDeliveryTermPath,
    route(supplierDeliveryTermView, { body: supplierDeliveryTermUpdate }),
    (req) =>
      inPurchasing(req, SETTINGS, (tx, scope) =>
        updateSupplierDeliveryTerm(
          tx,
          scope,
          id(req),
          supplierDeliveryTermUpdate.parse(req.body),
        ),
      ),
  );

  app.get(
    `${supplierPath}/:id/document-options`,
    route(supplierDocumentOptions, { querystring: supplierDocumentQuery }),
    (req) =>
      inPurchasing(req, SUPPLIER_DOCUMENT_READ, async (tx, scope) => {
        const supplier = await tx.purchasingSupplier.findFirst({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: id(req),
          },
          select: { partnerId: true },
        });
        if (!supplier) throw new DomainError("NOT_FOUND", 404);
        const { q } = supplierDocumentQuery.parse(req.query);
        return supplierDocumentDetails(tx, scope, supplier.partnerId, q);
      }),
  );

  app.get(
    supplierPath,
    route(schemas.supplierPage, { querystring: schemas.supplierQuery }),
    (req) =>
      inPurchasing(req, READ, (tx, scope) =>
        suppliers.listSuppliers(
          tx,
          scope,
          schemas.supplierQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${supplierPath}/:id`, route(schemas.supplier), (req) =>
    inPurchasing(req, READ, (tx, scope) =>
      suppliers.supplierDetails(tx, scope, id(req)),
    ),
  );
  const agreementPath = `${supplierPath}/:id/agreement`;
  app.get(
    agreementPath,
    route(supplierAgreementView, { querystring: supplierAgreementQuery }),
    (req) =>
      inPurchasing(req, SUPPLIER_AGREEMENT_MANAGE, (tx, scope) =>
        readSupplierAgreement(
          tx,
          scope,
          id(req),
          supplierAgreementQuery.parse(req.query).q,
        ),
      ),
  );
  app.put(
    agreementPath,
    route(supplierAgreementView, { body: supplierAgreementUpdate }),
    (req) =>
      inPurchasing(req, SUPPLIER_AGREEMENT_MANAGE, (tx, scope) =>
        updateSupplierAgreement(
          tx,
          scope,
          id(req),
          supplierAgreementUpdate.parse(req.body),
        ),
      ),
  );
  app.get(
    `${supplierPath}/:id/payment-term-options`,
    route(supplierPaymentTermOptionsView, {
      querystring: supplierPaymentTermOptionsQuery,
    }),
    (req) =>
      inPurchasing(req, PRICE_WRITE, (tx, scope) =>
        suppliers.supplierPaymentTermOptions(
          tx,
          scope,
          id(req),
          supplierPaymentTermOptionsQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${supplierPath}/:id/payment-method-options`,
    route(supplierPaymentMethodOptionsView, {
      querystring: supplierPaymentTermOptionsQuery,
    }),
    (req) =>
      inPurchasing(req, PRICE_WRITE, (tx, scope) =>
        suppliers.supplierPaymentMethodOptions(
          tx,
          scope,
          id(req),
          supplierPaymentTermOptionsQuery.parse(req.query),
        ),
      ),
  );
  app.post(
    supplierPath,
    route(schemas.supplier, { body: schemas.createSupplier }),
    (req) =>
      inPurchasing(req, WRITE, (tx, scope) =>
        suppliers.registerSupplier(
          tx,
          scope,
          schemas.createSupplier.parse(req.body),
        ),
      ),
  );
  app.patch(
    `${supplierPath}/:id`,
    route(schemas.supplier, { body: schemas.patchSupplier }),
    (req) =>
      inPurchasing(req, WRITE, (tx, scope) =>
        suppliers.updateSupplier(
          tx,
          scope,
          id(req),
          schemas.patchSupplier.parse(req.body),
        ),
      ),
  );
  app.get(
    `${base}/partners`,
    route(schemas.partnerPicker, { querystring: schemas.partnerQuery }),
    (req) =>
      inPurchasing(req, WRITE, async (tx, scope) => ({
        items: await searchPartnerIdentities(
          tx,
          scope,
          schemas.partnerQuery.parse(req.query).q,
        ),
      })),
  );
  app.get(
    `${base}/partner-choices`,
    route(partnerProfileChoices, { querystring: partnerProfileQuery }),
    (req) =>
      inPurchasing(req, WRITE, (tx, scope) =>
        suppliers.supplierPartnerChoices(
          tx,
          scope,
          partnerProfileQuery.parse(req.query),
        ),
      ),
  );
  const partnerHistoryPath = `${base}/partners/:id`;
  app.get(
    `${partnerHistoryPath}/orders`,
    route(purchasingPartnerOrdersView, {
      querystring: purchasingPartnerOrdersQuery,
    }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        partnerOrders(tx, scope, id(req), req.query),
      ),
  );
  app.get(
    `${partnerHistoryPath}/prices`,
    route(purchasingPartnerPriceHistoryView, {
      querystring: purchasingPartnerPriceHistoryQuery,
    }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        partnerPriceHistory(tx, scope, id(req), req.query),
      ),
  );
  app.get(
    `${partnerHistoryPath}/reliability`,
    route(purchasingPartnerReliabilityView, {
      querystring: purchasingPartnerReliabilityQuery,
    }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        partnerReliability(tx, scope, id(req), req.query),
      ),
  );
  app.get(
    groupPath,
    route(schemas.groupPage, { querystring: schemas.groupQuery }),
    (req) =>
      inPurchasing(req, READ, (tx, scope) =>
        suppliers.listGroups(tx, scope, schemas.groupQuery.parse(req.query)),
      ),
  );
  app.post(
    groupPath,
    route(schemas.group, { body: schemas.createGroup }),
    (req) =>
      inPurchasing(req, SETTINGS, (tx, scope) =>
        suppliers.registerGroup(tx, scope, schemas.createGroup.parse(req.body)),
      ),
  );
  app.patch(
    `${groupPath}/:id`,
    route(schemas.group, { body: schemas.patchGroup }),
    (req) =>
      inPurchasing(req, SETTINGS, (tx, scope) =>
        suppliers.updateGroup(
          tx,
          scope,
          id(req),
          schemas.patchGroup.parse(req.body),
        ),
      ),
  );

  app.get(
    `${base}/articles`,
    route(schemas.articleReferencePage, {
      querystring: schemas.articleReferenceQuery,
    }),
    (req) =>
      inPurchasing(req, WRITE, (tx, scope) =>
        purchasingArticleSearch(
          tx,
          scope,
          schemas.articleReferenceQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${base}/articles/:id/packaging-options`,
    route(schemas.sourcePackagingOptions),
    (req) =>
      inPurchasing(req, WRITE, (tx, scope) =>
        sources.getArticlePackagingOptions(tx, scope, id(req)),
      ),
  );
  app.get(
    `${base}/articles/:id/price-comparison`,
    route(priceComparisonView, { querystring: priceComparisonQuery }),
    (req) =>
      inPurchasing(req, PRICE_READ, async (tx, scope) => {
        await scopeFor(auth, req, scope.projectId, STOCK_READ);
        return compareArticlePrices(
          tx,
          scope,
          id(req),
          priceComparisonQuery.parse(req.query),
        );
      }),
  );
  app.get(
    `${base}/articles/:id/sources`,
    route(schemas.articleSourcingPage, { querystring: schemas.sourceQuery }),
    (req) =>
      inPurchasing(req, READ, (tx, scope) =>
        sources.listArticleSources(
          tx,
          scope,
          id(req),
          schemas.sourceQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${supplierPath}/:id/dropshipping`,
    route(supplierDropshippingView),
    (req) =>
      inPurchasing(req, READ, (tx, scope) =>
        readSupplierDropshipping(tx, scope, id(req)),
      ),
  );
  app.put(
    `${supplierPath}/:id/dropshipping`,
    route(supplierDropshippingView, { body: supplierDropshippingUpdate }),
    (req) =>
      inPurchasing(req, DROPSHIPPING_MANAGE, (tx, scope) =>
        updateSupplierDropshipping(
          tx,
          scope,
          id(req),
          supplierDropshippingUpdate.parse(req.body),
        ),
      ),
  );
  app.get(
    `${supplierPath}/:id/dropshipping-fee`,
    route(supplierDropshippingFeeView),
    (req) =>
      inPurchasing(req, DROPSHIPPING_MANAGE, (tx, scope) =>
        readSupplierDropshippingFee(tx, scope, id(req)),
      ),
  );
  app.put(
    `${supplierPath}/:id/dropshipping-fee`,
    route(supplierDropshippingFeeView, { body: supplierDropshippingFeeUpdate }),
    (req) =>
      inPurchasing(req, DROPSHIPPING_MANAGE, (tx, scope) =>
        updateSupplierDropshippingFee(
          tx,
          scope,
          id(req),
          supplierDropshippingFeeUpdate.parse(req.body),
        ),
      ),
  );
  app.get(
    `${supplierPath}/:id/order-minimum`,
    route(supplierOrderMinimumView),
    (req) =>
      inPurchasing(req, ORDER_MINIMUM_MANAGE, (tx, scope) =>
        readSupplierOrderMinimum(tx, scope, id(req)),
      ),
  );
  app.put(
    `${supplierPath}/:id/order-minimum`,
    route(supplierOrderMinimumView, { body: supplierOrderMinimumUpdate }),
    (req) =>
      inPurchasing(req, ORDER_MINIMUM_MANAGE, (tx, scope) =>
        updateSupplierOrderMinimum(
          tx,
          scope,
          id(req),
          supplierOrderMinimumUpdate.parse(req.body),
        ),
      ),
  );
  app.get(`${supplierPath}/:id/freight`, route(supplierFreightView), (req) =>
    inPurchasing(req, FREIGHT_MANAGE, (tx, scope) =>
      readSupplierFreight(tx, scope, id(req)),
    ),
  );
  app.put(
    `${supplierPath}/:id/freight`,
    route(supplierFreightView, { body: supplierFreightUpdate }),
    (req) =>
      inPurchasing(req, FREIGHT_MANAGE, (tx, scope) =>
        updateSupplierFreight(
          tx,
          scope,
          id(req),
          supplierFreightUpdate.parse(req.body),
        ),
      ),
  );
  app.get(
    `${supplierPath}/:id/delivery-days`,
    route(supplierDeliveryDaysView),
    (req) =>
      inPurchasing(req, DELIVERY_DAYS_MANAGE, (tx, scope) =>
        readSupplierDeliveryDays(tx, scope, id(req)),
      ),
  );
  app.put(
    `${supplierPath}/:id/delivery-days`,
    route(supplierDeliveryDaysView, { body: supplierDeliveryDaysUpdate }),
    (req) =>
      inPurchasing(req, DELIVERY_DAYS_MANAGE, (tx, scope) =>
        updateSupplierDeliveryDays(
          tx,
          scope,
          id(req),
          supplierDeliveryDaysUpdate.parse(req.body),
        ),
      ),
  );
  app.get(
    `${supplierPath}/:id/sources`,
    route(schemas.sourcePage, { querystring: schemas.sourceQuery }),
    (req) =>
      inPurchasing(req, READ, (tx, scope) =>
        sources.listSupplierSources(
          tx,
          scope,
          id(req),
          schemas.sourceQuery.parse(req.query),
        ),
      ),
  );
  app.post(
    `${supplierPath}/:id/sources`,
    route(schemas.source, { body: schemas.createArticleSupplierSource }),
    (req) =>
      inPurchasing(req, WRITE, async (tx, scope) => {
        const input = schemas.createArticleSupplierSource.parse(req.body);
        if (input.initialPrice) await scopeFor(auth, req, scope.projectId, PRICE_PUBLISH);
        return sources.registerArticleSource(tx, scope, id(req), input);
      }),
  );
  app.get(
    `${supplierPath}/:id/articles/:articleId/price-options`,
    route(schemas.priceOptions),
    (req) =>
      inPurchasing(req, PRICE_WRITE, (tx, scope) =>
        prices.articlePriceOptions(tx, scope, id(req),
          schemas.uuid.parse((req.params as { articleId: string }).articleId)),
      ),
  );
  app.patch(
    `${supplierPath}/:id/sources/:sourceId`,
    route(schemas.source, { body: schemas.patchSource }),
    (req) =>
      inPurchasing(req, WRITE, (tx, scope) =>
        sources.updateSource(
          tx,
          scope,
          id(req),
          schemas.uuid.parse((req.params as { sourceId: string }).sourceId),
          schemas.patchSource.parse(req.body),
        ),
      ),
  );

  const pricePath = `${supplierPath}/:id/sources/:sourceId`;
  const sourceId = (req: FastifyRequest) =>
    schemas.uuid.parse((req.params as { sourceId: string }).sourceId);
  app.get(`${pricePath}/price-options`, route(schemas.priceOptions), (req) =>
    inPurchasing(req, PRICE_WRITE, (tx, scope) =>
      prices.priceOptions(tx, scope, id(req), sourceId(req)),
    ),
  );
  app.get(
    `${pricePath}/prices`,
    route(schemas.sourcePricePage, { querystring: schemas.sourcePriceHistoryQuery }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        prices.priceHistory(
          tx,
          scope,
          id(req),
          sourceId(req),
          schemas.sourcePriceHistoryQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${pricePath}/prices/effective`,
    route(schemas.effectiveSourcePrice, {
      querystring: schemas.effectivePriceQuery,
    }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        prices.effectivePrice(
          tx,
          scope,
          id(req),
          sourceId(req),
          schemas.effectivePriceQuery.parse(req.query),
        ),
      ),
  );
  app.get(
    `${pricePath}/prices/:priceId`,
    route(purchasingPriceRevisionView),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        prices.priceRevision(
          tx,
          scope,
          id(req),
          sourceId(req),
          schemas.uuid.parse((req.params as { priceId: string }).priceId),
        ),
      ),
  );
  app.post(
    `${pricePath}/prices`,
    route(schemas.sourcePrice, { body: schemas.createSourcePrice }),
    (req) =>
      inPurchasing(req, PRICE_PUBLISH, (tx, scope) =>
        prices.appendPrice(
          tx,
          scope,
          id(req),
          sourceId(req),
          schemas.createSourcePrice.parse(req.body),
        ),
      ),
  );

  supplierImportPreviewRoutes({ app }, inPurchasing);
  supplierStockRoutes({ app }, inPurchasing);
  supplierPriceListRoutes({ app }, inPurchasing);
  purchaseCostBasisRoutes(app, base, inPurchasing);
  supplierFeedProfileRoutes({ app }, inPurchasing);
  supplierImportBatchRoutes({ app }, inPurchasing);
  purchaseOrderDraftRoutes({ app }, inPurchasing);
  purchasingReplenishmentRoutes({ app }, inPurchasing);
  purchaseOrderRoutes({ app }, inPurchasing);
  purchaseSupplierReturnRoutes({ app }, inPurchasing);
  purchaseReplacementRoutes({ app }, inPurchasing);

  const orderPath = `${base}/orders/:id`;
  const receiptsPath = `${orderPath}/receipts`;
  const receiptParam = (request: FastifyRequest, name: string) =>
    schemas.uuid
      .toLowerCase()
      .parse((request.params as Record<string, string>)[name]);
  app.get(
    receiptsPath,
    route(purchaseReceiptPage, { querystring: purchaseReceiptQuery }),
    (req) =>
      inPurchasing(req, PRICE_READ, (tx, scope) =>
        listPurchaseReceipts(
          tx,
          scope,
          receiptParam(req, "id"),
          purchaseReceiptQuery.parse(req.query).page,
        ),
      ),
  );
  app.get(`${receiptsPath}/:requestId`, route(purchaseReceipt), (req) =>
    inPurchasing(req, PRICE_READ, (tx, scope) =>
      readPurchaseReceipt(
        tx,
        scope,
        receiptParam(req, "id"),
        receiptParam(req, "requestId"),
      ),
    ),
  );
  app.post(
    receiptsPath,
    {
      ...route(purchaseReceipt, { body: createPurchaseReceipt }),
      bodyLimit: 16_384,
    },
    (req) =>
      inPurchasing(req, ORDER_RECEIVE, (tx, scope) =>
        recordPurchaseReceipt(
          tx,
          scope,
          receiptParam(req, "id"),
          createPurchaseReceipt.parse(req.body),
        ),
      ),
  );
  app.get(
    `${orderPath}/lines/:lineId/positions`,
    route(purchaseReceiptPositions),
    (req) =>
      inPurchasing(req, ORDER_RECEIVE, (tx, scope) =>
        purchaseReceiptPositionOptions(
          tx,
          scope,
          receiptParam(req, "id"),
          receiptParam(req, "lineId"),
        ),
      ),
  );

  const supplierPreference = directoryPreferenceSchema(schemas.supplierColumn);
  app.get(preferencePath, route(supplierPreference), (req) =>
    inPurchasing(
      req,
      READ,
      (tx, scope) => readListPreference(tx, scope, listId, supplierPreference),
      true,
    ),
  );
  app.put(
    preferencePath,
    route(supplierPreference, { body: supplierPreference }),
    (req) =>
      inPurchasing(
        req,
        READ,
        (tx, scope) =>
          writeListPreference(tx, scope, listId, supplierPreference, req.body),
        true,
      ),
  );

  const orderPreference = directoryPreferenceSchema(purchaseOrderColumn);
  const orderPreferencePath = `${base}/order-list-preference`;
  app.get(orderPreferencePath, route(orderPreference), (req) =>
    inPurchasing(
      req,
      PRICE_READ,
      (tx, scope) =>
        readListPreference(tx, scope, orderListId, orderPreference),
      true,
    ),
  );
  app.put(
    orderPreferencePath,
    route(orderPreference, { body: orderPreference }),
    (req) =>
      inPurchasing(
        req,
        PRICE_READ,
        (tx, scope) =>
          writeListPreference(
            tx,
            scope,
            orderListId,
            orderPreference,
            req.body,
          ),
        true,
      ),
  );
};
