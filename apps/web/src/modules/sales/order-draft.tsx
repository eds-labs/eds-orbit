"use client";

import type { SalesTaxContext } from "../../../../../packages/schemas/src/sales-tax";
import { DocumentTaxFields, previewTaxPosition, taxDocumentMessage } from "./document-tax-fields";
import { Ellipsis, ExternalLink, Save } from "lucide-react";
import { ShippingMethodChoice } from "./delivery-details";
import { WorkflowStartAction } from "./erp-workflows/start";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Loading,
} from "@/components/ui/primitives";
import { ApiError, api, patch, post, useResource } from "@/lib/api";
import { AppLink } from "@/platform/ui/app-link";
import { useShell } from "@/platform/shell/shell-context";
import { ErpStudioLayoutTools } from "@/platform/studio/erp-layout";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { MasterDetailControls } from "@/platform/ui/master-detail-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";
import {
  salesOrderDraftInput,
  salesOrderDraftLine,
  salesOrderDraftView,
  type SalesOrderDraftCustomerDefaults,
  type SalesOrderDraftInput,
  type SalesOrderDraftPatch,
  type SalesOrderDraftView,
} from "../../../../../packages/schemas/src/sales-order-draft";
import type { SalesProcessKind } from "../../../../../packages/schemas/src/sales-process-profiles";
import {
  salesOrderDraftAddressEditorId,
  salesOrderDraftCommercialTermsId,
  salesOrderDraftLineEditorId,
  salesOrderDraftStudioFieldIds,
  salesOrderStudioFieldIds,
} from "../../../../../packages/studio/src/sales-order-record";
import {
  draftFieldInputId,
  OrderEntryFields,
  OrderEntryHeader,
  OrderEntryReferences,
  OrderEntryWorkspace,
  useOrderEntryLayout,
} from "./order-entry-layout";
import {
  financePath,
  orderDraftHref,
  orderListResumeHref,
  salesOrdersResume,
  salesOrdersVisit,
} from "./api";
import {
  DiscountApprovalControls,
  DiscountApprovalStatus,
} from "./discount-approval";
import {
  draftAddressInputId,
  draftLineFields,
  draftLineInputId,
  OrderDraftLines,
  type DraftLineFields,
} from "./order-draft-fields";
import {
  applyDraftCustomerDefaults,
  draftCustomerValues,
  patchDraftCustomerTerms,
  serializeDraftAddress,
  serializeDraftCustomerTerms,
  type DraftCustomerField,
  type DraftCustomerValues,
} from "./order-draft-customer";
import {
  draftTermsInputId,
  OrderDraftCommercialTerms,
  OrderDraftCustomerAddresses,
} from "./order-draft-commercial";
import type { Localize } from "./offer-suggestions";
import { newOrderDraftTitle } from "./order-reference";
import { OrderTechnicalDetails } from "./order-technical-details";
import {
  OrderProcessActions,
  OrderProcessSelection,
  OrderProcessStatus,
  orderProcessChoices,
  useSalesProcessProfiles,
} from "./order-process-profile";
import {
  positionQuoteReference,
  saleStockReferenceErrors,
} from "./offer-draft";
import {
  useSalesLineCatalog,
  type SalesLineCatalogResource,
} from "./sales-position-editor";
import { salesLineTotalsInput } from "../../../../../packages/schemas/src/sales-line";
import {
  SalesPositionQuantityError,
  SalesPositionTotals,
  salesUnitError,
  useSalesPositionQuote,
} from "./sales-position-totals";
import {
  parsePositionBasisPoints,
  parsePositionQuantity,
  parsePositionTerms,
} from "./sales-position-values";
import {
  SalesCustomerPicker,
  useSalesCustomerLookup,
  type SalesCustomerChoice,
} from "./sales-customer-picker";
import { useSalesWork, useWorkDraft } from "./work-tabs";
import { useFinanceAccess } from "./access";
import type { OrderReviewView } from "../../../../../packages/schemas/src/sales-order-review";
import { DraftReviewSummary } from "./order-review-queue";
import { OrderReviewHold } from "./order-review-hold";
import { orderReviewError, orderReviewPath } from "./order-review-text";
import {
  applyOrderPrice,
  automaticOrderPrice,
  hasManualOrderPrice,
  needsOrderPrice,
  orderDraftPriceKey,
  useOrderDraftPrices,
} from "./order-draft-price";
import {
  handleSalesDraftSaveShortcut,
  salesDraftSaveKeys,
} from "./sales-draft-interactions";
import styles from "./order-draft.module.css";

type DraftState = DraftCustomerValues & {
  customerId: string;
  yourReference: string;
  customerPurchaseOrderNumber: string;
  promisedDeliveryOn: string;
  taxContext: SalesTaxContext | null;
  lines: DraftLineFields[];
};

type ReleaseDestination = "" | "delivery" | "pickup" | "service";

type Issue = {
  message: string;
  fieldId?: string;
  componentId?: string;
  controlId?: string;
};


function formValues(saved: SalesOrderDraftView | null): DraftState {
  const header = { customerId: saved?.customerId ?? "", currency: saved?.currency ?? "EUR" } as const;
  return {
    customerId: header.customerId,
    ...draftCustomerValues(saved?.address, saved?.currency, saved?.terms),
    yourReference: saved?.customerReferences?.yourReference ?? "",
    customerPurchaseOrderNumber: saved?.customerReferences?.customerPurchaseOrderNumber ?? "",
    promisedDeliveryOn: saved?.promisedDeliveryOn ?? "",
    taxContext: saved?.taxContext ?? null,
    lines: saved ? saved.lines.map((value) => {
      const line = draftLineFields(value);
      return line.appliedPrice ? { ...line, priceKey: orderDraftPriceKey(header, line) } : line;
    }) : [draftLineFields()],
  };
}

function draftInput(
  id: string,
  values: DraftState,
  directSale = false,
  processProfileKind?: SalesProcessKind | "",
) {
  const { address, currency, customerId, lines, promisedDeliveryOn } = values;
  const terms = serializeDraftCustomerTerms(values);
  const yourReference = values.yourReference.trim();
  const customerPurchaseOrderNumber = values.customerPurchaseOrderNumber.trim();
  return salesOrderDraftInput.safeParse({
    id,
    ...(directSale && { immediateSale: true }),
    ...(processProfileKind && { processProfileKind }),
    customerId,
    currency,
    ...(promisedDeliveryOn && { promisedDeliveryOn }),
    ...((yourReference || customerPurchaseOrderNumber) && {
      customerReferences: {
        yourReference: yourReference || undefined,
        customerPurchaseOrderNumber: customerPurchaseOrderNumber || undefined,
      },
    }),
    ...(values.taxContext && { taxContext: values.taxContext }),
    address: serializeDraftAddress(address),
    ...(Object.keys(terms).length && { terms }),
    lines: lines.map((line) => {
      const [kind, sourceId] = line.source.split(":");
      const selection = line.selectedPrice?.key === orderDraftPriceKey(values, line)
        ? line.selectedPrice : undefined;
      return {
        id: line.id,
        description: line.description,
        quantity: parsePositionQuantity(line.quantity),
        unit: line.unit,
        ...(line.unitCode && { unitCode: line.unitCode }),
        unitNet: line.unitNet,
        taxBasisPoints: parsePositionBasisPoints(line.taxRate),
        ...(line.discount.trim() && {
          discountBasisPoints: parsePositionBasisPoints(line.discount),
        }),
        ...(line.priceSource && { priceSource: line.priceSource }),
        ...(selection && { pricing: {
          fingerprint: selection.quote.fingerprint,
          source: selection.quote.source,
          ...(selection.overrideReason && { overrideReason: selection.overrideReason }),
        } }),
        ...(kind === "stock" && { itemId: sourceId }),
        ...((kind === "article" || kind === "bundle") && {
          articleId: sourceId,
        }),
        ...((kind === "bundle" || kind === "article") &&
          line.location && { setLocation: line.location }),
        ...(line.articleName !== undefined && {
          articleName: line.articleName,
        }),
        ...(line.salesDescription !== undefined && {
          salesDescription: line.salesDescription,
        }),
        ...(line.localizedTexts !== undefined && {
          localizedTexts: line.localizedTexts,
        }),
      };
    }),
  });
}

