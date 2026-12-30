"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Badge, Button, Input } from "@/components/ui/primitives";
import { ApiError, api, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { useModuleAccess } from "@/platform/ui/module-access";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";
import { salesOrderDraftLine } from "../../../../../packages/schemas/src/sales-order-draft";
import { salesCurrencies } from "../../../../../packages/schemas/src/sales-line";
import {
  salesOrderRevisionSaveInput,
  type SalesOrderRevisionSaveInput,
  type SalesOrderFreightRevisionPreview,
} from "../../../../../packages/schemas/src/sales-order-revision";
import type { SalesPickLockView } from "../../../../../packages/schemas/src/sales-pick-list";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { financePath } from "./api";
import { FreightFields, FreightReadout } from "./freight-fields";
import { freightTerms, freightValues, type FreightValues } from "./freight-values";
import { ShippingMethodChoice } from "./delivery-details";
import { taxDocumentMessage } from "./document-tax-fields";
import {
  draftAddressValues,
  serializeDraftAddress,
  type DraftCustomerValues,
} from "./order-draft-customer";
import {
  OrderDraftCommercialTerms,
  OrderDraftCustomerAddresses,
} from "./order-draft-commercial";
import { OrderDraftLines, type DraftLineFields } from "./order-draft-fields";
import {
  applyOrderPrice,
  orderDraftPriceKey,
  useOrderDraftPrices,
  type DraftPriceSelection,
} from "./order-draft-price";
import styles from "./order-draft.module.css";
import positionStyles from "./sales-position-editor.module.css";
import {
  draftFieldInputId,
  OrderEntryFields,
  OrderEntryHeader,
  OrderEntryReferences,
  OrderEntryWorkspace,
  useOrderEntryLayout,
} from "./order-entry-layout";
import { orderRecordReference } from "./order-reference";
import { OrderDraftPriceControl } from "./order-draft-price-control";
import { saleStockReferenceErrors } from "./offer-draft";
import { offerReference, type Localize } from "./offer-suggestions";
import { SalesCustomerPicker } from "./sales-customer-picker";
import {
  SalesPositionTerms,
  useSalesLineCatalog,
  type SalesPositionRowControls,
} from "./sales-position-editor";
import { SavedSalesPositionTotals } from "./sales-position-totals";
import {
  displaySalesQuantity,
  hasSalesQuantity,
  parsePositionBasisPoints,
  parsePositionQuantity,
} from "./sales-position-values";

type ExistingEdit = {
  quantity?: string;
  unitNet?: string;
  pricing?: DraftPriceSelection;
  remove?: boolean;
};

function newLineInput(line: DraftLineFields) {
  const pricing = line.selectedPrice;
  return salesOrderDraftLine.safeParse({
    id: line.id,
    ...offerReference(line.source),
    ...(line.location && { setLocation: line.location }),
    description: line.description,
    quantity: parsePositionQuantity(line.quantity),
    unit: line.unitCode ?? line.unit,
    unitCode: line.unitCode,
    unitNet: line.unitNet.trim().replace(",", "."),
    taxBasisPoints: parsePositionBasisPoints(line.taxRate),
    ...(pricing && {
      pricing: {
        fingerprint: pricing.quote.fingerprint,
        source: pricing.quote.source,
        overrideReason: pricing.overrideReason,
      },
      ...(pricing.quote.source === "manual" && { priceSource: "manual" }),
    }),
  });
}

function saveError(failure: unknown, L: Localize) {
  const code = failure instanceof ApiError ? failure.code : "";
  const stockError = saleStockReferenceErrors[code];
  if (stockError) return L(...stockError);
  const taxError = taxDocumentMessage(code, L);
  if (taxError) return taxError;
  switch (code) {
    case "ORDER_REVISION_FREIGHT_REASON_REQUIRED":
      return L("Begründe die Änderung der Versandkosten.", "Enter a reason for changing shipping charges.");
    case "SALES_SHIPPING_CHANGE_REQUIRES_CORRECTION":
      return L("Gebundene Versandkosten bleiben erhalten. Öffne den Belegverlauf für eine Korrektur.", "Bound shipping charges are preserved. Open document history to make a correction.");

    case "ORDER_PICK_HEADER_LOCKED":
      return L(
        "Die bestätigte Kommissionierung schützt Lieferanschrift und Versandart.",
        "Confirmed picking protects the delivery address and shipping method.",
      );
    case "ORDER_PICK_LINE_LOCKED":
      return L(
        "Die Änderung würde eine bestätigte Kommissioniermenge unterschreiten.",
        "This change would reduce a line below its confirmed pick quantity.",
      );
    case "ORDER_CHANGE_PRICE_DELIVERED":
    case "ORDER_REVISION_HISTORICAL_LINE":
      return L(
        "Diese Position ist an einen gebuchten Beleg gebunden. Prüfe den offenen Rest oder den Belegverlauf.",
        "This line is tied to a posted document. Check the remaining quantity or document history.",
      );
    case "ORDER_REVISION_NO_CHANGE":
      return L(
        "Der Auftrag enthält keine wirksame Änderung.",
        "The order has no effective changes.",
      );
    case "ORDER_VERSION_CONFLICT":
      return L(
        "Der Auftrag wurde zwischenzeitlich geändert. Lade die aktuelle Fassung, bevor du erneut speicherst.",
        "The order changed in the meantime. Reload it before saving again.",
      );
    case "ORDER_REVISION_BILLING_ADDRESS_REQUIRED":
      return L(
        "Für den Auftrag ist keine Rechnungsanschrift hinterlegt.",
        "The order has no recorded billing address.",
      );
    case "ORDER_REVISION_SHIPPING_ADDRESS_NOT_AVAILABLE":
      return L(
        "Für diese Erfüllungsart ist keine Lieferanschrift vorgesehen.",
        "This fulfillment type does not use a delivery address.",
      );
    case "ORDER_CHANGE_QUANTITY_COMMITTED":
      return L(
        "Die Menge muss bereits gebuchte Lieferungen oder Leistungen berücksichtigen.",
        "The quantity must account for posted deliveries or services.",
      );
    case "ORDER_REVISION_LINE_LIMIT":
      return L(
        "Der Auftrag hat die Höchstzahl der Positionen erreicht.",
        "This order has reached its line limit.",
      );
    case "SHIPPING_METHOD_UNAVAILABLE":
      return L(
        "Die ausgewählte Versandart ist nicht mehr verfügbar.",
        "The selected shipping method is no longer available.",
      );
    case "FORBIDDEN":
    case "MODULE_DISABLED":
    case "NOT_FOUND":
      return L(
        "Die Änderung erfordert Zugriff auf den Auftrag und gegebenenfalls auf das Lager.",
        "This change requires access to the order and, where applicable, Inventory.",
      );
    default:
      if (
        code.startsWith("ORDER_PRICE_") ||
        code === "SALES_DISCOUNT_APPROVAL_REQUIRED"
      ) {
        return L(
          "Prüfe für die geänderte Position die gültige Preisregel oder die erforderliche Rabattfreigabe.",
          "Review the price rule or required discount approval for the amended line.",
        );
      }
      return L(
        "Die Änderung konnte nicht gespeichert werden. Deine Eingaben sind weiterhin vorhanden.",
        "The change could not be saved. Your edits are still here.",
      );
  }
}

export function OrderDirectRevision({
  record,
  canWrite,
  quick,
  navigationActions,
  onClose,
  onUpdated,
}: {
  record: SalesRecord & { orderVersion: number };
  canWrite: boolean;
  quick: boolean;
  navigationActions?: ReactNode;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { project, locale } = useWorkspace();
  const sales = useModuleAccess("sales");
  const freightChanges = useShell().features?.salesFreightChanges === true;
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const base = `${financePath(project.id)}/sales`;
  const orderPath = `${base}/orders/${record.id}`;
  const pick = useResource<SalesPickLockView>(`${orderPath}/pick-list/active`);
  const activePick = pick.data?.active;
  const [expectedVersion, setExpectedVersion] = useState(record.orderVersion);
  const [edits, setEdits] = useState<Record<string, ExistingEdit>>({});
  const [added, setAdded] = useState<DraftLineFields[]>([]);
  const [shipping, setShipping] =
    useState<DraftCustomerValues["shippingAddress"]>();
  const [shippingMethod, setShippingMethod] = useState<string>();
  const [paymentMethod, setPaymentMethod] = useState<string>();
  const [paymentTerm, setPaymentTerm] = useState<string>();
  const [deliveryTerms, setDeliveryTerms] = useState<string>();
  const [reason, setReason] = useState("");
  const [freightEdit, setFreightEdit] = useState<FreightValues>();
  const [freightReview, setFreightReview] = useState<{ key: string; data: SalesOrderFreightRevisionPreview }>();
  const freightControlId = useId();
  const priorFreight = record.customerFreight?.agreement;
  const retainedFreight = freightValues({
    packageCount: priorFreight?.packageCount,
    ...(priorFreight?.source === "manual" && priorFreight.tax && {
      manualPrice: { ...priorFreight.tax.price, reason: priorFreight.reason ?? "" },
    }),
  });
  const freightBound = record.lines.some((line) => line.shippingCharge && (
    hasSalesQuantity(line.delivered) || hasSalesQuantity(line.performed)
  ));
  const selectedMethod = shippingMethod ?? record.deliveryDetails?.shippingMethod?.id;
  const freightInputs = JSON.stringify({ edits, added, shipping, shippingMethod, paymentMethod, paymentTerm, deliveryTerms, reason, freightEdit, expectedVersion });
  const reviewedFreight = freightReview?.key === freightInputs ? freightReview.data : undefined;
  const [saving, setSaving] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const errorSummary = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const previousAttempt = useRef<{ key: string; id: string } | null>(null);
  const hasChanges = Boolean(
    freightEdit || reviewedFreight ||
    Object.keys(edits).length ||
    added.length ||
    shipping !== undefined ||
    shippingMethod !== undefined ||
    paymentMethod !== undefined ||
    paymentTerm !== undefined ||
    deliveryTerms !== undefined,
  );
  const currency = salesCurrencies.safeParse(record.currency);
  const catalog = useSalesLineCatalog(null);
  const context = useResource<OfferContext>(
    canWrite ? `${base}/context?includeDirectory=false` : null,
  );
  const entry = useOrderEntryLayout(quick, "edit", canWrite);
  const pricingHeader = {
    customerId: record.orderCustomerId ?? "",
    currency: currency.data ?? ("EUR" as const),
  };
  const prices = useOrderDraftPrices({
    base,
    header: pricingHeader,
    lines: added,
    enabled: Boolean(record.orderCustomerId && currency.success),
    apply: (results) =>
      setAdded((current) =>
        current.map((line) => {
          const match = results.get(line.id);
          return match && match.key === orderDraftPriceKey(pricingHeader, line)
            ? applyOrderPrice(line, match)
            : line;
        }),
      ),
  });

  useEffect(() => heading.current?.focus(), []);

  function report(message: string) {
    setError(message);
    requestAnimationFrame(() => errorSummary.current?.focus());
  }

  function editLine(id: string, patch: ExistingEdit) {
    setEdits((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  }

  async function save(mode: "save" | "freight-preview" = "save") {
    if (inFlight.current || !canWrite || stale || prices.pending) return false;
    const lines: SalesOrderRevisionSaveInput["lines"] = [];
    for (const [lineId, change] of Object.entries(edits)) {
      if (change.remove) {
        lines.push({ lineId, remove: true });
        continue;
      }
      const original = record.lines.find((line) => line.id === lineId);
      const next: SalesOrderRevisionSaveInput["lines"][number] = { lineId };
      if (change.quantity !== undefined) {
        const quantity = parsePositionQuantity(change.quantity);
        if (quantity === undefined) {
          report(
            L(
              "Gib eine gültige offene Menge ein.",
              "Enter a valid open quantity.",
            ),
          );
          return false;
        }
        if (
          compareSalesQuantities(quantity, original?.outstanding ?? 0) !== 0
        ) {
          next.openQuantity = quantity;
        }
      }
      if (change.unitNet !== undefined) {
        const unitNet = change.unitNet.trim().replace(",", ".");
        if (unitNet !== original?.unitNet) next.unitNet = unitNet;
      }
      if (
        change.pricing &&
        (next.unitNet !== undefined || next.openQuantity !== undefined)
      ) {
        next.pricing = {
          fingerprint: change.pricing.quote.fingerprint,
          source: change.pricing.quote.source,
          overrideReason: change.pricing.overrideReason,
        };
      }
      if (next.openQuantity !== undefined || next.unitNet !== undefined)
        lines.push(next);
    }
    const parsedNew = added.map(newLineInput);
    if (parsedNew.some(({ success }) => !success)) {
      report(
        L(
          "Vervollständige Beschreibung, Menge, Einheit, Nettopreis und Steuersatz der neuen Positionen.",
          "Complete the description, quantity, unit, net price and tax rate of each new line.",
        ),
      );
      return false;
    }
    const wantsFreight = Boolean(mode === "freight-preview" || freightEdit || freightReview ||
      (priorFreight && (shippingMethod !== undefined || shipping !== undefined)));
    if (wantsFreight && !reason.trim()) {
      report(L("Begründe die Änderung der Versandkosten.", "Enter a reason for changing shipping charges."));
      return false;
    }
    if (wantsFreight && mode === "save" && !reviewedFreight) {
      report(L("Berechne die Versandkosten mit den aktuellen Angaben erneut.", "Recalculate shipping charges using the current inputs."));
      return false;
    }
    if (wantsFreight && !selectedMethod && priorFreight) {
      report(L("Wähle für die bestehende Frachtvereinbarung eine Versandart.", "Select a shipping method for the existing freight agreement."));
      return false;
    }
    const input = {
      expectedVersion,
      ...(wantsFreight && { freightTerms: freightTerms(freightEdit ?? retainedFreight, pricingHeader.currency) }),
      ...(mode === "save" && reviewedFreight && { freightApprovalHash: reviewedFreight.approvalHash }),
      lines,
      ...(parsedNew.length && {
        addedLines: parsedNew.map(({ data }) => data),
      }),
      ...(shipping && {
        shippingAddress:
          shipping === "billing" ? "billing" : serializeDraftAddress(shipping),
      }),
      ...(shippingMethod !== undefined && {
        shippingMethodId: shippingMethod || null,
      }),
      ...(paymentMethod !== undefined && {
        paymentMethodId: paymentMethod || null,
      }),
      ...(paymentTerm !== undefined && { paymentTermId: paymentTerm || null }),
      ...(deliveryTerms !== undefined && {
        deliveryTerms: deliveryTerms.trim() || null,
      }),
      ...(reason.trim() && { reason: reason.trim() }),
    };
    const key = JSON.stringify(input);
    const previous = previousAttempt.current;
    const id = previous?.key === key ? previous.id : crypto.randomUUID();
    const request = salesOrderRevisionSaveInput.safeParse({
      ...input,
      externalKey: id,
    });
    if (!request.success) {
      report(
        L(
          "Prüfe Mengen, Preise und Anschrift und versuche es erneut.",
          "Check quantities, prices and address, then try again.",
        ),
      );
      return false;
    }
    previousAttempt.current = { key, id };
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      if (mode === "freight-preview") {
        const data = await post<SalesOrderFreightRevisionPreview>(orderPath + "/revisions/freight-preview", request.data);
        setFreightReview({ key: freightInputs, data });
        return true;
      }
      await post(`${orderPath}/revisions/save`, request.data);
      onUpdated();
      return true;
    } catch (failure) {
      if (failure instanceof ApiError) {
        if (failure.code === "ORDER_VERSION_CONFLICT") setStale(true);
        if (failure.code.startsWith("ORDER_PICK_")) pick.refresh();
      }
      report(saveError(failure, L));
      return false;
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  async function cancelPick() {
    if (!activePick || !pick.data?.canCancel || inFlight.current || !canWrite)
      return;
    inFlight.current = true;
    setCanceling(true);
    try {
      await post(`${orderPath}/pick-list/cancel`, {
        confirmationId: activePick.id,
      });
      pick.refresh();
      const current = await api<SalesRecord>(
        `${base}/records/order/${record.id}`,
      ).catch(() => undefined);
      if (current?.orderVersion === expectedVersion + 1) {
        setExpectedVersion(current.orderVersion);
        setError("");
      } else {
        setStale(true);
        report(
          L(
            "Kommissionierung aufgehoben. Lade den aktuellen Auftragsstand, bevor du Änderungen speicherst.",
            "Picking was cancelled. Reload the current order before saving changes.",
          ),
        );
      }
    } catch (failure) {
      report(
        failure instanceof ApiError &&
          failure.code === "ORDER_PICK_CANCELLATION_UNAVAILABLE"
          ? L(
              "Die Kommissionierung ist inzwischen abgeschlossen oder aufgehoben.",
              "This pick has already been completed or cancelled.",
            )
          : L(
              "Die Kommissionierung konnte nicht aufgehoben werden. Prüfe deinen Lagerzugriff und den aktuellen Status.",
              "Picking could not be cancelled. Check your Inventory access and the current status.",
            ),
      );
      pick.refresh();
    } finally {
      inFlight.current = false;
      setCanceling(false);
    }
  }

  const transition = useRecordTransition({
    dirty: hasChanges,
    saving: saving || canceling,
    save: () => save(),
    discard: onClose,
    locale,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (event.currentTarget.querySelector("dialog[open]")) return;
    void save();
  }

  const shippingLocked = Boolean(activePick) || pick.loading;
  const pending = saving || canceling;
  const disabled = pending || !canWrite;
  const storedBilling =
    record.documentAddresses?.billing ?? record.draftAddress;
  const storedShipping = record.documentAddresses?.shipping;
  const shippingValue =
    shipping ?? (storedShipping ? draftAddressValues(storedShipping) : null);
  const paymentChoice = (
    id: string | undefined,
    saved: { id: string; name: string } | undefined,
  ) =>
    id === undefined
      ? (saved ?? null)
      : id
        ? { id, name: id === saved?.id ? saved.name : "" }
        : null;
  const values: DraftCustomerValues = {
    address: draftAddressValues(storedBilling),
    shippingAddress: shippingValue,
    currency: pricingHeader.currency,
    contentLanguage: record.contentLanguage ?? "",
    paymentMethod: paymentChoice(
      paymentMethod,
      record.paymentConditions?.method,
    ),
    paymentTerm: paymentChoice(paymentTerm, record.paymentConditions?.term),
    shippingMethodId:
      shippingMethod ?? record.deliveryDetails?.shippingMethod?.id,
    deliveryTerms: deliveryTerms ?? record.deliveryDetails?.deliveryTerms ?? "",
    dispatchInstructions: record.deliveryDetails?.dispatchInstructions ?? "",
  };
  const reasonField = <label>
    {L("Änderungsgrund", "Change reason")}
    <Input value={reason} maxLength={500} disabled={disabled}
      onChange={(event) => setReason(event.currentTarget.value)} />
  </label>;
  const paymentAndDelivery = (
    <>
      <OrderEntryReferences
        yourReference={record.customerReferences?.yourReference ?? ""}
        customerPurchaseOrderNumber={
          record.customerReferences?.customerPurchaseOrderNumber ?? ""
        }
        L={L}
      />
      <ShippingMethodChoice
        projectId={project.id}
        method={record.deliveryDetails?.shippingMethod}
        value={values.shippingMethodId ?? ""}
        disabled={disabled || shippingLocked || freightBound}
        onChange={setShippingMethod}
        L={L}
      />
      {record.customerFreight && <div className="work-stack">
        <strong>{L("Bestehende Versandkosten", "Current shipping charges")}</strong>
        <FreightReadout freight={record.customerFreight} L={L} />
      </div>}
      {freightChanges && selectedMethod && !freightBound && <>
        <FreightFields id={freightControlId} value={freightEdit ?? retainedFreight}
          currency={pricingHeader.currency} disabled={disabled || shippingLocked}
          override={sales.owner} change={setFreightEdit} L={L} />
        {reasonField}
        <Button type="button" size="sm" variant="outline" disabled={disabled || shippingLocked || prices.pending}
          onClick={() => void save("freight-preview")}>
          {L("Versandkosten neu berechnen", "Recalculate shipping charges")}
        </Button>
        {reviewedFreight && <div aria-live="polite" className="work-stack">
          <strong>{L("Neue Versandkosten", "New shipping charges")}</strong>
          <FreightReadout freight={reviewedFreight.freight} L={L} />
          <section aria-label={L("Offene Frachtpositionen", "Open freight lines")}>
            {reviewedFreight.openFreight.length
              ? <ul>{reviewedFreight.openFreight.map(({ amount, taxBasisPoints }, index) => (
                  <li key={index}>
                    {amount} {pricingHeader.currency} {L("netto bei", "net at")} {taxBasisPoints / 100} % {L("USt.", "VAT")}
                  </li>
                ))}</ul>
              : <p>{L("Keine offene Frachtposition", "No open freight line")}</p>}
          </section>
          <p>{L("Auftragssumme brutto vorher und nachher", "Order gross total before and after")}: {reviewedFreight.beforeTotals.gross} → {reviewedFreight.afterTotals.gross} {pricingHeader.currency}</p>
        </div>}
      </>}
      {freightBound && <Alert kind="warning">
        {L("Gebundene Versandkosten können im Belegverlauf korrigiert werden.", "Use document history to correct bound shipping charges.")}
      </Alert>}
      <OrderDraftCommercialTerms
        projectId={project.id}
        languages={project.contentLanguages ?? [project.language]}
        values={values}
        disabled={disabled}
        inlinePayment={entry.integrated}
        customerSelected={false}
        defaultsLoading={false}
        defaultsError={false}
        readOnlyDocumentFields
        change={(key, value) => {
          if (
            key === "paymentMethod" &&
            typeof value === "object" &&
            (value === null || "id" in value)
          ) {
            setPaymentMethod(value?.id ?? "");
          }
          if (
            key === "paymentTerm" &&
            typeof value === "object" &&
            (value === null || "id" in value)
          ) {
            setPaymentTerm(value?.id ?? "");
          }
          if (key === "deliveryTerms" && typeof value === "string")
            setDeliveryTerms(value);
        }}
        extraTerms={!freightChanges || !selectedMethod || freightBound ? reasonField : undefined}
        L={L}
      />
    </>
  );

  function renderSavedLine(
    line: SalesRecord["lines"][number],
    { details }: SalesPositionRowControls,
  ) {
    const id = line.id;
    const edit = id ? edits[id] : undefined;
    const locked = activePick?.lines.find(({ lineId }) => lineId === id);
    const editable = Boolean(
      id && !line.shippingCharge && hasSalesQuantity(line.outstanding),
    );
    const historicalPrice =
      hasSalesQuantity(line.delivered) || hasSalesQuantity(line.performed);
    const quantity =
      edit?.quantity ??
      displaySalesQuantity(
        editable ? line.outstanding! : line.quantity,
        locale,
      );
    const parsedQuantity = parsePositionQuantity(quantity);
    const belowPick =
      locked &&
      parsedQuantity !== undefined &&
      compareSalesQuantities(parsedQuantity, locked.quantity) < 0;
    const source = line.itemId
      ? `stock:${line.itemId}`
      : line.articleId
        ? `article:${line.articleId}`
        : "";
    const unit = line.unitSnapshot?.unitCode ?? line.unit ?? "";
    const priceLine = {
      id: line.sourceDraftLineId ?? line.sourceOfferLineId ?? id ?? "",
      source,
      location: "",
      description: line.description,
      unit,
      unitCode: unit || undefined,
      quantity,
      unitNet: edit?.unitNet ?? line.unitNet ?? "",
      taxRate:
        line.taxBasisPoints === undefined
          ? ""
          : String(line.taxBasisPoints / 100),
      discount: "",
    };
    return (
      <>
        <div data-position-item>
          <div className={positionStyles.picker}>
            <label>
              <span className="sr-only">{L("Artikel", "Item")}</span>
              <Input
                value={line.articleNumber ?? line.articleName ?? ""}
                readOnly
              />
            </label>
          </div>
          <div data-position-description>
            <label>
              <span className="sr-only">
                {L("Beschreibung", "Description")}
              </span>
              <Input value={line.description} readOnly />
            </label>
            {edit?.remove && (
              <span role="status" className="text-sm text-muted-foreground">
                {L(
                  "Offener Rest wird entfernt",
                  "Remaining quantity will be removed",
                )}
              </span>
            )}
          </div>
        </div>
        <SalesPositionTerms
          part="main"
          value={priceLine}
          L={L}
          labels={
            editable
              ? { quantity: L("Offene Menge", "Open quantity") }
              : undefined
          }
          invalidFields={belowPick ? ["quantity"] : undefined}
          maxLengths={{ quantity: 14, unitNet: 21 }}
          readOnlyFields={[
            "unit",
            "discount",
            ...(!editable || edit?.remove
              ? (["quantity", "unitNet"] as const)
              : historicalPrice
                ? (["unitNet"] as const)
                : []),
          ]}
          onChange={({ quantity, unitNet }) => {
            if (!id || !editable || edit?.remove) return;
            if (quantity !== undefined)
              editLine(id, { quantity, pricing: undefined });
            if (unitNet !== undefined && !historicalPrice)
              editLine(id, { unitNet, pricing: undefined });
          }}
        />
        {details(
          <>
            <SalesPositionTerms
              part="tax"
              value={priceLine}
              L={L}
              onChange={() => {}}
            />
            {locked && (
              <p>
                {L("Kommissioniert", "Confirmed pick")}:{" "}
                {displaySalesQuantity(locked.quantity, locale)}
              </p>
            )}
            {historicalPrice && (
              <p>
                {L(
                  "Gebuchte Menge bindet den Preis dieser Position.",
                  "Posted quantities bind the price of this line.",
                )}
              </p>
            )}
            {id &&
              editable &&
              !edit?.remove &&
              !historicalPrice &&
              source &&
              record.orderCustomerId &&
              currency.success && (
                <OrderDraftPriceControl
                  base={base}
                  header={pricingHeader}
                  line={priceLine}
                  disabled={disabled}
                  canOverride={sales.owner}
                  L={L}
                  apply={(pricing) =>
                    editLine(id, { unitNet: pricing.quote.unitNet, pricing })
                  }
                />
              )}
            {id && editable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(locked)}
                onClick={() => editLine(id, { remove: !edit?.remove })}
              >
                {edit?.remove
                  ? L("Position behalten", "Keep line")
                  : L("Offenen Rest entfernen", "Remove remaining quantity")}
              </Button>
            )}
          </>,
        )}
      </>
    );
  }
  return (
    <form
      className={entry.integrated ? styles.integrated : "work-stack min-w-0"}
      data-testid="sales-order-revision-editor"
      data-order-layout={
        entry.integrated ? "integrated" : quick ? "quick" : "published"
      }
      aria-labelledby={headingId}
      aria-busy={pending}
      noValidate
      onSubmit={submit}
    >
      <OrderEntryHeader
        title={L("Auftrag ändern", "Amend order")}
        heading={heading}
        headingId={headingId}
        primary={entry.integrated}
        integrated={entry.integrated}
        quick={quick}
        navigation={navigationActions}
        L={L}
        identity={
          <>
            <Badge>{L("Freigegeben", "Released")}</Badge>
            <span className={styles.draftCustomerName}>
              {orderRecordReference(record)}
            </span>
          </>
        }
        actions={
          <>
            <Button
              type="submit"
              disabled={disabled || !hasChanges || stale || prices.pending}
            >
              {saving
                ? L("Änderungen werden gespeichert …", "Saving changes…")
                : L("Änderungen speichern", "Save changes")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => transition.run(onClose)}
            >
              {L("Bearbeitung abbrechen", "Cancel editing")}
            </Button>
          </>
        }
      />
      {error && (
        <div ref={errorSummary} tabIndex={-1}>
          <Alert kind="error">
            <p>{error}</p>
            {stale && (
              <Button type="button" size="sm" onClick={onUpdated}>
                {L("Aktuelle Fassung laden", "Reload order")}
              </Button>
            )}
          </Alert>
        </div>
      )}
      {activePick && (
        <Alert>
          <p>
            {L(
              "Die bestätigte Kommissionierung schützt die zugeordneten Mengen, die Lieferanschrift und die Versandart.",
              "Confirmed picking protects the picked quantities, delivery address and shipping method.",
            )}
          </p>
          {pick.data?.canCancel && canWrite && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => void cancelPick()}
            >
              {L("Kommissionierung aufheben", "Cancel confirmed pick")}
            </Button>
          )}
        </Alert>
      )}
      {pick.error && (
        <p role="status">
          {L(
            "Der Kommissionierstatus konnte nicht geladen werden.",
            "Picking status could not be loaded.",
          )}
        </p>
      )}
      <OrderEntryWorkspace
        integrated={entry.integrated}
        navigation={quick ? undefined : entry.navigation.rail}
        L={L}
      >
        <OrderEntryFields
          {...entry.access}
          layout={entry.layout}
          locale={locale}
          navigation={entry.navigation}
          canWrite={() => false}
          integrated={entry.integrated}
          disabled={disabled}
          currency={record.currency ?? ""}
          promisedDeliveryOn={record.promisedDeliveryOn ?? ""}
          customer={(label, _editable, help) => (
            <SalesCustomerPicker
              base={null}
              id={draftFieldInputId("customerId")}
              label={label}
              selected={
                record.customerName
                  ? {
                      name: record.customerName,
                      number: null,
                      formattedNumber: null,
                    }
                  : undefined
              }
              help={help}
              disabled
              onSelect={() => {}}
              L={L}
            />
          )}
          addresses={
            <OrderDraftCustomerAddresses
              address={values.address}
              shipping={shippingValue}
              compact={entry.integrated}
              disabled={disabled}
              shippingDisabled={shippingLocked}
              canClearShipping={false}
              restoreShipping={
                shipping === undefined
                  ? undefined
                  : () => setShipping(undefined)
              }
              changeShipping={(address) => {
                if (address) setShipping(address);
              }}
              L={L}
            />
          }
          terms={paymentAndDelivery}
          positions={
            <OrderDraftLines
              lines={added}
              onChange={setAdded}
              revision={{
                savedRows: record.lines.map((line, index) => ({
                  id: line.id ?? `saved-${index}`,
                  render: (controls) => renderSavedLine(line, controls),
                })),
                priceReviewEnabled: Boolean(
                  record.orderCustomerId && currency.success,
                ),
              }}
              catalog={catalog}
              base={base}
              pricingHeader={pricingHeader}
              prices={prices}
              canOverride={sales.owner}
              decimals={
                context.data?.settings.currencyDecimals[pricingHeader.currency]
              }
              totals={
                <SavedSalesPositionTotals
                  totals={record.orderTotals}
                  locale={locale}
                />
              }
              locale={locale}
              directSale={false}
              disabled={disabled}
              L={L}
            />
          }
        />
      </OrderEntryWorkspace>
      {!entry.hasTermsPlacement && paymentAndDelivery}
      {transition.dialog}
    </form>
  );
}
