import { salesFreightReview } from "../../../../../packages/schemas/src/sales-shipping-agreement.ts";
import {
  reservationAutomationInput, reservationAutomationView, reservationBindingView, reservationLifecycleActionInput,
  reservationPolicyInput, reservationPolicyResult, reservationPolicySimulation, reservationPolicyView,
} from "../../../../../packages/schemas/src/sales-reservation-lifecycle.ts";
import { changeReservationLifecycle, stockPositionReservationLifecycle } from "./reservation-bindings.ts";
import { readReservationAdministration, saveReservationAutomation, saveReservationPolicy, simulateReservationPolicy } from "./reservation-policy.ts";
import { orderBatchConfirm, orderBatchCreate, orderBatchHistory, orderBatchRetry, orderBatchView } from "../../../../../packages/schemas/src/sales-order-batch.ts";
import { confirmOrderBatch, createOrderBatch, listOrderBatches, readOrderBatch, retryOrderBatchEntry } from "./order-batches.ts";
import { stockRedistributionSettings } from "../../../../../packages/schemas/src/sales-stock-redistribution.ts";
import { readStockRedistributionSettings, saveStockRedistributionSettings } from "./released-stock.ts";
import { salesShippingMethodOptionsView } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { salesShippingMethodOptions } from "./delivery-details.ts";
import { previewDocumentTax } from "./document-tax.ts";
import { salesTaxAndFreightPreviewInput, salesTaxAndFreightPreviewView } from "../../../../../packages/schemas/src/sales-shipping-tax.ts";
import { offerPricePreviewInput, previewOfferPrices } from "./offer-prices.ts";
import {
  companyDirectory,
  documentReferences,
  salesPartnerDocumentAddressProjection,
} from "../crm/contract.ts";
import { salesDocumentAddressChoices } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import {
  accountingReferenceOptions,
  CURRENCY_DECIMALS,
  readSalesCustomerFinanceMetrics,
} from "../finance/contract.ts";
import { withModuleRecovery } from "../../platform/modules/recovery.ts";
import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { scoped } from "../../../../../packages/db/src/index.ts";
import { DomainError } from "../../shared.ts";
import { requireModule as requireFinance } from "./gate.ts";
import { inModule as inFinance } from "./http.ts";
import { checkOrderReviewDraft } from "./order-review-processing.ts";
import { orderReviewEnabled } from "./order-review-access.ts";
import { READ as FINANCE_READ, SETTINGS as SALES_SETTINGS, WRITE as FINANCE_WRITE } from "./permissions.ts";
import {
  salesOfferProcessOrderInput,
  salesOrderProcessProfile,
  salesProcessChangeApplyInput,
  salesProcessChangeInput,
  salesProcessChangePreview,
  salesProcessSettingsInput,
  salesProcessSettingsView,
} from "../../../../../packages/schemas/src/sales-process-profiles.ts";
import {
  applyProcessChange,
  previewProcessChange,
  readProcessSettings,
  updateProcessSettings,
} from "./process-profiles.ts";
import * as sales from "./service.ts";
import {
  salesInvoiceListQuery,
  salesInvoiceListView,
} from "../../../../../packages/schemas/src/sales-invoice-list.ts";
import { listSalesInvoices } from "./invoice-list.ts";
import {
  salesInvoiceCorrectionContext,
  salesInvoiceCorrectionInput,
  salesInvoiceCorrectionPreview,
  salesInvoiceCorrectionPreviewInput,
  salesInvoiceCorrectionView,
} from "../../../../../packages/schemas/src/sales-invoice-correction.ts";
import {
  bookSalesInvoiceCorrection,
  previewSalesInvoiceCorrection,
  readSalesInvoiceCorrections,
} from "./invoice-corrections.ts";
import {
  salesImmediateSaleInput,
  salesImmediateSaleView,
} from "../../../../../packages/schemas/src/sales-immediate-sale.ts";
import { bookImmediateSale, readImmediateSale } from "./immediate-sale.ts";
import {
  salesInvoiceDraftContextView,
  salesInvoiceDraftCreateInput,
  salesInvoiceDraftDiscardInput,
  salesInvoiceDraftGroupQuery,
  salesInvoiceDraftGroupView,
  salesInvoiceDraftPatchInput,
  salesInvoiceDraftPreviewView,
  salesInvoiceDraftProposal,
  salesInvoiceDraftView,
} from "../../../../../packages/schemas/src/sales-invoice-draft.ts";
import {
  createInvoiceDraft,
  discardInvoiceDraft,
  patchInvoiceDraft,
  previewInvoiceDraft,
  previewServiceInvoiceDraft,
  readInvoiceDraft,
  readInvoiceDraftContext,
  readInvoiceDraftGroups,
  readImmediateSaleInvoiceDraftContext,
  readServiceInvoiceDraftContext,
} from "./invoice-drafts.ts";
import {
  salesServiceProofInput,
  salesServiceProofsView,
  salesServiceProofView,
} from "../../../../../packages/schemas/src/sales-service-proof.ts";
import { readServiceProofs, recordServiceProof } from "./service-proofs.ts";
import {
  salesInvoiceIssueBookInput,
  salesInvoiceIssueInput,
  salesInvoiceIssueOptions,
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
} from "../../../../../packages/schemas/src/sales-invoice-issue.ts";
import {
  issueInvoiceDraft,
  previewInvoiceIssue,
  readInvoiceIssueOptions,
} from "./invoice-issuance.ts";
import {
  salesProcurementOptionsView,
  salesProcurementParams,
  salesProcurementReference,
  salesProcurementRequest,
  salesProcurementView,
} from "../../../../../packages/schemas/src/sales-procurement.ts";
import {
  handoffOrderProcurement,
  readOrderProcurement,
  readOrderProcurementOptions,
} from "./procurement.ts";
import { offerPhaseConfirmation } from "./offer-lifecycle.ts";
import {
  offerContextView,
  salesContextQuery,
} from "../../../../../packages/schemas/src/sales-offer-context.ts";
import {
  salesArticleReferenceQuery,
  salesArticleReferenceView,
  salesArticleSearchQuery,
  salesArticleSearchView,
  salesCustomerSearchQuery,
  salesCustomerSearchView,
  salesOverviewQuery,
} from "../../../../../packages/schemas/src/sales-draft-search.ts";
import {
  saleArticleReferences,
  searchSaleArticles,
} from "../inventory/contract.ts";
import {
  offerCustomerDirectory,
  offerCustomerPartnerId,
  offerCustomerQuery,
  searchOfferCustomers,
} from "./offer-customer.ts";
import { offerRelationSuggestionsView } from "../../../../../packages/schemas/src/inventory-relations.ts";
import {
  listPartnerHistory,
  readSalesPartnerOrderVolume,
} from "./partner-history.ts";
import {
  partnerHistoryQuery,
  partnerHistoryView,
  salesPartnerMetricsView,
} from "../../../../../packages/schemas/src/sales-partner-history.ts";
import {
  salesRecordParams,
  salesRecordView,
} from "../../../../../packages/schemas/src/sales-record.ts";
import { readSalesRecord } from "./record.ts";
import { createSalesOrderAdvanceRequest } from "./order-advances.ts";
import {
  salesDeliveryFollowupRetry,
  salesDeliveryFollowupView,
} from "../../../../../packages/schemas/src/sales-delivery-followup.ts";
import { retrySalesDeliveryFollowup } from "./delivery-followup.ts";
import {
  salesDiscountApprovalPreviewView,
  salesDiscountApprovalView,
  salesDiscountRuleInput,
  salesDiscountRuleSettings,
  salesDiscountSource,
} from "../../../../../packages/schemas/src/sales-discount-approval.ts";
import {
  previewSalesDiscountApproval,
  readSalesDiscountRule,
  requestSalesDiscountApproval,
  updateSalesDiscountRule,
} from "./discount-approvals.ts";
import {
  salesAdvanceRequestInput,
  salesOrderAdvanceView,
} from "../../../../../packages/schemas/src/sales-order-advance.ts";
import {
  salesCockpitQuery,
  salesCockpitView,
} from "../../../../../packages/schemas/src/sales-cockpit.ts";
import { readSalesCockpit } from "./cockpit.ts";
import {
  salesDocumentFlowParams,
  salesDocumentFlowQuery,
  salesDocumentFlowView,
} from "../../../../../packages/schemas/src/sales-document-flow.ts";
import { readSalesDocumentFlow } from "./document-flow.ts";
import {
  salesOrderListQuery,
  salesOrderListView,
} from "../../../../../packages/schemas/src/sales-order-list.ts";
import {
  salesOrderDraftCustomerDefaults,
  salesOrderDraftInput,
  salesOrderDraftParams,
  salesOrderDraftPatch,
  salesOrderDraftView,
  orderDraftPricePreviewInput,
  orderDraftPricePreviewView,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import {
  createOrderDraft,
  patchOrderDraft,
  readOrderDraft,
} from "./order-drafts.ts";
import { getOrderDraftCustomerDefaults } from "./order-draft-terms.ts";
import { previewOrderDraftPrices } from "./order-draft-prices.ts";
import {
  salesLineCatalogView,
  salesLineTotalsInput,
  salesLineTotalsView,
} from "../../../../../packages/schemas/src/sales-line.ts";
import { previewSalesLines } from "./line-preview.ts";
import {
  issueSalesOrderConfirmationInput,
  salesOrderConfirmationIssuersView,
  salesOrderConfirmationListQuery,
  salesOrderConfirmationListView,
  salesOrderConfirmationView,
} from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
import {
  issueOrderConfirmation,
  listConfirmationIssuers,
  listOrderConfirmations,
  readOrderConfirmation,
  readOrderConfirmationPdf,
} from "./order-confirmations.ts";
import {
  salesOrderReleasePreviewQuery,
  salesOrderReleasePreviewView,
  salesOrderSaveAndReleaseInput,
  salesOrderSaveAndReleaseView,
} from "../../../../../packages/schemas/src/sales-order-release.ts";
import {
  previewOrderRelease,
  releaseOrderDraft,
  releaseOrderInput,
  saveAndReleaseOrderDraft,
} from "./release-order.ts";
import {
  salesOrderRevisionApproval,
  salesOrderRevisionInput,
  salesOrderRevisionListQuery,
  salesOrderRevisionListView,
  salesOrderRevisionPreviewView,
  salesOrderRevisionSaveInput,
  salesOrderFreightRevisionPreview,
  salesOrderRevisionView,
} from "../../../../../packages/schemas/src/sales-order-revision.ts";
import {
  approveOrderRevision,
  cancelOrderWithHistory,
  listOrderRevisions,
  previewOrderRevision,
  saveOrderRevision,
  previewOrderFreight,
} from "./order-revisions.ts";
import {
  salesOrderReservationInput,
  salesOrderReservationKey,
  salesOrderReservationReceiptView,
  salesOrderReservationRequestView,
  salesOrderReservationsView,
} from "../../../../../packages/schemas/src/sales-order-reservation.ts";
import {
  readOrderReservationRequest,
  readOrderReservations,
  setOrderReservation,
} from "./order-reservations.ts";
import { listSalesDeliveries } from "./delivery-list.ts";
import {
  salesPickListConfirmInput,
  salesPickListConfirmView,
  salesPickListPreviewInput,
  salesPickListPreviewView,
  salesPickLockCancelInput,
  salesPickLockView,
} from "../../../../../packages/schemas/src/sales-pick-list.ts";
import { confirmSalesPickList, previewSalesPickList } from "./pick-list.ts";
import { cancelSalesPickLock, readActiveSalesPickLock } from "./pick-lock.ts";
import {
  salesShippingReadinessPickInput,
  salesShippingReadinessPolicyInput,
  salesShippingReadinessPolicyView,
  salesShippingReadinessQueueQuery,
  salesShippingReadinessQueueView,
  salesShippingReadinessView,
} from "../../../../../packages/schemas/src/sales-shipping-readiness.ts";
import {
  confirmShippingReadyPick,
  listShippingReadiness,
  readShippingReadiness,
} from "./shipping-readiness.ts";
import { updateShippingReadinessPolicy } from "./shipping-readiness-policy.ts";
import {
  salesDeliveryListQuery,
  salesDeliveryListView,
} from "../../../../../packages/schemas/src/sales-delivery-list.ts";
import {
  bookDelivery,
  bookDispatchDelivery,
  previewDelivery,
  previewDispatchDelivery,
  readDeliveryAssistant,
  readDispatchDeliveryAssistant,
} from "./delivery-assistant.ts";
import {
  salesDeliveryAssistantView,
  salesDeliveryBookingInput,
  salesDeliveryBookingView,
  salesDeliveryPreviewInput,
  salesDeliveryPreviewView,
  salesDispatchDeliveryAssistantView,
  salesDispatchDeliveryBookingInput,
  salesDispatchDeliveryPreviewInput,
} from "../../../../../packages/schemas/src/sales-delivery-assistant.ts";
import {
  salesDispatchDetail,
  salesDispatchEligibility,
  salesDispatchEligibilityInput,
  salesDispatchPage,
  salesDispatchQuery,
} from "../../../../../packages/schemas/src/sales-dispatch-workspace.ts";
import {
  checkDispatchEligibility,
  listDispatchWorkspace,
  readDispatchWorkspaceOrder,
} from "./dispatch-workspace.ts";
import {
  salesDeliveryBatchBookInput,
  salesDeliveryBatchCreateInput,
  salesDeliveryBatchConfirmInput,
  salesDeliveryBatchListView,
  salesDeliveryBatchReconcileInput,
  salesDeliveryBatchRetryInput,
  salesDeliveryBatchView,
} from "../../../../../packages/schemas/src/sales-delivery-batch.ts";
import {
  claimDeliveryBatchEntry,
  confirmDeliveryBatch,
  createDeliveryBatch,
  listDeliveryBatches,
  postDeliveryBatchEntry,
  readDeliveryBatch,
  reconcileDeliveryBatchEntry,
  recordDeliveryBatchFailure,
  retryDeliveryBatchEntry,
} from "./delivery-batches.ts";
import {
  consolidatedDeliveryBookingInput,
  consolidatedDeliveryBookingView,
  consolidatedDeliveryOverviewInput,
  consolidatedDeliveryOverviewView,
  consolidatedDeliveryPreviewInput,
  consolidatedDeliveryPreviewView,
} from "../../../../../packages/schemas/src/sales-consolidated-delivery.ts";
import {
  bookConsolidatedDelivery,
  previewConsolidatedDelivery,
  readConsolidatedDelivery,
} from "./consolidated-delivery.ts";
import {
  salesBacklogAllocationReceiptView,
  salesBacklogAllocationView,
  salesBacklogBookInput,
  salesBacklogListView,
  salesBacklogQuery,
  salesBacklogSelectionInput,
} from "../../../../../packages/schemas/src/sales-backlog.ts";
import { readSalesBacklog } from "./backlog.ts";
import {
  bookBacklogAllocation,
  previewBacklogAllocation,
} from "./backlog-allocation.ts";
import { listSalesOrders } from "./order-list.ts";
import {
  salesOfferListQuery,
  salesOfferListView,
} from "../../../../../packages/schemas/src/sales-offer-list.ts";
import {
  listSalesOffers,
  readSalesOffer,
  salesOfferDetailView,
} from "./offer-workspace.ts";
export const routes: RoutesContribution = ({ app, auth }) => {
  const salesContract = (contract: z.ZodType, io: "input" | "output") => {
    const { $schema: _document, ...schema } = z.toJSONSchema(contract, {
      target: "draft-7",
      io,
    });
    return schema;
  };
  const b = "/api/projects/:projectId/finance";
  app.get(
    b + "/sales/shipping-method-options",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: salesContract(salesShippingMethodOptionsView, "output") } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, async (tx, s) => ({
        items: await salesShippingMethodOptions(tx, s),
      }), { readOnly: true });
    },
  );
  const id = (p: { id?: string }) => z.uuid().parse(p.id);
  app.get(
    b + "/sales",
    {
      schema: { querystring: salesContract(salesOverviewQuery, "input") },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) => inFinance(auth, req, FINANCE_READ, (tx, s) => {
      const { includeCatalog } = salesOverviewQuery.parse(req.query);
      return includeCatalog === "true"
        ? sales.salesOverview(tx, s)
        : sales.salesOverviewDocuments(tx, s);
    }),
  );
  const { $schema: _ordersQueryDraft, ...ordersQuery } = z.toJSONSchema(
    salesOrderListQuery,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _ordersViewDraft, ...ordersView } = z.toJSONSchema(
    salesOrderListView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/orders",
    {
      config: { openApiResponse: "declared" },
      schema: { querystring: ordersQuery, response: { 200: ordersView } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) =>
        listSalesOrders(tx, s, req.query),
      );
    },
  );
  const { $schema: _offersQuery, ...offersQuery } = z.toJSONSchema(
    salesOfferListQuery,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _offersView, ...offersView } = z.toJSONSchema(
    salesOfferListView,
    { target: "draft-7" },
  );
  const { $schema: _offerView, ...offerView } = z.toJSONSchema(
    salesOfferDetailView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/offers",
    {
      config: { openApiResponse: "declared" },
      schema: { querystring: offersQuery, response: { 200: offersView } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) =>
        listSalesOffers(tx, s, req.query),
      );
    },
  );
  app.get(
    b + "/sales/offers/:id",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: offerView } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readSalesOffer(tx, s, id(p)),
      );
    },
  );
  const { $schema: _historyQueryDraft, ...historyQuery } = z.toJSONSchema(
    partnerHistoryQuery,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _historyViewDraft, ...historyView } = z.toJSONSchema(
    partnerHistoryView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/partners/:id/history",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: { querystring: historyQuery, response: { 200: historyView } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth,
        req,
        FINANCE_READ,
        (tx, s, p) => listPartnerHistory(tx, s, id(p), req.query),
        { readOnly: true },
      );
    },
  );
  const { $schema: _metricsDraft, ...metricsView } = z.toJSONSchema(
    salesPartnerMetricsView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/partners/:id/metrics",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: { response: { 200: metricsView } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth,
        req,
        FINANCE_READ,
        async (tx, s, p) => {
          const partnerId = id(p).toLowerCase();
          const orderVolume = await readSalesPartnerOrderVolume(tx, s, partnerId);
          const finance = await readSalesCustomerFinanceMetrics(tx, s, partnerId);
          return { orderVolume, ...(finance && { finance }) };
        },
        { readOnly: true },
      );
    },
  );
  const { $schema: _recordParamsDraft, ...recordParams } = z.toJSONSchema(
    salesRecordParams,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _recordViewDraft, ...recordView } = z.toJSONSchema(
    salesRecordView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/records/:kind/:id",
    {
      config: { openApiResponse: "declared" },
      schema: { params: recordParams, response: { 200: recordView } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) => {
        const { id, kind } = salesRecordParams.parse(req.params);
        return readSalesRecord(tx, s, kind, id);
      });
    },
  );
  app.post(b + "/sales/issuer-releases", async (req) => {
    const s = await scopeFor(
      auth,
      req,
      (req.params as { projectId: string }).projectId,
      PROJECT_OWN,
    );
    return scoped(s.workspaceId, s.projectId, async (tx) => {
      await requireFinance(tx, s);
      return sales.releaseIssuer(tx, s, req.body);
    });
  });
  const { $schema: _queryDraft, ...querystring } = z.toJSONSchema(
    sales.offerTextQuery,
    { target: "draft-7" },
  );
  const { $schema: _responseDraft, ...offerText } = z.toJSONSchema(
    sales.offerTextView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/offer-text",
    {
      config: { openApiResponse: "declared" },
      schema: { querystring, response: { 200: offerText } },
      // Validate article and language selections after authentication and module checks.
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        sales.previewOfferText(tx, s, req.query),
      ),
  );

  const { $schema: _relationsDraft, ...offerRelations } = z.toJSONSchema(
    offerRelationSuggestionsView,
    { target: "draft-7" },
  );
  const { $schema: _relationsQueryDraft, ...relationsQuery } = z.toJSONSchema(
    sales.offerRelationsQuery,
    { target: "draft-7", io: "input" },
  );
  app.get(
    b + "/sales/offer-relations",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: relationsQuery,
        response: { 200: offerRelations },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        sales.previewOfferRelations(tx, s, req.query),
      ),
  );

  const { $schema: _addressQuery, ...addressQuery } = z.toJSONSchema(
    offerCustomerQuery,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _addressView, ...addressView } = z.toJSONSchema(
    salesDocumentAddressChoices,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/offer-addresses",
    {
      config: { openApiResponse: "declared" },
      schema: { querystring: addressQuery, response: { 200: addressView } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, async (tx, s) => {
        const reference = offerCustomerQuery.parse(req.query);
        const partnerId = await offerCustomerPartnerId(tx, s, reference);
        return salesPartnerDocumentAddressProjection(tx, s, partnerId);
      });
    },
  );

  app.post(
    b + "/sales/tax-preview",
    {
      config: { openApiResponse: "declared", rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: {
        body: salesContract(salesTaxAndFreightPreviewInput, "input"),
        response: { 200: salesContract(salesTaxAndFreightPreviewView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) => previewDocumentTax(tx, s, req.body));
    },
  );

  app.post(
    b + "/sales/offers/price-preview",
    {
      config: { openApiResponse: "declared", rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: {
        body: salesContract(offerPricePreviewInput, "input"),
        response: { 200: salesContract(orderDraftPricePreviewView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) => previewOfferPrices(tx, s, req.body));
    },
  );

  const { $schema: _offerBodyDraft, ...offerBody } = z.toJSONSchema(
    sales.offerRequest,
    { target: "draft-7", io: "input" },
  );
  app.post(
    b + "/sales/offers",
    {
      schema: { body: offerBody },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        sales.createOffer(tx, s, req.body),
      ),
  );
  app.post(
    b + "/sales/offers/freight-preview",
    {
      config: { openApiResponse: "declared", rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: { body: offerBody, response: { 200: salesContract(salesFreightReview, "output") } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        sales.previewOfferFreight(tx, s, req.body), { readOnly: true });
    },
  );
  const { $schema: _offerPhase, ...offerPhase } = z.toJSONSchema(
    offerPhaseConfirmation,
    { target: "draft-7", io: "input" },
  );
  for (const action of ["release", "reject"] as const) {
    app.post(
      b + `/sales/offers/:id/${action}`,
      {
        schema: { body: offerPhase },
        validatorCompiler: () => (value) => ({ value }),
      },
      (req) =>
        inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
          sales.advanceOffer(tx, s, id(p), req.body, action),
        ),
    );
  }
  app.post(
    b + "/sales/offers/:id/accept",
    {
      schema: {
        description:
          'For a managed revision send the JSON body {"confirmed":true}. A legacy revision accepts an empty request body.',
      },
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        sales.acceptOffer(tx, s, id(p), req.body),
      ),
  );
  const { $schema: _offerOrderSchema, ...offerOrderBody } = z.toJSONSchema(
    salesOfferProcessOrderInput, { target: "draft-7", io: "input" },
  );
  app.post(b + "/sales/offers/:id/order", {
    schema: { body: offerOrderBody, "x-orbit-optional-request-body": true },
    validatorCompiler: () => (value) => ({ value }),
  }, (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) => {
      const { processProfileKind, customerReferences } = salesOfferProcessOrderInput.parse(req.body ?? {});
      return sales.createOrder(tx, s, id(p), processProfileKind, customerReferences);
    }),
  );
  const { $schema: _lineCatalogView, ...lineCatalogView } = z.toJSONSchema(
    salesLineCatalogView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/line-catalog",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: lineCatalogView } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        sales.offerLineCatalog(tx, s),
      );
    },
  );

  app.get(
    b + "/sales/line-catalog/search",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesArticleSearchQuery, "input"),
        response: { 200: salesContract(salesArticleSearchView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) => {
        const query = salesArticleSearchQuery.parse(req.query);
        return sales.readSalesInventory(
          tx,
          s,
          () => searchSaleArticles(tx, s, query),
          {
            items: [],
            page: query.page,
            hasMore: false,
          },
        );
      });
    },
  );
  app.get(
    b + "/sales/line-catalog/references",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesArticleReferenceQuery, "input"),
        response: { 200: salesContract(salesArticleReferenceView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) => {
        const query = salesArticleReferenceQuery.parse(req.query);
        return sales.readSalesInventory(
          tx,
          s,
          () => saleArticleReferences(tx, s, query),
          {
            items: [],
            stockArticles: [],
            nonstockArticles: [],
            setArticles: [],
            page: query.page,
            hasMore: false,
          },
        );
      });
    },
  );
  app.get(
    b + "/sales/customer-search",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesCustomerSearchQuery, "input"),
        response: { 200: salesContract(salesCustomerSearchView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        searchOfferCustomers(tx, s, salesCustomerSearchQuery.parse(req.query)),
      );
    },
  );

  const { $schema: _lineTotalsInput, ...lineTotalsInput } = z.toJSONSchema(
    salesLineTotalsInput,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _lineTotalsView, ...lineTotalsView } = z.toJSONSchema(
    salesLineTotalsView,
    { target: "draft-7" },
  );
  app.post(
    b + "/sales/line-totals",
    {
      config: { openApiResponse: "declared" },
      schema: { body: lineTotalsInput, response: { 200: lineTotalsView } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, scope) =>
        previewSalesLines(tx, scope, req.body),
      );
    },
  );

  const draftPath = b + "/sales/order-drafts";
  app.post(
    draftPath + "/price-preview",
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(orderDraftPricePreviewInput, "input"),
        response: { 200: salesContract(orderDraftPricePreviewView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        previewOrderDraftPrices(tx, s, req.body),
      );
    },
  );
  const { $schema: _draftCreate, ...draftCreate } = z.toJSONSchema(
    salesOrderDraftInput,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _draftPatch, ...draftPatch } = z.toJSONSchema(
    salesOrderDraftPatch,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _draftParams, ...draftParams } = z.toJSONSchema(
    salesOrderDraftParams,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _draftView, ...draftView } = z.toJSONSchema(
    salesOrderDraftView,
    { target: "draft-7" },
  );
  const draftResponse = { 200: draftView };
  const { $schema: _draftDefaults, ...draftDefaults } = z.toJSONSchema(
    salesOrderDraftCustomerDefaults,
    { target: "draft-7" },
  );
  app.get(
    draftPath + "/customer-defaults/:id",
    {
      config: { openApiResponse: "declared" },
      schema: { params: draftParams, response: { 200: draftDefaults } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        getOrderDraftCustomerDefaults(tx, s, id(p)),
      );
    },
  );

  app.post(
    draftPath,
    {
      config: { openApiResponse: "declared" },
      schema: { body: draftCreate, response: draftResponse },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, async (tx, s) => {
        const draft = await createOrderDraft(tx, s, req.body);
        if (orderReviewEnabled()) await checkOrderReviewDraft(tx, s, draft.id, draft.version);
        return draft;
      });
    },
  );
  app.post(
    draftPath + "/save-and-release",
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesOrderSaveAndReleaseInput, "input"),
        response: { 200: salesContract(salesOrderSaveAndReleaseView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        saveAndReleaseOrderDraft(tx, s, req.body),
      );
    },
  );
  app.get(
    draftPath + "/:id",
    {
      config: { openApiResponse: "declared" },
      schema: { params: draftParams, response: draftResponse },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readOrderDraft(tx, s, id(p)),
      );
    },
  );
  app.patch(
    draftPath + "/:id",
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: draftParams,
        body: draftPatch,
        response: draftResponse,
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, async (tx, s, p) => {
        const draft = await patchOrderDraft(tx, s, id(p), req.body);
        if (orderReviewEnabled()) await checkOrderReviewDraft(tx, s, draft.id, draft.version);
        return draft;
      });
    },
  );
  app.get(b + "/sales/orders/:id", (req) =>
    inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
      sales.orderView(tx, s, id(p)),
    ),
  );
  const { $schema: _releasePreviewQuery, ...releasePreviewQuery } =
    z.toJSONSchema(salesOrderReleasePreviewQuery, {
      target: "draft-7",
      io: "input",
    });
  const { $schema: _releasePreview, ...releasePreview } = z.toJSONSchema(
    salesOrderReleasePreviewView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/orders/:id/release-preview",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: releasePreviewQuery,
        response: { 200: releasePreview },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        previewOrderRelease(tx, s, id(p), req.query),
      );
    },
  );

  const { $schema: _releaseOrder, ...releaseOrderBody } = z.toJSONSchema(
    releaseOrderInput,
    { target: "draft-7", io: "input" },
  );
  app.post(
    b + "/sales/orders/:id/release",
    {
      schema: { body: releaseOrderBody },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        releaseOrderDraft(tx, s, id(p), req.body),
      ),
  );

  const revisionPath = b + "/sales/orders/:id/revisions";
  const processSettingsPath = b + "/sales/process-profiles";
  app.get(processSettingsPath, {
    config: { openApiResponse: "declared" },
    schema: {
      response: { 200: salesContract(salesProcessSettingsView, "output") },
    },
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_READ, readProcessSettings, { readOnly: true });
  });
  app.put(processSettingsPath, {
    config: { openApiResponse: "declared" },
    schema: {
      body: salesContract(salesProcessSettingsInput, "input"),
      response: { 200: salesContract(salesProcessSettingsView, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, SALES_SETTINGS, (tx, s) =>
      updateProcessSettings(tx, s, req.body),
    );
  });

  const redistribution = b + "/sales/stock-redistribution";
  app.get(redistribution, {
    config: { openApiResponse: "declared" },
    schema: { response: { 200: salesContract(stockRedistributionSettings, "output") } },
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, SALES_SETTINGS, readStockRedistributionSettings, { readOnly: true });
  });
  app.put(redistribution, {
    config: { openApiResponse: "declared" },
    schema: {
      body: salesContract(stockRedistributionSettings, "input"),
      response: { 200: salesContract(stockRedistributionSettings, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  }, (req) => inFinance(auth, req, SALES_SETTINGS, (tx, s) =>
    saveStockRedistributionSettings(tx, s, stockRedistributionSettings.parse(req.body)),
  ));

  const discountRulePath = b + "/sales/discount-approval-rule";
  app.get(discountRulePath, {
    config: { openApiResponse: "declared" },
    schema: { response: { 200: salesContract(salesDiscountRuleSettings, "output") } },
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_READ, readSalesDiscountRule, { readOnly: true });
  });
  app.put(discountRulePath, {
    config: { openApiResponse: "declared" },
    schema: {
      body: salesContract(salesDiscountRuleInput, "input"),
      response: { 200: salesContract(salesDiscountRuleSettings, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, SALES_SETTINGS, (tx, s) =>
      updateSalesDiscountRule(tx, s, req.body),
    );
  });
  const discountRequestsPath = b + "/sales/discount-approvals";
  app.post(`${discountRequestsPath}/preview`, {
    config: { openApiResponse: "declared" },
    schema: {
      body: salesContract(salesDiscountSource, "input"),
      response: { 200: salesContract(salesDiscountApprovalPreviewView, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
      previewSalesDiscountApproval(tx, s, req.body), { readOnly: true },
    );
  });
  app.post(discountRequestsPath, {
    config: { openApiResponse: "declared" },
    schema: {
      body: salesContract(salesDiscountSource, "input"),
      response: { 200: salesContract(salesDiscountApprovalView, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
      requestSalesDiscountApproval(tx, s, req.body),
    );
  });

  const orderProcessPath = b + "/sales/orders/:id/process-profile";
  for (const [action, input, output, handle] of [
    ["preview", salesProcessChangeInput, salesProcessChangePreview, previewProcessChange],
    ["apply", salesProcessChangeApplyInput, salesOrderProcessProfile, applyProcessChange],
  ] as const) {
    app.post(`${orderProcessPath}/${action}`, {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(input, "input"),
        response: { 200: salesContract(output, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    }, (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance<unknown>(auth, req, FINANCE_WRITE, (tx, s, p) =>
        handle(tx, s, id(p).toLowerCase(), req.body),
      );
    });
  }
  app.post(
    b + "/sales/orders/:id/advance-request",
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesAdvanceRequestInput, "input"),
        response: { 200: salesContract(salesOrderAdvanceView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        createSalesOrderAdvanceRequest(
          tx,
          s,
          z.uuid().toLowerCase().parse(id(p)),
          req.body,
        ),
      );
    },
  );
  app.get(
    b + "/sales/orders/:id/document-flow",
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: salesContract(salesDocumentFlowParams, "input"),
        querystring: salesContract(salesDocumentFlowQuery, "input"),
        response: { 200: salesContract(salesDocumentFlowView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) => {
        const { id } = salesDocumentFlowParams.parse(req.params);
        const { lineId } = salesDocumentFlowQuery.parse(req.query);
        return readSalesDocumentFlow(tx, s, id, lineId);
      });
    },
  );
  const declaredRevision = { openApiResponse: "declared" } as const;
  app.post(
    revisionPath + "/freight-preview",
    {
      config: { ...declaredRevision, rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: {
        params: salesContract(z.object({ id: z.uuid() }), "input"),
        body: salesContract(salesOrderRevisionSaveInput, "input"),
        response: { 200: salesContract(salesOrderFreightRevisionPreview, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        previewOrderFreight(tx, s, z.uuid().toLowerCase().parse(id(p)), req.body), { readOnly: true });
    },
  );
  app.post(
    revisionPath + "/save",
    {
      config: declaredRevision,
      schema: {
        params: salesContract(z.object({ id: z.uuid() }), "input"),
        body: salesContract(salesOrderRevisionSaveInput, "input"),
        response: { 200: salesContract(salesOrderRevisionView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        saveOrderRevision(tx, s, z.uuid().toLowerCase().parse(id(p)), req.body),
      );
    },
  );
  app.post(
    revisionPath + "/preview",
    {
      config: declaredRevision,
      schema: {
        body: salesContract(salesOrderRevisionInput, "input"),
        response: { 200: salesContract(salesOrderRevisionPreviewView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        previewOrderRevision(tx, s, id(p), req.body),
      );
    },
  );
  app.post(
    revisionPath,
    {
      config: declaredRevision,
      schema: {
        body: salesContract(salesOrderRevisionApproval, "input"),
        response: { 200: salesContract(salesOrderRevisionView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        approveOrderRevision(tx, s, id(p), req.body),
      );
    },
  );
  app.get(
    revisionPath,
    {
      config: declaredRevision,
      schema: {
        querystring: salesContract(salesOrderRevisionListQuery, "input"),
        response: { 200: salesContract(salesOrderRevisionListView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        listOrderRevisions(tx, s, id(p), req.query),
      );
    },
  );
  const { $schema: _confirmationIssue, ...confirmationIssue } = z.toJSONSchema(
    issueSalesOrderConfirmationInput,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _confirmationQuery, ...confirmationQuery } = z.toJSONSchema(
    salesOrderConfirmationListQuery,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _confirmationList, ...confirmationList } = z.toJSONSchema(
    salesOrderConfirmationListView,
    { target: "draft-7" },
  );
  const { $schema: _confirmation, ...confirmation } = z.toJSONSchema(
    salesOrderConfirmationView,
    { target: "draft-7" },
  );
  const { $schema: _confirmationIssuers, ...confirmationIssuers } =
    z.toJSONSchema(salesOrderConfirmationIssuersView, { target: "draft-7" });
  app.get(
    b + "/sales/confirmation-issuers",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: confirmationIssuers } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, listConfirmationIssuers);
    },
  );
  app.get(
    b + "/sales/orders/:id/confirmations",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: confirmationQuery,
        response: { 200: confirmationList },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        listOrderConfirmations(tx, s, id(p), req.query),
      );
    },
  );
  app.post(
    b + "/sales/orders/:id/confirmations",
    {
      config: { openApiResponse: "declared" },
      schema: { body: confirmationIssue, response: { 200: confirmation } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        issueOrderConfirmation(tx, s, id(p), req.body),
      ),
  );
  app.get(
    b + "/sales/order-confirmations/:id",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: confirmation } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readOrderConfirmation(tx, s, id(p)),
      );
    },
  );
  app.get(
    b + "/sales/order-confirmations/:id/pdf",
    {
      config: { openApiResponse: "declared" },
      schema: {
        produces: ["application/pdf"],
        response: { 200: { type: "string", format: "binary" } },
      },
    },
    async (req, reply) => {
      const p = req.params as { projectId: string; id: string };
      const s = await scopeFor(auth, req, p.projectId, FINANCE_READ);
      const row = await scoped(s.workspaceId, s.projectId, (tx) =>
        readOrderConfirmationPdf(tx, s, id(p)),
      );
      const filename = row.number.replace(/[^A-Z0-9-]/gu, "_");
      return reply
        .header("Cache-Control", "private, no-store")
        .header("Content-Disposition", `attachment; filename="${filename}.pdf"`)
        .header("ETag", `"${row.sha256}"`)
        .type("application/pdf")
        .send(row.pdf);
    },
  );

  app.put(b + "/sales/orders/:id/destination", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.changeOrderDestination(tx, s, id(p), req.body),
    ),
  );
  app.get(b + "/sales/orders/:id/operations", (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
      sales.previewOrderOperations(tx, s, id(p)),
    );
  });
  const procurement = b + "/sales/orders/:id/procurement";
  app.get(
    procurement,
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: salesContract(salesProcurementView, "output") } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readOrderProcurement(tx, s, id(p).toLowerCase()),
      );
    },
  );
  for (const [method, path, output] of [
    ["GET", procurement + "/:lineId/options", salesProcurementOptionsView],
    ["POST", procurement + "/:lineId", salesProcurementReference],
  ] as const) {
    app.route({
      method,
      url: path,
      config: { openApiResponse: "declared" },
      schema: {
        params: salesContract(salesProcurementParams, "input"),
        ...(method === "POST" && { body: salesContract(salesProcurementRequest, "input") }),
        response: { 200: salesContract(output, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
      handler(req, reply) {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(auth, req, FINANCE_WRITE, (tx, s) => {
          const { id, lineId } = salesProcurementParams.parse(req.params);
          return method === "GET"
            ? readOrderProcurementOptions(tx, s, id, lineId)
            : handoffOrderProcurement(tx, s, id, lineId, req.body);
        });
      },
    });
  }
  app.get(
    b + "/sales/cockpit",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        querystring: salesContract(salesCockpitQuery, "input"),
        response: { 200: salesContract(salesCockpitView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth,
        req,
        FINANCE_READ,
        (tx, s) => readSalesCockpit(tx, s, req.query),
        { readOnly: true },
      );
    },
  );

  const backlog = b + "/sales/backlog";
  app.get(
    backlog,
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesBacklogQuery, "input"),
        response: { 200: salesContract(salesBacklogListView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) =>
        readSalesBacklog(tx, s, req.query),
      );
    },
  );
  for (const [action, input, output, handle] of [
    ["preview", salesBacklogSelectionInput, salesBacklogAllocationView, previewBacklogAllocation],
    ["book", salesBacklogBookInput, salesBacklogAllocationReceiptView, bookBacklogAllocation],
  ] as const) {
    app.post(
      `${backlog}/allocation/${action}`,
      {
        config: { openApiResponse: "declared" },
        schema: {
          body: salesContract(input, "input"),
          response: { 200: salesContract(output, "output") },
        },
        validatorCompiler: () => (value) => ({ value }),
      },
      (req, reply) => {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(auth, req, FINANCE_WRITE, (tx, s) =>
          handle(tx, s, req.body),
        );
      },
    );
  }
  const readiness = b + "/sales/orders/:id/shipping-readiness";
  const declaredReadiness = { openApiResponse: "declared" } as const;
  const readinessParams = salesContract(z.object({ id: z.uuid() }), "input");
  app.get(
    b + "/sales/shipping-readiness",
    {
      config: { ...declaredReadiness, orbitReadOnlyModuleCheck: true },
      schema: {
        querystring: salesContract(salesShippingReadinessQueueQuery, "input"),
        response: { 200: salesContract(salesShippingReadinessQueueView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth, req, FINANCE_READ,
        (tx, s) => listShippingReadiness(tx, s, req.query),
        { readOnly: true },
      );
    },
  );
  app.get(
    readiness,
    {
      config: { ...declaredReadiness, orbitReadOnlyModuleCheck: true },
      schema: {
        params: readinessParams,
        response: { 200: salesContract(salesShippingReadinessView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth, req, FINANCE_READ,
        (tx, s, p) => readShippingReadiness(tx, s, z.uuid().toLowerCase().parse(id(p))),
        { readOnly: true },
      );
    },
  );
  app.put(
    readiness + "/policy",
    {
      config: declaredReadiness,
      schema: {
        params: readinessParams,
        body: salesContract(salesShippingReadinessPolicyInput, "input"),
        response: { 200: salesContract(salesShippingReadinessPolicyView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        updateShippingReadinessPolicy(tx, s, z.uuid().toLowerCase().parse(id(p)), req.body),
      );
    },
  );
  app.post(
    readiness + "/confirm-pick",
    {
      config: declaredReadiness,
      schema: {
        params: readinessParams,
        body: salesContract(salesShippingReadinessPickInput, "input"),
        response: { 200: salesContract(salesPickListConfirmView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        confirmShippingReadyPick(tx, s, z.uuid().toLowerCase().parse(id(p)), req.body),
      );
    },
  );

  const dispatchWorkspace = b + "/sales/dispatch-workspace";
  const dispatchRead = { openApiResponse: "declared", orbitReadOnlyModuleCheck: true } as const;
  app.get(
    dispatchWorkspace,
    {
      config: dispatchRead,
      schema: {
        querystring: salesContract(salesDispatchQuery, "input"),
        response: { 200: salesContract(salesDispatchPage, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth, req, FINANCE_READ,
        (tx, s) => listDispatchWorkspace(tx, s, req.query),
        { readOnly: true },
      );
    },
  );
  app.get(
    dispatchWorkspace + "/:id",
    {
      config: dispatchRead,
      schema: {
        params: readinessParams,
        response: { 200: salesContract(salesDispatchDetail, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth, req, FINANCE_READ,
        (tx, s, p) => readDispatchWorkspaceOrder(tx, s, z.uuid().toLowerCase().parse(id(p))),
        { readOnly: true },
      );
    },
  );
  app.post(
    dispatchWorkspace + "/eligibility",
    {
      config: dispatchRead,
      schema: {
        body: salesContract(salesDispatchEligibilityInput, "input"),
        response: { 200: salesContract(salesDispatchEligibility, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth, req, FINANCE_READ,
        (tx, s) => checkDispatchEligibility(tx, s, req.body),
        { readOnly: true },
      );
    },
  );

  const dispatchAssistant = b + "/sales/orders/:id/dispatch-delivery-assistant";
  app.get(
    dispatchAssistant,
    {
      config: dispatchRead,
      schema: {
        params: readinessParams,
        response: { 200: salesContract(salesDispatchDeliveryAssistantView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth, req, FINANCE_WRITE,
        (tx, s, p) => readDispatchDeliveryAssistant(tx, s, z.uuid().toLowerCase().parse(id(p))),
        { readOnly: true },
      );
    },
  );
  for (const [action, input, output, handle] of [
    ["preview", salesDispatchDeliveryPreviewInput, salesDeliveryPreviewView, previewDispatchDelivery],
    ["book", salesDispatchDeliveryBookingInput, salesDeliveryBookingView, bookDispatchDelivery],
  ] as const) {
    app.post(
      dispatchAssistant + "/" + action,
      {
        config: action === "preview" ? dispatchRead : declaredReadiness,
        schema: {
          params: readinessParams,
          body: salesContract(input, "input"),
          response: { 200: salesContract(output, "output") },
        },
        validatorCompiler: () => (value) => ({ value }),
      },
      (req, reply) => {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(
          auth, req, FINANCE_WRITE,
          (tx, s, p) => handle(tx, s, z.uuid().toLowerCase().parse(id(p)), req.body),
          action === "preview" ? { readOnly: true } : undefined,
        );
      },
    );
  }
  const pickList = b + "/sales/orders/:id/pick-list";
  app.get(
    pickList + "/active",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        params: salesContract(z.object({ id: z.uuid() }), "input"),
        response: { 200: salesContract(salesPickLockView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(
        auth, req, FINANCE_READ,
        (tx, s, p) => readActiveSalesPickLock(tx, s, z.uuid().toLowerCase().parse(id(p))),
        { readOnly: true },
      );
    },
  );
  for (const [action, input, output, handle] of [
    ["preview", salesPickListPreviewInput, salesPickListPreviewView, previewSalesPickList],
    ["confirm", salesPickListConfirmInput, salesPickListConfirmView, confirmSalesPickList],
    ["cancel", salesPickLockCancelInput, salesPickLockView, cancelSalesPickLock],
  ] as const) {
    app.post(
      `${pickList}/${action}`,
      {
        config: { openApiResponse: "declared" },
        schema: {
          params: salesContract(z.object({ id: z.uuid() }), "input"),
          body: salesContract(input, "input"),
          response: { 200: salesContract(output, "output") },
        },
        validatorCompiler: () => (value) => ({ value }),
      },
      (req, reply) => {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(auth, req, FINANCE_WRITE, (tx, s, p) =>
          handle(tx, s, z.uuid().toLowerCase().parse(id(p)), req.body),
        );
      },
    );
  }
  const deliveryAssistant = b + "/sales/orders/:id/delivery-assistant";
  app.post(
    b + "/sales/orders/:id/delivery-followup/retry",
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: salesContract(z.object({ id: z.uuid() }), "input"),
        body: salesContract(salesDeliveryFollowupRetry, "input"),
        response: { 200: salesContract(salesDeliveryFollowupView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        retrySalesDeliveryFollowup(tx, s, id(p).toLowerCase(), req.body),
      );
    },
  );
  app.get(
    b + "/sales/deliveries",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesDeliveryListQuery, "input"),
        response: { 200: salesContract(salesDeliveryListView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) =>
        listSalesDeliveries(tx, s, req.query),
      );
    },
  );
  app.get(
    deliveryAssistant,
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: salesContract(salesDeliveryAssistantView, "output") } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        readDeliveryAssistant(tx, s, id(p).toLowerCase()),
      );
    },
  );
  app.post(
    deliveryAssistant + "/preview",
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesDeliveryPreviewInput, "input"),
        response: { 200: salesContract(salesDeliveryPreviewView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        previewDelivery(tx, s, id(p).toLowerCase(), req.body),
      );
    },
  );
  app.post(
    deliveryAssistant + "/book",
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesDeliveryBookingInput, "input"),
        response: { 200: salesContract(salesDeliveryBookingView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        bookDelivery(tx, s, id(p).toLowerCase(), req.body),
      );
    },
  );
  const consolidatedDeliveries = b + "/sales/consolidated-deliveries";
  const consolidatedDeliveryOperations = [
    [
      "overview",
      consolidatedDeliveryOverviewInput,
      consolidatedDeliveryOverviewView,
      readConsolidatedDelivery,
    ],
    [
      "preview",
      consolidatedDeliveryPreviewInput,
      consolidatedDeliveryPreviewView,
      previewConsolidatedDelivery,
    ],
    [
      "book",
      consolidatedDeliveryBookingInput,
      consolidatedDeliveryBookingView,
      bookConsolidatedDelivery,
    ],
  ] as const;
  for (const [action, input, output, handle] of consolidatedDeliveryOperations) {
    app.post(
      `${consolidatedDeliveries}/${action}`,
      {
        config: { openApiResponse: "declared" },
        schema: {
          body: salesContract(input, "input"),
          response: { 200: salesContract(output, "output") },
        },
        validatorCompiler: () => (value) => ({ value }),
      },
      (req, reply) => {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(auth, req, FINANCE_WRITE, (tx, s) =>
          handle(tx, s, req.body),
        );
      },
    );
  }
  const deliveryBatches = b + "/sales/delivery-batches";
  const personalBatch = { personal: true } as const;
  const batchId = z.object({ batchId: z.uuid().toLowerCase() });
  const batchOrder = batchId.extend({ orderId: z.uuid().toLowerCase() });
  const batchSchema = (body?: z.ZodType) => ({
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(body && { body: salesContract(body, "input") }),
      response: { 200: salesContract(salesDeliveryBatchView, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  });
  const inDeliveryBatch = <T,>(
    req: Parameters<typeof inFinance>[1],
    fn: Parameters<typeof inFinance<T>>[3],
  ) => inFinance(auth, req, FINANCE_WRITE, fn, personalBatch);
  app.get(
    deliveryBatches,
    {
      config: { openApiResponse: "declared" },
      schema: {
        response: { 200: salesContract(salesDeliveryBatchListView, "output") },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inDeliveryBatch(req, listDeliveryBatches);
    },
  );
  app.post(
    deliveryBatches,
    batchSchema(salesDeliveryBatchCreateInput),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inDeliveryBatch(req, (tx, s) =>
        createDeliveryBatch(
          tx,
          s,
          salesDeliveryBatchCreateInput.parse(req.body),
        ),
      );
    },
  );
  app.get(deliveryBatches + "/:batchId", batchSchema(), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inDeliveryBatch(req, (tx, s) =>
      readDeliveryBatch(tx, s, batchId.parse(req.params).batchId),
    );
  });
  app.post(deliveryBatches + "/:batchId/confirm", batchSchema(salesDeliveryBatchConfirmInput), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inDeliveryBatch(req, (tx, s) => confirmDeliveryBatch(
      tx, s, batchId.parse(req.params).batchId, salesDeliveryBatchConfirmInput.parse(req.body).entries,
    ));
  });
  const batchOrderPath = deliveryBatches + "/:batchId/orders/:orderId";
  app.post(
    batchOrderPath + "/book",
    batchSchema(salesDeliveryBatchBookInput),
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const claim = await inDeliveryBatch(req, async (tx, s) => {
        const ids = batchOrder.parse(req.params);
        const attempt = salesDeliveryBatchBookInput.parse(req.body);
        const claimed = await claimDeliveryBatchEntry(
          tx,
          s,
          ids.batchId,
          ids.orderId,
          attempt,
        );
        return { ...claimed, ...ids, attempt };
      });
      const {
        batch,
        claimed,
        batchId: id,
        orderId,
        attempt,
      } = z
        .object({
          batch: salesDeliveryBatchView,
          claimed: z.boolean(),
          batchId: z.uuid(),
          orderId: z.uuid(),
          attempt: salesDeliveryBatchBookInput,
        })
        .parse(claim);
      if (!claimed) return batch;
      try {
        return await inDeliveryBatch(req, (tx, s) =>
          postDeliveryBatchEntry(tx, s, id, orderId, attempt),
        );
      } catch (error) {
        if (
          !(error instanceof DomainError) ||
          error.status < 400 ||
          error.status >= 500
        )
          throw error;
        return inDeliveryBatch(req, (tx, s) =>
          recordDeliveryBatchFailure(tx, s, id, orderId, attempt, error.code),
        );
      }
    },
  );
  app.post(
    batchOrderPath + "/reconcile",
    batchSchema(salesDeliveryBatchReconcileInput),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inDeliveryBatch(req, (tx, s) => {
        const { batchId: id, orderId } = batchOrder.parse(req.params);
        return reconcileDeliveryBatchEntry(
          tx,
          s,
          id,
          orderId,
          salesDeliveryBatchReconcileInput.parse(req.body),
        );
      });
    },
  );
  app.post(
    batchOrderPath + "/retry-preview",
    batchSchema(salesDeliveryBatchRetryInput),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inDeliveryBatch(req, (tx, s) => {
        const { batchId: id, orderId } = batchOrder.parse(req.params);
        const { attemptId } = salesDeliveryBatchRetryInput.parse(req.body);
        return retryDeliveryBatchEntry(tx, s, id, orderId, attemptId);
      });
    },
  );
  const orderBatches = b + "/sales/order-batches";
  const batchOptions = (body?: z.ZodType) => ({
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(body && { body: salesContract(body, "input") }),
      response: { 200: salesContract(orderBatchView, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  });
  app.get(orderBatches, {
    config: { openApiResponse: "declared" as const },
    schema: { response: { 200: salesContract(orderBatchHistory, "output") } },
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, listOrderBatches, { readOnly: true });
  });
  app.get(orderBatches + "/:batchId", batchOptions(), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, (tx, s) => readOrderBatch(tx, s, batchId.parse(req.params).batchId), { readOnly: true });
  });
  app.post(orderBatches, batchOptions(orderBatchCreate), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, (tx, s) => createOrderBatch(tx, s, orderBatchCreate.parse(req.body)));
  });
  app.post(orderBatches + "/:batchId/confirm", batchOptions(orderBatchConfirm), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, (tx, s) => confirmOrderBatch(tx, s, batchId.parse(req.params).batchId, orderBatchConfirm.parse(req.body).revision));
  });
  app.post(orderBatches + "/:batchId/retry-preview", batchOptions(orderBatchRetry), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, (tx, s) => {
      const { revision, entryId } = orderBatchRetry.parse(req.body);
      return retryOrderBatchEntry(tx, s, batchId.parse(req.params).batchId, revision, entryId);
    });
  });

  const policiesPath = b + "/sales/reservation-policies";
  app.get(policiesPath, {
    config: { openApiResponse: "declared" },
    schema: { response: { 200: salesContract(reservationAutomationView, "output") } },
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, SALES_SETTINGS, (tx, s) => readReservationAdministration(tx, s));
  });
  app.put(policiesPath, {
    config: { openApiResponse: "declared" },
    schema: { body: salesContract(reservationAutomationInput, "input"),
      response: { 200: salesContract(reservationAutomationView, "output") } },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, SALES_SETTINGS, (tx, s) => saveReservationAutomation(tx, s, req.body));
  });
  app.post(policiesPath, {
    config: { openApiResponse: "declared" },
    schema: { body: salesContract(reservationPolicyInput, "input"),
      response: { 200: salesContract(reservationPolicyView, "output") } },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, SALES_SETTINGS, (tx, s) => saveReservationPolicy(tx, s, req.body));
  });
  app.post(policiesPath + "/test", {
    config: { openApiResponse: "declared" },
    schema: { body: salesContract(reservationPolicySimulation, "input"),
      response: { 200: salesContract(reservationPolicyResult, "output") } },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, SALES_SETTINGS, (tx, s) => simulateReservationPolicy(tx, s, req.body));
  });

  app.get(b + "/sales/stock-items/:id/reservations", {
    config: { openApiResponse: "declared" },
    schema: { response: { 200: salesContract(
      z.object({ items: z.array(reservationBindingView.extend({ orderId: z.uuid(), unit: z.string().nullable() })) }),
      "output",
    ) } },
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_READ, (tx, s, p) => stockPositionReservationLifecycle(tx, s, id(p)));
  });

  const reservationsPath = b + "/sales/orders/:id/reservations";
  app.get(
    reservationsPath,
    {
      config: { openApiResponse: "declared" },
      schema: {
        response: { 200: salesContract(salesOrderReservationsView, "output") },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readOrderReservations(tx, s, id(p).toLowerCase()),
      );
    },
  );
  app.post(
    reservationsPath,
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesOrderReservationInput, "input"),
        response: { 200: salesContract(salesOrderReservationReceiptView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        setOrderReservation(tx, s, id(p).toLowerCase(), req.body),
      );
    },
  );
  app.post(reservationsPath + "/lifecycle/:bindingId", {
    config: { openApiResponse: "declared" },
    schema: {
      params: salesContract(z.object({ projectId: z.uuid(), id: z.uuid(), bindingId: z.uuid() }), "input"),
      body: salesContract(reservationLifecycleActionInput, "input"),
      response: { 200: salesContract(reservationBindingView, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  }, (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      changeReservationLifecycle(tx, s, id(p).toLowerCase(),
        z.object({ bindingId: z.uuid().toLowerCase() }).parse(p).bindingId, req.body));
  });
  app.get(
    reservationsPath + "/requests/:externalKey",
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: salesContract(z.object({
          projectId: z.uuid(),
          id: z.uuid(),
          externalKey: salesOrderReservationKey,
        }), "input"),
        response: {
          200: salesContract(salesOrderReservationRequestView, "output"),
        },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        readOrderReservationRequest(
          tx,
          s,
          id(p).toLowerCase(),
          (req.params as { externalKey?: unknown }).externalKey,
        ),
      );
    },
  );
  const { $schema: _reserve, ...reserveBody } = z.toJSONSchema(
    sales.reserveInput,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _delivery, ...deliveryBody } = z.toJSONSchema(
    sales.deliveryInput,
    { target: "draft-7", io: "input" },
  );
  app.post(
    b + "/sales/orders/:id/reserve",
    {
      schema: { body: reserveBody },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        sales.reserve(tx, s, id(p), req.body),
      ),
  );
  app.post(
    b + "/sales/orders/:id/deliver",
    {
      schema: { body: deliveryBody },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        sales.deliver(tx, s, id(p), req.body),
      ),
  );
  app.post(b + "/sales/orders/:id/cancel", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      cancelOrderWithHistory(tx, s, id(p), req.body),
    ),
  );
  app.post(b + "/sales/deliveries/:id/issue", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.issueDelivery(tx, s, id(p), req.body),
    ),
  );
  const serviceProofs = b + "/sales/orders/:id/service-proofs";
  app.get(
    serviceProofs,
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: salesContract(salesServiceProofsView, "output") } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readServiceProofs(tx, s, id(p).toLowerCase()),
      );
    },
  );
  app.post(
    serviceProofs,
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesServiceProofInput, "input"),
        response: { 200: salesContract(salesServiceProofView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        recordServiceProof(tx, s, id(p).toLowerCase(), req.body),
      );
    },
  );
  const immediateSale = b + "/sales/orders/:id/immediate-sale";
  app.get(
    immediateSale,
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: salesContract(salesImmediateSaleView, "output") } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readImmediateSale(tx, s, id(p).toLowerCase()),
      );
    },
  );
  app.post(
    immediateSale,
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesImmediateSaleInput, "input"),
        response: { 200: salesContract(salesImmediateSaleView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        bookImmediateSale(tx, s, id(p).toLowerCase(), req.body),
      );
    },
  );
  const invoiceDrafts = b + "/sales/invoice-drafts";
  app.get(
    invoiceDrafts + "/group-context",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesInvoiceDraftGroupQuery, "input"),
        response: { 200: salesContract(salesInvoiceDraftGroupView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) => {
        const { deliveryIds } = salesInvoiceDraftGroupQuery.parse(req.query);
        return readInvoiceDraftGroups(tx, s, {
          deliveryIds: deliveryIds.split(","),
        });
      });
    },
  );
  app.get(
    invoiceDrafts + "/:id/issue-options",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: salesContract(salesInvoiceIssueOptions, "output") } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        readInvoiceIssueOptions(tx, s, id(p).toLowerCase()),
      );
    },
  );
  for (const [action, input, output, handle] of [
    ["issue-preview", salesInvoiceIssueInput, salesInvoiceIssuePreview, previewInvoiceIssue],
    ["issue", salesInvoiceIssueBookInput, salesInvoiceIssueReceipt, issueInvoiceDraft],
  ] as const) {
    app.post(
      invoiceDrafts + "/:id/" + action,
      {
        config: { openApiResponse: "declared" },
        schema: {
          body: salesContract(input, "input"),
          response: { 200: salesContract(output, "output") },
        },
        validatorCompiler: () => (value) => ({ value }),
      },
      (req, reply) => {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(auth, req, FINANCE_WRITE, (tx, s, p) =>
          handle(tx, s, id(p).toLowerCase(), req.body),
        );
      },
    );
  }
  app.post(
    invoiceDrafts,
    {
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(salesInvoiceDraftCreateInput, "input"),
        response: { 200: salesContract(salesInvoiceDraftView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s) =>
        createInvoiceDraft(tx, s, req.body),
      );
    },
  );
  for (const [path, output, handle] of [
    [invoiceDrafts + "/:id", salesInvoiceDraftView, readInvoiceDraft],
    [
      b + "/sales/deliveries/:id/invoice-draft-context",
      salesInvoiceDraftContextView,
      readInvoiceDraftContext,
    ],
    [
      b + "/sales/service-proofs/:id/invoice-draft-context",
      salesInvoiceDraftContextView,
      readServiceInvoiceDraftContext,
    ],
    [
      b + "/sales/immediate-sales/:id/invoice-draft-context",
      salesInvoiceDraftContextView,
      readImmediateSaleInvoiceDraftContext,
    ],
  ] as const) {
    app.get(
      path,
      {
        config: { openApiResponse: "declared" },
        schema: { response: { 200: salesContract(output, "output") } },
      },
      (req, reply) => {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(auth, req, FINANCE_READ, (tx, s, p) =>
          handle(tx, s, id(p).toLowerCase()),
        );
      },
    );
  }
  for (const [method, path, input, output, handle] of [
    ["PATCH", invoiceDrafts + "/:id", salesInvoiceDraftPatchInput, salesInvoiceDraftView, patchInvoiceDraft],
    ["POST", invoiceDrafts + "/:id/discard", salesInvoiceDraftDiscardInput, salesInvoiceDraftView, discardInvoiceDraft],
    ["POST", b + "/sales/deliveries/:id/invoice-draft-preview", salesInvoiceDraftProposal, salesInvoiceDraftPreviewView, previewInvoiceDraft],
    [
      "POST",
      b + "/sales/service-proofs/:id/invoice-draft-preview",
      salesInvoiceDraftProposal,
      salesInvoiceDraftPreviewView,
      previewServiceInvoiceDraft,
    ],
  ] as const) {
    app.route({
      method,
      url: path,
      config: { openApiResponse: "declared" },
      schema: {
        body: salesContract(input, "input"),
        response: { 200: salesContract(output, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
      handler(req, reply) {
        reply.header("Cache-Control", "private, no-store");
        return inFinance<unknown>(auth, req, FINANCE_WRITE, (tx, s, p) =>
          handle(tx, s, id(p).toLowerCase(), req.body),
        );
      },
    });
  }
  app.get(
    b + "/sales/invoices",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesInvoiceListQuery, "input"),
        response: { 200: salesContract(salesInvoiceListView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s) =>
        listSalesInvoices(tx, s, req.query),
      );
    },
  );
  app.get(b + "/sales/invoices/:id", (req) =>
    inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
      sales.issuedView(tx, s, id(p)),
    ),
  );
  app.get(
    b + "/sales/invoices/:id/pdf",
    { config: { orbitModuleRecovery: "document.read" } },
    async (req, reply) => {
      const p = req.params as { projectId: string; id: string };
      const actor = await scopeFor(auth, req, p.projectId, FINANCE_READ);
      const row = (await scoped(actor.workspaceId, actor.projectId, (tx) =>
        withModuleRecovery(
          tx,
          actor,
          {
            moduleId: "sales",
            operation: "document.read",
            objectId: p.id,
            permission: FINANCE_READ,
          },
          async (s) => {
            const row = await tx.financeIssuedInvoice.findFirst({
              where: { id: id(p), projectId: s.projectId },
            });
            if (!row) throw new DomainError("NOT_FOUND", 404);
            return {
              base64: Buffer.from(row.pdf).toString("base64"),
              number: row.number,
            };
          },
        ),
      )) as { base64: string; number: string };
      return reply
        .header("Cache-Control", "no-store")
        .header(
          "Content-Disposition",
          `attachment; filename="${row.number}.pdf"`,
        )
        .type("application/pdf")
        .send(Buffer.from(row.base64, "base64"));
    },
  );

  const invoiceCorrections = b + "/sales/invoices/:id/corrections";
  const correctionParams = salesContract(z.object({ id: z.uuid() }), "input");
  app.get(
    invoiceCorrections,
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: correctionParams,
        response: { 200: salesContract(salesInvoiceCorrectionContext, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, (tx, s, p) =>
        readSalesInvoiceCorrections(tx, s, id(p)),
      );
    },
  );
  app.post(
    invoiceCorrections + "/preview",
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: correctionParams,
        body: salesContract(salesInvoiceCorrectionPreviewInput, "input"),
        response: { 200: salesContract(salesInvoiceCorrectionPreview, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        previewSalesInvoiceCorrection(tx, s, id(p), req.body),
      );
    },
  );
  app.post(
    invoiceCorrections,
    {
      config: { openApiResponse: "declared" },
      schema: {
        params: correctionParams,
        body: salesContract(salesInvoiceCorrectionInput, "input"),
        response: { 200: salesContract(salesInvoiceCorrectionView, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
        bookSalesInvoiceCorrection(tx, s, id(p), req.body),
      );
    },
  );
  app.post(b + "/sales/invoices/:id/accounting", (req) =>
    inFinance(auth, req, FINANCE_WRITE, (tx, s, p) =>
      sales.handoffIssuedInvoice(tx, s, id(p), req.body ?? {}),
    ),
  );
  const { $schema: _contextViewDraft, ...contextView } = z.toJSONSchema(
    offerContextView,
    { target: "draft-7" },
  );
  app.get(
    b + "/sales/context",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: salesContract(salesContextQuery, "input"),
        response: { 200: contextView },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inFinance(auth, req, FINANCE_READ, async (tx, s) => {
        const { includeDirectory } = salesContextQuery.parse(req.query);
        return {
          companies:
            includeDirectory === "true" ? await companyDirectory(tx, s) : [],
          customers:
            includeDirectory === "true"
              ? await offerCustomerDirectory(tx, s)
              : [],
          categories: await accountingReferenceOptions(tx, s),
          settings: {
            currencies: Object.keys(CURRENCY_DECIMALS),
            currencyDecimals: CURRENCY_DECIMALS,
          },
        };
      });
    },
  );
};