function sameValues(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function changes(
  input: SalesOrderDraftInput,
  saved: SalesOrderDraftView,
  values: DraftState,
): SalesOrderDraftPatch {
  // Compare only editable values, using the same normalized schema order
  // for both sides. Server-derived amounts and frozen catalog data stay out.
  const baseline = salesOrderDraftView.parse(saved);
  const previous = draftInput(input.id, formValues(baseline));
  if (!previous.success) throw previous.error;
  const before = previous.data;
  const beforeCustomer = formValues(baseline);
  const refreshPayment = (["paymentMethod", "paymentTerm"] as const).some((key) => {
    const current = values[key];
    const previous = beforeCustomer[key];
    return current?.id === previous?.id && current?.version !== undefined &&
      current.version !== previous?.version;
  });
  const terms = patchDraftCustomerTerms(input.terms, before.terms, refreshPayment);
  const previousLines = new Map(before.lines.map((line) => [line.id, line]));
  const lines = input.lines.map((line) =>
    line.discountBasisPoints === undefined &&
    previousLines.get(line.id)?.discountBasisPoints !== undefined
      ? salesOrderDraftLine.parse({ ...line, discountBasisPoints: 0 })
      : line,
  );
  return {
    expectedVersion: baseline.version,
    ...(input.customerId !== before.customerId && {
      customerId: input.customerId,
    }),
    ...(input.currency !== before.currency && { currency: input.currency }),
    ...(!sameValues(input.taxContext, before.taxContext) && { taxContext: input.taxContext ?? null }),
    ...(!sameValues(input.customerReferences, before.customerReferences) && {
      customerReferences: input.customerReferences ?? null,
    }),
    ...(input.promisedDeliveryOn !== before.promisedDeliveryOn && {
      promisedDeliveryOn: input.promisedDeliveryOn ?? null,
    }),
    ...(!sameValues(input.address, before.address) && {
      address: input.address,
    }),
    ...(Object.keys(terms).length && { terms }),
    ...((!sameValues(lines, before.lines) || values.lines.some((line) => {
      const prior = saved.lines.find(({ id }) => id === line.id);
      return !sameValues(line.taxEvidence, prior?.taxEvidence);
    })) && { lines }),
  };
}

function draftValidationIssue(path: PropertyKey[], L: Localize): Issue {
  const [field, index, lineField] = path;
  switch (field) {
    case "customerId":
      return {
        message: L("Wähle einen Kunden.", "Choose a customer."),
        fieldId: salesOrderDraftStudioFieldIds.customerId,
        controlId: draftFieldInputId("customerId"),
      };
    case "taxContext":
      return { message: L("Prüfe Versand- und Empfängerland.", "Check the dispatch and recipient countries.") };
    case "currency":
      return {
        message: L("Wähle eine Währung.", "Choose a currency."),
        fieldId: salesOrderDraftStudioFieldIds.currency,
        controlId: draftFieldInputId("currency"),
      };
    case "promisedDeliveryOn":
      return {
        message: L(
          "Prüfe den zugesagten Liefertermin.",
          "Check the promised delivery date.",
        ),
        fieldId: salesOrderStudioFieldIds.promisedDeliveryOn,
        controlId: draftFieldInputId("promisedDeliveryOn"),
      };
    case "address":
      return {
        message:
          index === "countryCode"
            ? L(
                "Gib einen gültigen Ländercode ein, zum Beispiel DE.",
                "Enter a valid country code, such as DE.",
              )
            : L("Prüfe die Rechnungsanschrift.", "Check the billing address."),
        componentId: salesOrderDraftAddressEditorId,
        controlId:
          typeof index === "string" ? draftAddressInputId(index) : undefined,
      };
    case "terms":
      if (index === "freight") return {
        message: L(
          "Prüfe die bestätigte Paketanzahl und gib für vereinbarte Versandkosten einen Betrag und einen Grund ein.",
          "Check the confirmed package count and enter an amount and reason for agreed shipping charges.",
        ),
        controlId: "draft-freight-packages",
      };
      if (index === "shippingAddress") {
        return {
          message: L("Prüfe die Lieferanschrift.", "Check the delivery address."),
          componentId: salesOrderDraftAddressEditorId,
          controlId: typeof lineField === "string" ? draftAddressInputId(lineField, "shipping") : undefined,
        };
      }
      return {
        message: L("Prüfe die Auftragskonditionen.", "Check the order terms."),
        componentId: salesOrderDraftCommercialTermsId,
        controlId: typeof (lineField ?? index) === "string" ? draftTermsInputId(String(lineField ?? index)) : undefined,
      };
    case "lines":
      return {
        message:
          typeof index === "number" && lineField === "unitNet"
            ? L(
                `Gib für Position ${index + 1} einen positiven Nettostückpreis manuell ein.`,
                `Enter a positive net unit price on line ${index + 1} manually.`,
              )
            : typeof index === "number"
            ? L(
                `Prüfe die Angaben in Position ${index + 1}.`,
                `Check the details on line ${index + 1}.`,
              )
            : L(
                "Füge mindestens eine gültige Position hinzu.",
                "Add at least one valid line.",
              ),
        componentId: salesOrderDraftLineEditorId,
        controlId:
          typeof index === "number" && typeof lineField === "string"
            ? draftLineInputId(index, lineField)
            : undefined,
      };
    default:
      return {
        message: L("Prüfe die Angaben im Entwurf.", "Check the draft details."),
      };
  }
}

function releaseIssue(error: unknown, saved: SalesOrderDraftView | null, L: Localize): Issue {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "SALES_ORDER_REVIEW_REQUIRED":
      case "SALES_CUSTOMER_REVIEW_HOLD":
      case "SALES_ORDER_REVIEW_HOLD":
      case "ORDER_REVIEW_PAYMENT_REQUIRED":
      case "ORDER_REVIEW_PAYMENT_METHOD_REQUIRED":
      case "ORDER_REVIEW_PAYMENT_MISMATCH":
      case "ORDER_REVIEW_PAYMENT_REVERSED":
      case "SHIPPING_ADDRESS_REQUIRED":
      case "SHIPPING_ADDRESS_MISMATCH":
      case "SHIPPING_METHOD_REQUIRED":
      case "SHIPPING_METHOD_UNAVAILABLE":
        return { message: orderReviewError(error, L) };
      case "SALES_DISCOUNT_APPROVAL_REQUIRED":
      case "SALES_DISCOUNT_APPROVAL_STALE":
        return {
          message: L(
            "Speichere den aktuellen Entwurf und fordere für diesen Stand die Rabattfreigabe an.",
            "Save the current draft and request discount approval for that version.",
          ),
        };
      case "SALES_ORDER_RELEASE_ADDRESS_INVALID":
      case "SALES_ORDER_RELEASE_DESTINATION_INVALID":
        return {
          message: L("Prüfe Lieferanschrift und Erfüllungsart.", "Check the delivery address and fulfillment."),
          componentId: salesOrderDraftAddressEditorId,
        };
      case "ORDER_PHYSICAL_DESTINATION_REQUIRED":
        return {
          message: L("Warenpositionen brauchen Lieferung oder Abholung.", "Goods lines require delivery or pickup."),
          componentId: salesOrderDraftCommercialTermsId,
          controlId: draftFieldInputId("releaseDestination"),
        };
      case "CUSTOMER_PROFILE_ARCHIVED":
      case "CUSTOMER_NOT_ELIGIBLE":
      case "ORDER_CUSTOMER_CHANGED":
        return {
          ...draftValidationIssue(["customerId"], L),
          message: L(
            "Der ausgewählte Kunde ist für neue Aufträge nicht zugelassen.",
            "The selected customer is not eligible for new orders.",
          ),
        };
      case "RESERVATION_POSITION_UNAVAILABLE":
        return {
          message: L(
            "Eine zugeordnete Lagerposition ist nicht mehr verfügbar. Prüfe die Lagerzuordnung der Auftragspositionen.",
            "An assigned stock position is no longer available. Review the stock assignments on the order lines.",
          ),
          componentId: salesOrderDraftLineEditorId,
        };
      case "ORDER_TEXT_PDF_UNSUPPORTED":
        return {
          message: L(
            "Passe Belegtexte an, deren Zeichen im PDF nicht dargestellt werden können.",
            "Edit order text containing characters that cannot be rendered in the PDF.",
          ),
        };
      case "ORDER_ALREADY_RELEASED":
      case "ORDER_RELEASE_RETRY_CONFLICT":
        return {
          message: saved
            ? L(
                "Der Auftragsstand hat sich geändert. Öffne den Auftrag erneut, um die Freigabe zu prüfen.",
                "The order changed. Reopen it to check its release status.",
              )
            : L(
                "Für diese Erfassung gibt es bereits einen Auftragsstand. Prüfe die Auftragsliste.",
                "An order already exists for this entry. Check the order list.",
              ),
        };
    }
    if ([401, 403, 404].includes(error.status)) {
      return {
        message: L(
          "Mit deinen aktuellen Rechten kannst du den Auftrag nicht freigeben. Deine Eingaben sind weiterhin vorhanden.",
          "Your current access cannot release this order. Your edits are still here.",
        ),
      };
    }
  }
  return {
    message: L(
      "Die Freigabe konnte nicht bestätigt werden. Deine Eingaben sind weiterhin vorhanden. Versuche es mit denselben Angaben erneut.",
      "Release could not be confirmed. Your edits are still here. Retry with the same details.",
    ),
  };
}

export function OrderDraftRoute({
  id,
  workId,
  canWrite,
  resume,
  initialCustomerId,
  quick = false,
  directSale = false,
  navigationActions,
  onClose,
  onReleased,
}: {
  id?: string;
  workId?: string;
  initialCustomerId?: string;
  canWrite: boolean;
  resume: boolean;
  quick?: boolean;
  directSale?: boolean;
  navigationActions?: ReactNode;
  onClose?: (orderId?: string) => void;
  onReleased?: () => void;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const base = `${financePath(project.id)}/sales`;
  const contextPath = canWrite
    ? `${base}/context?includeDirectory=false`
    : null;
  const recordPath =
    canWrite && id ? `${base}/order-drafts/${encodeURIComponent(id)}` : null;
  const context = useResource<OfferContext>(contextPath);
  const record = useResource<SalesOrderDraftView>(recordPath);
  const catalog = useSalesLineCatalog(
    canWrite && (directSale || record.data?.immediateSale === true)
      ? base
      : null,
  );
  const initialCustomer = useSalesCustomerLookup(
    canWrite && !id ? base : null,
    initialCustomerId,
  );
  const [initial, setInitial] = useState<{
    context: OfferContext;
    record: SalesOrderDraftView | null;
    customer?: SalesCustomerChoice;
  } | null>(null);
  const error =
    (recordPath && record.errorPath === recordPath ? record.error : null) ??
    (contextPath && context.errorPath === contextPath ? context.error : null) ??
    (initialCustomer.error && initialCustomer.error.status >= 500
      ? initialCustomer.error
      : null);
  const loadedContext = context.path === contextPath ? context.data : null;
  const loadedRecord = record.path === recordPath ? record.data : null;

  if (
    canWrite &&
    !initial &&
    !error &&
    !initialCustomer.loading &&
    loadedContext &&
    (!id || loadedRecord)
  ) {
    setInitial({
      context: loadedContext,
      record: loadedRecord,
      customer: initialCustomer.customer,
    });
  }
  if (initial) {
    return (
      <OrderDraftEditor
        workKey={
          id
            ? `order:${id}`
            : `order:new:${workId ?? (directSale ? "immediate" : "direct")}`
        }
        workId={workId}
        directSale={id ? initial.record?.immediateSale === true : directSale}
        base={base}
        canWrite={canWrite}
        initialRecord={initial.record}
        initialCustomer={initial.customer}
        currencyDecimals={initial.context.settings.currencyDecimals}
        catalog={catalog}
        resume={resume}
        quick={quick}
        navigationActions={navigationActions}
        onClose={onClose}
        onReleased={onReleased}
      />
    );
  }
  if (
    directSale &&
    id &&
    canWrite &&
    error &&
    [404, 409].includes(error.status)
  ) {
    return (
      <Alert>
        <AppLink
          className="text-link"
          href={
            hrefOf("sales-record") +
            "?" +
            new URLSearchParams({
              kind: "order",
              id,
              ...(resume && { [salesOrdersResume]: "1" }),
            })
          }
        >
          {L("Direktverkauf öffnen", "Open direct sale")}
        </AppLink>
      </Alert>
    );
  }
  const denied = !canWrite || (error && [401, 403, 404].includes(error.status));
  if (denied) {
    return (
      <Alert>
        {L(
          "Dieser Auftragsentwurf ist für dich nicht bearbeitbar.",
          "You cannot edit this order draft.",
        )}
      </Alert>
    );
  }
  if (error) {
    return (
      <Alert kind="error">
        <p>
          {L(
            "Der Auftragsentwurf konnte nicht geladen werden.",
            "The order draft could not be loaded.",
          )}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            context.refresh();
            record.refresh();
            initialCustomer.refresh();
          }}
        >
          {L("Erneut versuchen", "Try again")}
        </Button>
      </Alert>
    );
  }
  return (
    <Loading
      label={L("Auftragsentwurf wird geladen …", "Loading order draft…")}
    />
  );
}

function OrderDraftEditor({
  workKey,
  workId,
  directSale,
  base,
  canWrite,
  initialRecord,
  initialCustomer,
  currencyDecimals,
  catalog,
  resume,
  quick,
  navigationActions,
  onClose,
  onReleased,
}: {
  workKey: string;
  workId?: string;
  directSale: boolean;
  base: string;
  canWrite: boolean;
  initialRecord: SalesOrderDraftView | null;
  initialCustomer?: SalesCustomerChoice;
  currencyDecimals: OfferContext["settings"]["currencyDecimals"];
  catalog: SalesLineCatalogResource;
  resume: boolean;
  quick: boolean;
  navigationActions?: ReactNode;
  onClose?: (orderId?: string) => void;
  onReleased?: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf, features } = useShell();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const query = search.toString();
  const visit = search.get(salesOrdersVisit);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const work = useSalesWork();
  const [saved, setSaved] = useWorkDraft(workKey, "saved", initialRecord);
  const [baseline, setBaseline] = useWorkDraft(workKey, "baseline", () => {
    const header = formValues(initialRecord);
    return initialRecord || !initialCustomer?.customerId
      ? header
      : { ...header, customerId: initialCustomer.customerId };
  });
  const [values, setValues] = useWorkDraft(workKey, "values", baseline);
  const customerHeaderFields = Object.keys(draftCustomerValues()) as DraftCustomerField[];
  const [heldCustomerFields, setHeldCustomerFields] = useWorkDraft<DraftCustomerField[]>(
    workKey, "heldCustomerFields", initialRecord ? customerHeaderFields : [],
  );
  const [defaultsAppliedFor, setDefaultsAppliedFor] = useWorkDraft(
    workKey, "defaultsAppliedFor", initialRecord?.customerId ?? "",
  );
  const [applyCurrentDefaults, setApplyCurrentDefaults] = useState(false);
  const defaultsPath = canWrite && values.customerId && (
    values.customerId !== defaultsAppliedFor || applyCurrentDefaults
  ) ? `${base}/order-drafts/customer-defaults/${values.customerId}` : null;
  const defaults = useResource<SalesOrderDraftCustomerDefaults>(defaultsPath);
  const defaultsError = Boolean(defaultsPath && defaults.errorPath === defaultsPath);
  const defaultsLoading = Boolean(defaultsPath && !defaultsError);
  const [processKind, setProcessKind] = useWorkDraft<SalesProcessKind | "">(
    workKey,
    "processKind",
    "",
  );
  const processProfiles = useSalesProcessProfiles(
    canWrite && !saved && !directSale,
  );
  const processChoices = orderProcessChoices(
    processProfiles.data?.profiles ?? [],
    directSale,
  );
  const activeProcessKind =
    saved?.processProfile?.kind || processKind || processProfiles.data?.defaultKind;
  const releaseProfilePending = !saved && !directSale && !processKind &&
    !processProfiles.data && !processProfiles.error;
  const canReleaseDirectly =
    !directSale && (!activeProcessKind || activeProcessKind === "b2b");
  const [releaseDestination, setReleaseDestination] = useWorkDraft<ReleaseDestination>(
    workKey, "releaseDestination", "",
  );
  const reviewEnabled = features?.salesOrderReview === true && !directSale &&
    (!activeProcessKind || activeProcessKind === "b2b" || activeProcessKind === "prepayment") &&
    (!releaseDestination || releaseDestination === "delivery");
  const [checked, setChecked] = useState<OrderReviewView>();
  const [saving, setSaving] = useWorkDraft(workKey, "saving", false);
  const [conflict, setConflict] = useWorkDraft(workKey, "conflict", false);
  const [issue, setIssue] = useWorkDraft<Issue | undefined>(
    workKey,
    "issue",
    undefined,
  );
  const [selectedCustomer, setSelectedCustomer] =
    useWorkDraft<SalesCustomerChoice | null>(
      workKey,
      "customerSelection",
      initialCustomer ?? null,
    );
  const customerChoice =
    values.customerId && selectedCustomer?.customerId === values.customerId
      ? selectedCustomer
      : saved?.customerId === values.customerId
        ? { name: saved.customerName, formattedNumber: null, number: null }
        : undefined;
  const [notice, setNotice] = useWorkDraft(workKey, "notice", "");
  const heading = useRef<HTMLHeadingElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const [createId] = useWorkDraft(
    workKey,
    "requestId",
    () => workId ?? crypto.randomUUID(),
  );
  const registered = useRef(false);
  const mode = saved ? "edit" : "create";
  const terms = values.lines.map((line) => {
    const amounts = parsePositionTerms(line, currencyDecimals[values.currency]);
    return amounts && { ...amounts, ...positionQuoteReference(line) };
  });
  const [taxReady, setTaxReady] = useState(false);
  const shippingTaxPending = values.shippingMethodId &&
    (!taxReady || values.lines.some(({ taxEvidence }) => taxEvidence?.status === "missing"));
  const totalsInput = shippingTaxPending ? null :
    salesLineTotalsInput.safeParse({
      currency: values.currency,
      orderId: saved?.id,
      ...(values.shippingMethodId && {
        orderShipping: { methodId: values.shippingMethodId, taxContext: values.taxContext },
      }),
      lines: terms,
    }).data ?? null;
  const calculation = useSalesPositionQuote(base, totalsInput);
  const shippingNeedsSave = Boolean(saved && !saved.shippingAgreement && calculation.quote &&
    !sameValues(calculation.quote.shipping, saved.amounts.shipping));
  const dirty = !sameValues(values, baseline) || shippingNeedsSave || (!saved && processKind !== "");
  const { owner: canOverridePrice } = useFinanceAccess();
  const pricingHeader = { customerId: values.customerId, currency: values.currency };
  const prices = useOrderDraftPrices({
    base,
    header: pricingHeader,
    lines: values.lines,
    enabled: canWrite && !saving && !conflict && !defaultsLoading,
    apply: (resolved) => {
      setValues((current) => ({
        ...current,
        lines: current.lines.map((line) => {
          const selection = resolved.get(line.id);
          return selection && orderDraftPriceKey(current, line) === selection.key && needsOrderPrice(current, line)
            ? applyOrderPrice(line, selection)
            : line;
        }),
      }));
    },
  });

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (!defaultsPath || defaults.path !== defaultsPath || defaults.loading || !defaults.data) return;
    const proposed = defaults.data;
    const customer = values.customerId;
    setValues((current) => current.customerId === customer
      ? applyDraftCustomerDefaults(current, proposed, heldCustomerFields,
          current.lines.some(hasManualOrderPrice), applyCurrentDefaults)
      : current);
    if (!saved && !applyCurrentDefaults && baseline.customerId === customer) {
      setBaseline((current) => applyDraftCustomerDefaults(current, proposed, [], false, false));
    }
    if (applyCurrentDefaults) setNotice(L("Aktuelle Kundenvorgaben übernommen.", "Current customer defaults applied."));
    setDefaultsAppliedFor(customer);
    setApplyCurrentDefaults(false);
  }, [defaultsPath, defaults.path, defaults.loading, defaults.data, values.customerId,
    heldCustomerFields, applyCurrentDefaults, saved, baseline.customerId, locale,
    setValues, setBaseline, setNotice, setDefaultsAppliedFor]);
  const tabTitle =
    saved?.draftReference ??
    saved?.reference ??
    newOrderDraftTitle(locale, directSale);
  const ordersHref = orderListResumeHref(hrefOf("sales-orders"), visit);
  const quickHref = saved
    ? hrefOf("sales-orders") +
      "?" +
      new URLSearchParams({
        quickDraft: saved.id,
        [salesOrdersResume]: "1",
        ...(visit && { [salesOrdersVisit]: visit }),
      })
    : undefined;
  const tabHref = orderDraftHref(
    hrefOf("sales-record"),
    saved ? "edit" : "create",
    saved?.id,
    resume,
    saved ? undefined : workId,
    directSale,
    visit,
  );
  useEffect(() => {
    if (
      !canWrite ||
      (registered.current && !work.tabs().some((tab) => tab.key === workKey))
    )
      return;
    registered.current = true;
    work.remember({
      key: workKey,
      title: tabTitle,
      href: tabHref,
      dirty,
      saving,
    });
  }, [work, workKey, tabTitle, tabHref, canWrite, dirty, saving]);

  function change(patch: Partial<DraftState>) {
    setValues((current) => ({ ...current, ...patch }));
    if (!conflict) setIssue(undefined);
    setNotice("");
  }

  function changeCustomerField<K extends DraftCustomerField>(key: K, value: DraftCustomerValues[K]) {
    setHeldCustomerFields((current) => current.includes(key) ? current : [...current, key]);
    change({ [key]: value });
  }

  function selectDraftCustomer(customer: SalesCustomerChoice | null) {
    setSelectedCustomer(customer);
    const customerId = customer?.customerId ?? "";
    if (customerId === values.customerId) return;
    setApplyCurrentDefaults(false);
    setDefaultsAppliedFor("");
    setValues((current) => applyDraftCustomerDefaults(
      { ...current, customerId }, { terms: {} }, heldCustomerFields,
      current.lines.some(hasManualOrderPrice), false,
    ));
    if (!conflict) setIssue(undefined);
    setNotice("");
  }

  function requestCustomerDefaults() {
    if (defaultsError) defaults.refresh();
    setApplyCurrentDefaults(true);
  }

  function showIssue(next: Issue) {
    setNotice("");
    setIssue(next);
    requestAnimationFrame(() => {
      if (!next.componentId && !next.fieldId) summary.current?.focus();
    });
  }

  function accept(record: SalesOrderDraftView) {
    setSaved(record);
    setProcessKind("");
    setReleaseDestination("");
    const next = formValues(record);
    setBaseline(next);
    setValues(next);
    setHeldCustomerFields(customerHeaderFields);
    setDefaultsAppliedFor(record.customerId);
    setApplyCurrentDefaults(false);
    setConflict(false);
    setIssue(undefined);
  }

  async function save(): Promise<SalesOrderDraftView | null>;
  async function save(intent: "release"): Promise<{ id: string } | null>;
  async function save(intent?: "release") {
    if (!canWrite || work.read(workKey, "saving", false) || conflict || defaultsLoading || prices.pending)
      return null;
    if (intent === "release" && (!canReleaseDirectly || releaseProfilePending)) return null;
    if (!taxReady) {
      showIssue({ message: L("Für diesen Beleg konnte die Umsatzsteuer noch nicht ermittelt werden.",
        "VAT has not yet been determined for this document.") });
      return null;
    }
    const result = draftInput(
      createId,
      values,
      directSale,
      !saved ? processKind : undefined,
    );
    if (!result.success) {
      showIssue(draftValidationIssue(result.error.issues[0]?.path ?? [], L));
      return null;
    }
    const changedPrice = values.lines.findIndex((line) =>
      automaticOrderPrice(line) && line.priceKey !== orderDraftPriceKey(values, line),
    );
    if (changedPrice !== -1) {
      showIssue({
        message: L(`Prüfe den Preis für Position ${changedPrice + 1} erneut.`,
          `Review the price on line ${changedPrice + 1} again.`),
        componentId: salesOrderDraftLineEditorId,
        controlId: draftLineInputId(changedPrice, "unitNet"),
      });
      return null;
    }
    const input = result.data;
    const decimals = currencyDecimals[input.currency];
    if (decimals === undefined) {
      showIssue(draftValidationIssue(["currency"], L));
      return null;
    }
    const invalidPrice = terms.findIndex((line) => line === null);
    if (invalidPrice !== -1) {
      showIssue({
        message: L(
          `Gib für Position ${invalidPrice + 1} einen positiven Nettostückpreis ein.`,
          `Enter a positive net unit price on line ${invalidPrice + 1}.`,
        ),
        componentId: salesOrderDraftLineEditorId,
        controlId: draftLineInputId(invalidPrice, "unitNet"),
      });
      return null;
    }
    setSaving(true);
    setIssue(undefined);
    setNotice("");
    try {
      const endpoint = `${base}/order-drafts`;
      const update = saved ? changes(input, saved, values) : null;
      if (intent === "release") {
        const content = {
          ...(releaseDestination && { destinationKind: releaseDestination }),
          ...(saved && update
            ? { draftId: saved.id, patch: update }
            : { draft: input }),
        };
        const fingerprint = JSON.stringify(content);
        const previous = work.read<{
          fingerprint: string;
          requestId: string;
        } | null>(workKey, "releaseAttempt", null);
        const requestId = previous?.fingerprint === fingerprint
          ? previous.requestId
          : crypto.randomUUID();
        work.write(workKey, "releaseAttempt", { fingerprint, requestId }, null);
        return await post<{ id: string }>(`${endpoint}/save-and-release`, {
          ...content,
          requestId,
        });
      }
      const response =
        saved && update
          ? Object.keys(update).length === 1 && !shippingNeedsSave
            ? saved
            : await patch<SalesOrderDraftView>(
                `${endpoint}/${saved.id}`,
                update,
              )
          : await post<SalesOrderDraftView>(endpoint, input);
      accept(response);
      setNotice(L("Entwurf gespeichert.", "Draft saved."));
      return response;
    } catch (error) {
      const lineError =
        error instanceof ApiError &&
        (taxDocumentMessage(error.code, L) || salesUnitError(error.code, locale) ||
          saleStockReferenceErrors[error.code]?.[locale === "de" ? 0 : 1]);
      if (lineError) {
        showIssue({
          message: lineError,
          componentId: salesOrderDraftLineEditorId,
        });
      } else if (
        error instanceof ApiError &&
        error.code === "SALES_ORDER_DRAFT_CONFLICT"
      ) {
        setConflict(true);
        showIssue({
          message: L(
            "Der Auftragsentwurf wurde inzwischen geändert. Deine Eingaben sind weiterhin vorhanden.",
            "The order draft changed in the meantime. Your edits are still here.",
          ),
        });
      } else if (error instanceof ApiError && error.code.startsWith("ORDER_PRICE_")) {
        const message = error.code === "ORDER_PRICE_OVERRIDE_FORBIDDEN"
          ? L("Eine manuelle Abweichung vom Verkaufspreis braucht die Freigabe eines Verkaufsverantwortlichen.",
              "A Sales owner must approve a manual override of the managed price.")
          : error.code === "ORDER_PRICE_OVERRIDE_REASON_REQUIRED"
            ? L("Gib einen Grund für die Preisabweichung ein.", "Enter a reason for the price override.")
            : L("Prüfe den aktuellen Verkaufspreis in den Positionsdetails und übernimm ihn erneut.",
                "Review and apply the current Sales price in the line details.");
        showIssue({ message, componentId: salesOrderDraftLineEditorId });
      } else if (
        error instanceof ApiError &&
        error.code === "PRICE_DISCOUNT_INVALID"
      ) {
        showIssue({
          message: L(
            "Senke den Rabatt. Der rabattierte Nettostückpreis muss größer als null bleiben.",
            "Reduce the discount. The discounted net unit price must remain positive.",
          ),
          componentId: salesOrderDraftLineEditorId,
        });
      } else if (
        error instanceof ApiError &&
        error.code.startsWith("SALES_PROCESS_")
      ) {
        showIssue({
          message: L(
            "Das Prozessprofil passt nicht zu den Positionen oder ist in diesem Projekt nicht verfügbar.",
            "The process profile is not available for these lines or in this project.",
          ),
        });
      } else if (intent === "release") {
        showIssue(releaseIssue(error, saved, L));
      } else {
        const denied =
          error instanceof ApiError && [401, 403, 404].includes(error.status);
        showIssue({
          message: denied
            ? L(
                "Der Auftrag kann mit deinen aktuellen Rechten nicht gespeichert werden. Deine Eingaben sind weiterhin vorhanden.",
                "Your current access cannot save this order. Your edits are still here.",
              )
            : L(
                "Der Entwurf konnte nicht gespeichert werden. Deine Eingaben sind weiterhin vorhanden.",
                "The draft could not be saved. Your edits are still here.",
              ),
        });
      }
      return null;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() =>
    canWrite
      ? work.attachSave(workKey, async () => Boolean(await save()))
      : undefined,
  );
  useEffect(() => {
    if (
      initialRecord &&
      saved &&
      initialRecord.version > saved.version &&
      !dirty &&
      !saving &&
      !conflict
    )
      accept(initialRecord);
  });

  function discard() {
    setValues(baseline);
    setHeldCustomerFields(saved ? customerHeaderFields : []);
    setDefaultsAppliedFor(baseline.customerId);
    setApplyCurrentDefaults(false);
    setProcessKind("");
    setReleaseDestination("");
    if (!conflict) setIssue(undefined);
    setNotice("");
  }

  const unavailable = L(
    "Dieser Auftragsentwurf ist für dich nicht bearbeitbar.",
    "You cannot edit this order draft.",
  );
  const transition = useRecordTransition({
    dirty,
    saving,
    save: async () => Boolean(await save()),
    discard,
    locale,
    preserveDraftOnHref: quick ? tabHref : quickHref,
    preserveDraftOnAuxiliaryPath: quick ? hrefOf("sales-record") : undefined,
    saveBlockReason: !canWrite
      ? unavailable
      : conflict
        ? L(
            "Für diesen Entwurf gibt es inzwischen eine neuere Fassung.",
            "A newer version of this draft is available.",
          )
        : undefined,
  });

  async function reload() {
    if (!saved || work.read(workKey, "saving", false) || !canWrite) return;
    setSaving(true);
    try {
      accept(
        await api<SalesOrderDraftView>(`${base}/order-drafts/${saved.id}`),
      );
      setNotice(L("Aktuelle Entwurfsfassung geladen.", "Latest draft loaded."));
    } catch {
      showIssue({
        message: L(
          "Die aktuelle Entwurfsfassung konnte nicht geladen werden.",
          "The latest draft could not be loaded.",
        ),
      });
    } finally {
      setSaving(false);
    }
  }

  const { studio, view, layout, access, navigation, integrated, hasTermsPlacement } =
    useOrderEntryLayout(quick, mode, canWrite);

  if (!canWrite) {
    return (
      <>
        <Alert>{unavailable}</Alert>
        {transition.dialog}
      </>
    );
  }
  function closeDraft(orderId?: string) {
    work.close(workKey);
    if (onClose) onClose(orderId);
    else router.push(ordersHref);
  }

  async function submit(action: string) {
    const currentHref = () => window.location.pathname + window.location.search;
    const origin = currentHref();
    if (action === "release") {
      const result = await save("release");
      if (!result) return;
      if (onClose && currentHref() === origin) {
        closeDraft(result.id);
        return;
      }
      work.close(workKey);
      if (currentHref() !== origin) return;
      const params = new URLSearchParams(query);
      params.set("kind", "order");
      params.set("id", result.id);
      params.delete("mode");
      params.delete("work");
      params.delete("customer");
      const href = `${hrefOf("sales-record")}?${params}`;
      onReleased?.();
      if (href !== origin) router.replace(href, { scroll: false });
      return;
    }
    if (action === "review" && (!reviewEnabled || work.read(workKey, "saving", false))) return;
    const result = action === "review" && saved && !dirty ? saved : await save();
    if (!result || currentHref() !== origin) return;
    if (action === "review") {
      setSaving(true);
      try {
        setChecked(await post<OrderReviewView>(`${orderReviewPath(project.id)}/submit`, {
          orderId: result.id,
          expectedVersion: result.version,
        }));
        setNotice(L("Auftrag zur Prüfung eingereicht.", "Order submitted for review."));
      } catch (error) {
        showIssue({ message: orderReviewError(error, L) });
        return;
      } finally {
        setSaving(false);
      }
    }
    if (action === "close") {
      closeDraft(result.id);
      return;
    }
    if (!saved) {
      const href = orderDraftHref(
        hrefOf("sales-record"),
        "edit",
        result.id,
        resume,
        undefined,
        directSale,
        visit,
      );
      const savedKey = `order:${result.id}`;
      work.close(workKey);
      work.write(
        savedKey,
        "notice",
        action === "review"
          ? L("Auftrag zur Prüfung eingereicht.", "Order submitted for review.")
          : L("Entwurf gespeichert.", "Draft saved."),
        "",
      );
      work.remember({
        key: savedKey,
        title: result.draftReference ?? result.reference,
        href,
      });
      router.replace(href, { scroll: false });
    }
  }

  const title = tabTitle;
  const headerCustomer = integrated && values.customerId
    ? customerChoice?.name ?? saved?.customerName
    : quick ? saved?.customerName : undefined;
  const customerId = draftFieldInputId("customerId");
  const shippingCountry = typeof values.shippingAddress === "object"
    ? values.shippingAddress?.countryCode || values.address.countryCode
    : values.address.countryCode;
  const taxDestinationKind =
    directSale || processKind === "direct_sale"
      ? "pickup"
      : canReleaseDirectly ? releaseDestination || undefined : undefined;
  const taxDestinationCountry =
    canReleaseDirectly && (releaseDestination === "pickup" || releaseDestination === "service")
      ? values.address.countryCode
      : shippingCountry;
  const freight = values.freight ?? { packages: "", amount: "", basis: "net", reason: "" } as const;
  const changeFreight = (field: Partial<NonNullable<DraftCustomerValues["freight"]>>) =>
    changeCustomerField("freight", { ...freight, ...field });
  const customerTerms = (
    <>
    {!directSale && (
      <OrderEntryReferences
        yourReference={values.yourReference}
        customerPurchaseOrderNumber={values.customerPurchaseOrderNumber}
        disabled={saving}
        change={(field, value) => change({ [field]: value })}
        L={L}
      />
    )}
    {canReleaseDirectly && (
      <label className={styles.field} htmlFor={draftFieldInputId("releaseDestination")}>
        {L("Erfüllungsart bei Freigabe", "Fulfillment on release")}
        <select
          id={draftFieldInputId("releaseDestination")}
          className="input"
          value={releaseDestination}
          aria-invalid={issue?.controlId === draftFieldInputId("releaseDestination") || undefined}
          disabled={saving}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (value !== "" && value !== "delivery" && value !== "pickup" && value !== "service") return;
            setReleaseDestination(value);
            if (!conflict) setIssue(undefined);
            setNotice("");
          }}
        >
          <option value="">{L("Automatisch", "Automatic")}</option>
          <option value="delivery">{L("Lieferung", "Delivery")}</option>
          <option value="pickup">{L("Abholung", "Pickup")}</option>
          <option value="service">{L("Dienstleistung", "Service")}</option>
        </select>
      </label>
    )}
    <ShippingMethodChoice
      projectId={project.id}
      method={saved?.terms?.deliveryDetails?.shippingMethod}
      value={values.shippingMethodId ?? ""}
      onChange={(id) => changeCustomerField("shippingMethodId", id)}
      disabled={saving}
      L={L}
    />
    {values.shippingMethodId && (
      <>
        <label className={styles.field} htmlFor="draft-freight-packages">
          {L("Bestätigte Paketanzahl", "Confirmed parcel count")}
          <input className="input" id="draft-freight-packages" type="number" min={1} max={500}
            disabled={saving} value={freight.packages}
            onChange={(event) => changeFreight({ packages: event.currentTarget.value })} />
        </label>
        <label className={styles.field} htmlFor="draft-freight-amount">
          {L("Vereinbarte Versandkosten", "Agreed shipping charge")} ({values.currency})
          <input className="input" id="draft-freight-amount" inputMode="decimal" disabled={saving || !canOverridePrice} value={freight.amount}
            onChange={(event) => changeFreight({ amount: event.currentTarget.value })} />
        </label>
        {freight.amount && (
          <>
            <label className={styles.field} htmlFor="draft-freight-basis">
              {L("Preisbasis", "Price basis")}
              <select className="input" id="draft-freight-basis" disabled={saving || !canOverridePrice} value={freight.basis}
                onChange={(event) => changeFreight({ basis: event.currentTarget.value === "gross" ? "gross" : "net" })}>
                <option value="net">{L("Netto", "Net")}</option>
                <option value="gross">{L("Brutto", "Gross")}</option>
              </select>
            </label>
            <label className={styles.field} htmlFor="draft-freight-reason">
              {L("Grund für die Preisvereinbarung", "Reason for the agreed charge")}
              <input className="input" id="draft-freight-reason" maxLength={500} disabled={saving || !canOverridePrice} value={freight.reason}
                onChange={(event) => changeFreight({ reason: event.currentTarget.value })} />
            </label>
          </>
        )}
        {saved?.shippingAgreement && (
          <p role="status">
            {saved.amounts.shipping
              ? L(
                `Gespeicherte Versandkosten brutto ${saved.amounts.shipping.gross} ${saved.currency}`,
                `Saved shipping charge incl. tax ${saved.amounts.shipping.gross} ${saved.currency}`,
              )
              : L("Die Versandkosten müssen geprüft werden.", "Shipping charges require review.")}
          </p>
        )}
      </>
    )}
    <OrderDraftCommercialTerms
      projectId={project.id}
      languages={project.contentLanguages ?? [project.language]}
      values={values}
      disabled={saving}
      inlinePayment={integrated || undefined}
      invalidId={issue?.controlId}
      customerSelected={Boolean(values.customerId)}
      defaultsLoading={defaultsLoading}
      defaultsError={defaultsError}
      applyDefaults={requestCustomerDefaults}
      change={changeCustomerField}
      L={L}
    />
    <DocumentTaxFields
      base={base}
      shippingMethodId={values.shippingMethodId}
      value={values.taxContext}
      destination={taxDestinationCountry ? {
        country: taxDestinationCountry.toUpperCase(),
        kind: taxDestinationKind,
      } : undefined}
      reference={values.customerId ? { customerId: values.customerId } : undefined}
      lines={values.lines.map((line) => previewTaxPosition({
        ...line, taxBasisPoints: parsePositionBasisPoints(line.taxRate),
      }))}
      disabled={!canWrite}
      L={L}
      onReadiness={setTaxReady}
      onChange={(taxContext) => {
        if (!sameValues(taxContext, values.taxContext)) change({ taxContext });
      }}
      onApply={(lines) => {
        const byId = new Map(lines.map((line) => [line.id, line]));
        setValues((current) => ({
          ...current,
          lines: current.lines.map((line) => {
            const tax = byId.get(line.id);
            return tax?.taxEvidence
              ? { ...line, ...(tax.taxEvidence.status !== "missing" && { taxRate: String(tax.taxBasisPoints / 100) }), taxEvidence: tax.taxEvidence }
              : line;
          }),
        }));
        if (!conflict) setIssue(undefined);
        setNotice("");
      }}
    />
    </>
  );
  const runtime = (
    <OrderEntryFields
      {...access}
      layout={layout}
      locale={locale}
      navigation={navigation}
      errorFieldId={issue?.fieldId}
      errorComponentId={issue?.componentId}
      errorFocusId={issue?.controlId}
      canWrite={(field) => canWrite && field.writePermission === "sales.write"}
      invalidId={issue?.controlId}
      integrated={integrated}
      disabled={saving}
      currency={values.currency}
      promisedDeliveryOn={values.promisedDeliveryOn}
      onCurrencyChange={(currency) => changeCustomerField("currency", currency)}
      onPromisedDeliveryChange={(promisedDeliveryOn) => change({ promisedDeliveryOn })}
      customer={(label, editable, help) => (
        <SalesCustomerPicker
          base={editable ? base : null}
          id={customerId}
          label={label}
          selected={customerChoice}
          help={help}
          disabled={saving || !editable}
          invalid={issue?.controlId === customerId}
          onSelect={selectDraftCustomer}
          L={L}
        />
      )}
      addresses={
        <OrderDraftCustomerAddresses
          address={values.address}
          shipping={values.shippingAddress}
          compact={integrated}
          invalidId={issue?.controlId}
          disabled={saving}
          L={L}
          changeBilling={(address) => changeCustomerField("address", address)}
          changeShipping={(address) => changeCustomerField("shippingAddress", address)}
        />
      }
      terms={customerTerms}
      positions={
        <>
          <SalesPositionQuantityError
            code={calculation.current?.errorCode}
            locale={locale}
          />
          <OrderDraftLines
            base={base}
            pricingHeader={pricingHeader}
            prices={prices}
            canOverride={canOverridePrice}
            decimals={currencyDecimals[values.currency]}
            quote={calculation.quote}
            totals={
              <SalesPositionTotals
                calculation={calculation}
                locale={locale}
                compact
                primary={integrated}
              />
            }
            locale={locale}
            lines={values.lines}
            catalog={catalog}
            invalidId={issue?.controlId}
            disabled={saving}
            L={L}
            directSale={directSale}
            onChange={(lines) => change({ lines })}
          />
        </>
      }
      totals={<SalesPositionTotals calculation={calculation} locale={locale} />}
    />
  );
  const hasProcessOptions =
    (!saved && processChoices.length > 0) ||
    Boolean(saved?.processProfile || saved?.discountApproval);
  const processOptions = (
    <>
      {!saved && processChoices.length > 0 && (
        <OrderProcessSelection
          choices={processChoices}
          value={processKind}
          automatic
          disabled={saving}
          onChange={(kind) => {
            setProcessKind(kind);
            if (!conflict) setIssue(undefined);
            setNotice("");
          }}
        />
      )}
      {saved?.processProfile && (
        <div className="work-stack min-w-0">
          <OrderProcessStatus profile={saved.processProfile} locale={locale} />
          <div className="work-inline">
            <OrderProcessActions
              profile={saved.processProfile}
              orderId={saved.id}
              expectedVersion={saved.version}
              directSale={directSale}
              disabled={dirty || saving || conflict}
              onChanged={() => void reload()}
            />
            {saved.processProfile.canChange && dirty && (
              <span className="muted text-sm">
                {L(
                  "Speichere oder verwirf deine Änderungen vor dem Profilwechsel.",
                  "Save or discard your edits before changing profiles.",
                )}
              </span>
            )}
          </div>
        </div>
      )}
      {saved?.discountApproval && (
        <div className="work-stack min-w-0">
          <DiscountApprovalStatus
            approval={saved.discountApproval}
            locale={locale}
          />
          <DiscountApprovalControls
            approval={saved.discountApproval}
            disabled={dirty || saving || conflict}
            onRequested={() => void reload()}
            onRefresh={() => void reload()}
          />
        </div>
      )}
    </>
  );
  const releaseAction = !canReleaseDirectly && saved && !dirty && !saving && !conflict && (
    <Button asChild size="sm" variant="outline">
      <AppLink
        href={
          hrefOf("sales-record") +
          "?" +
          new URLSearchParams({
            kind: "order",
            id: saved.id,
            ...(!directSale && { mode: "review" }),
            ...(resume && { [salesOrdersResume]: "1" }),
            ...(visit && { [salesOrdersVisit]: visit }),
          })
        }
      >
        {directSale
          ? L("Direktverkauf öffnen", "Open direct sale")
          : L("Freigabe prüfen", "Review release")}
      </AppLink>
    </Button>
  );
  const secondaryTools = (
    <div className={styles.secondaryTools}>
      <Button
        type="button"
        variant="outline"
        disabled={!dirty || saving}
        onClick={discard}
      >
        {L("Änderungen verwerfen", "Discard changes")}
      </Button>
      {!integrated && releaseAction}
      {canReleaseDirectly && saved && (!quick || onClose) && (
        <Button
          type="submit"
          value="close"
          variant="outline"
          disabled={saving || defaultsLoading || prices.pending || !taxReady || conflict}
        >
          {L("Speichern & schließen", "Save & close")}
        </Button>
      )}
      {saved && (
        <OrderTechnicalDetails id={saved.id} reference={saved.reference} />
      )}
      {quick && saved && (
        <Button asChild size="sm" variant="outline">
          <AppLink href={tabHref}>
            <ExternalLink size={16} aria-hidden="true" />
            {L("Vollansicht bearbeiten", "Open full editor")}
          </AppLink>
        </Button>
      )}
      {!quick && quickHref && (
        <Button asChild size="sm" variant="outline">
          <AppLink href={quickHref}>
            {L("Schnellbearbeitung öffnen", "Open quick editor")}
          </AppLink>
        </Button>
      )}
      <ErpStudioLayoutTools
        projectId={project.id}
        locale={locale}
        viewKey={view.key}
        returnTo={query ? `${pathname}?${query}` : pathname}
        active={studio.active}
      />
      {!quick && studio.active && (
        <StudioProfilePicker projectId={project.id} locale={locale} />
      )}
      {quick && <MasterDetailControls />}
    </div>
  );
  return (
    <>
    <form
      className={integrated ? styles.integrated : "work-stack min-w-0"}
      data-testid="sales-order-draft"
      data-sales-draft-layout={quick ? "quick" : "detail"}
      data-order-layout={
        integrated ? "integrated" : quick ? "quick" : "published"
      }
      noValidate
      aria-label={
        directSale
          ? L("Direktverkaufsentwurf", "Direct sale draft")
          : L("Auftragsentwurf", "Order draft")
      }
      onKeyDown={(event) => {
        if (!directSale)
          handleSalesDraftSaveShortcut(event, event.currentTarget, saveButton.current);
      }}
      onSubmit={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (event.currentTarget.querySelector("dialog[open]")) return;
        const button = (event.nativeEvent as SubmitEvent).submitter;
        void submit(button instanceof HTMLButtonElement ? button.value : "");
      }}
    >
      <OrderEntryHeader
        title={title}
        heading={heading}
        primary={integrated}
        integrated={integrated}
        quick={quick}
        directSale={directSale}
        navigation={navigationActions}
        L={L}
        identity={
          <>
            <Badge>{L("Entwurf", "Draft")}</Badge>
            {directSale && <Badge>{L("Direktverkauf", "Direct sale")}</Badge>}
            {(integrated || quick) && headerCustomer && (
              <span className={styles.draftCustomerName}>{headerCustomer}</span>
            )}
          </>
        }
        actions={
          <>
            <Button
              ref={saveButton}
              type="submit"
              aria-keyshortcuts={directSale ? undefined : salesDraftSaveKeys}
              variant={canReleaseDirectly ? "outline" : undefined}
              disabled={saving || defaultsLoading || prices.pending || !taxReady || conflict || Boolean(saved && !dirty)}
            >
              <Save size={16} aria-hidden="true" />
              {canReleaseDirectly
                ? L("Als Entwurf speichern", "Save draft")
                : L("Entwurf speichern", "Save draft")}
            </Button>
            {canReleaseDirectly && (
              <Button
                type="submit"
                value="release"
                disabled={saving || defaultsLoading || prices.pending || !taxReady || conflict || releaseProfilePending}
              >
                {L("Speichern & freigeben", "Save & release")}
              </Button>
            )}
            {reviewEnabled && checked?.status !== "released" && (
              <Button
                type="submit"
                value="review"
                variant="outline"
                disabled={saving || defaultsLoading || prices.pending || !taxReady || conflict || releaseProfilePending}
              >
                {L("Zur Prüfung einreichen", "Submit for review")}
              </Button>
            )}
            {saved && (
              <WorkflowStartAction
                canWrite={
                  canWrite && !directSale && !dirty && !saving && !conflict
                }
                orders={[{ id: saved.id, label: saved.reference ?? undefined }]}
              />
            )}
            {(!quick || onClose) && (
              <>
                {!canReleaseDirectly && (
                  <Button
                    type="submit"
                    value="close"
                    variant="outline"
                    disabled={saving || defaultsLoading || prices.pending || !taxReady || conflict}
                  >
                    {L("Speichern & schließen", "Save & close")}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => transition.run(() => closeDraft(saved?.id))}
                >
                  {L("Abbrechen", "Cancel")}
                </Button>
              </>
            )}
          </>
        }
        secondary={
          <>
          {integrated && releaseAction}
          {integrated ? (
            <details
              data-disclosure-style="custom"
              className={styles.draftActionMenu}
              onKeyDown={(event) => {
                if (
                  event.key !== "Escape" ||
                  event.defaultPrevented ||
                  (event.target instanceof Element && event.target.closest("dialog"))
                ) return;
                event.stopPropagation();
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }}
            >
              <summary
                role="button"
                aria-label={L("Weitere Aktionen", "More actions")}
              >
                <Ellipsis aria-hidden="true" size={18} />
                <span>{L("Weitere Aktionen", "More actions")}</span>
              </summary>
              {secondaryTools}
            </details>
          ) : secondaryTools}
          </>
        }
      />
      {!integrated && processOptions}
      {(issue || conflict) && (
        <div ref={summary} tabIndex={-1}>
          {issue && <Alert kind="error">{issue.message}</Alert>}
          {conflict && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => transition.run(() => void reload())}
            >
              {L("Aktuelle Fassung laden", "Load latest version")}
            </Button>
          )}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {reviewEnabled && saved && (
        <DraftReviewSummary key={saved.id} orderId={saved.id} orderVersion={saved.version}
          checked={checked?.orderId === saved.id ? checked : undefined} />
      )}
      <OrderEntryWorkspace
        integrated={integrated}
        navigation={quick ? undefined : navigation.rail}
        process={hasProcessOptions ? {
          title: L("Verkaufsprozess und Freigabeoptionen", "Sales process and release options"),
          content: processOptions,
        } : undefined}
        L={L}
      >
        {runtime}
      </OrderEntryWorkspace>
      {!hasTermsPlacement && customerTerms}
      {transition.dialog}
    </form>
    {reviewEnabled && saved && (
      <div className="mt-ods-16"><OrderReviewHold kind="order" id={saved.id} /></div>
    )}
    </>
  );
}
