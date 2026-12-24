"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { ApiError, api, post, useResource } from "@/lib/api";
import { useModuleAccess } from "@/platform/ui/module-access";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import {
  salesOrderDraftLine,
  type SalesOrderDraftInput,
} from "../../../../../packages/schemas/src/sales-order-draft";
import { salesCurrencies } from "../../../../../packages/schemas/src/sales-line";
import {
  salesOrderRevisionSaveInput,
  type SalesOrderRevisionSaveInput,
} from "../../../../../packages/schemas/src/sales-order-revision";
import type { SalesPickLockView } from "../../../../../packages/schemas/src/sales-pick-list";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { financePath } from "./api";
import { ShippingMethodChoice } from "./delivery-details";
import { taxDocumentMessage } from "./document-tax-fields";
import {
  draftAddressValues,
  serializeDraftAddress,
} from "./order-draft-customer";
import {
  draftLineFields,
  OrderDraftAddress,
  type DraftLineFields,
} from "./order-draft-fields";
import {
  applyOrderPrice,
  orderDraftPriceKey,
  useOrderDraftPrices,
  type DraftPriceSelection,
} from "./order-draft-price";
import styles from "./order-draft.module.css";
import { orderRecordReference } from "./order-reference";
import { OrderDraftPriceControl } from "./order-draft-price-control";
import { saleStockReferenceErrors, type Choice } from "./offer-draft";
import { offerReference, type Localize } from "./offer-suggestions";
import { PaymentConditionChoice } from "./payment-condition-choice";
import {
  SalesArticlePicker,
  SalesBundleLocationPicker,
  SalesStockPositionPicker,
} from "./sales-article-picker";
import { SalesPositionUnitPicker } from "./sales-position-unit";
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

type AddedLine = DraftLineFields & { choice?: Choice };
type AddressMode = "current" | "billing" | "custom";

function addressSummary(
  address: NonNullable<
    NonNullable<SalesRecord["documentAddresses"]>["billing"]
  >,
) {
  return [
    [address.street, address.houseNumber].filter(Boolean).join(" "),
    [address.postalCode, address.city].filter(Boolean).join(" "),
    address.countryCode,
  ]
    .filter(Boolean)
    .join(", ");
}

function newLineInput(line: AddedLine) {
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
  onClose,
  onUpdated,
}: {
  record: SalesRecord & { orderVersion: number };
  canWrite: boolean;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { project, locale } = useWorkspace();
  const sales = useModuleAccess("sales");
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const base = `${financePath(project.id)}/sales`;
  const orderPath = `${base}/orders/${record.id}`;
  const pick = useResource<SalesPickLockView>(`${orderPath}/pick-list/active`);
  const activePick = pick.data?.active;
  const [expectedVersion, setExpectedVersion] = useState(record.orderVersion);
  const [edits, setEdits] = useState<Record<string, ExistingEdit>>({});
  const [added, setAdded] = useState<AddedLine[]>([]);
  const [addressMode, setAddressMode] = useState<AddressMode>("current");
  const [address, setAddress] = useState(() => {
    const source =
      record.documentAddresses?.shipping ??
      record.documentAddresses?.billing ??
      record.draftAddress;
    return draftAddressValues(
      source && {
        ...source,
        houseNumber: source.houseNumber ?? undefined,
        extra: source.extra ?? undefined,
        region: source.region ?? undefined,
      },
    );
  });
  const [shippingMethod, setShippingMethod] = useState<string>();
  const [paymentMethod, setPaymentMethod] = useState<string>();
  const [paymentTerm, setPaymentTerm] = useState<string>();
  const [deliveryTerms, setDeliveryTerms] = useState<string>();
  const [reason, setReason] = useState("");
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
    Object.keys(edits).length ||
    added.length ||
    addressMode !== "current" ||
    shippingMethod !== undefined ||
    paymentMethod !== undefined ||
    paymentTerm !== undefined ||
    deliveryTerms !== undefined,
  );
  const currency = salesCurrencies.safeParse(record.currency);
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

  function updateNewLine(id: string, changes: Partial<AddedLine>) {
    setAdded((current) =>
      current.map((line) => (line.id === id ? { ...line, ...changes } : line)),
    );
  }

  async function save() {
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
    const input = {
      expectedVersion,
      lines,
      ...(parsedNew.length && {
        addedLines: parsedNew.map(({ data }) => data),
      }),
      ...(addressMode !== "current" && {
        shippingAddress:
          addressMode === "billing"
            ? "billing"
            : serializeDraftAddress(address),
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
    save,
    discard: onClose,
    locale,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save();
  }

  const eligible = record.lines.filter(
    (line) =>
      line.id && hasSalesQuantity(line.outstanding) && !line.shippingCharge,
  );
  const shippingLocked = Boolean(activePick) || pick.loading;
  const activeAddress =
    record.documentAddresses?.shipping ?? record.documentAddresses?.billing;
  const pending = saving || canceling;

  return (
    <form
      className={styles.integrated}
      data-testid="sales-order-revision-editor"
      aria-labelledby={headingId}
      aria-busy={pending}
      onSubmit={submit}
    >
      <div className={`${styles.integratedActions} ${styles.entryActions}`}>
        <div className={styles.draftIdentity}>
          <h2
            id={headingId}
            ref={heading}
            tabIndex={-1}
            className="font-semibold"
          >
            {L("Auftrag ändern", "Amend order")}
          </h2>
          <span className="min-w-0 break-all text-sm">
            {orderRecordReference(record)}
          </span>
        </div>
        <div className={styles.actions}>
          <Button
            type="submit"
            size="sm"
            disabled={
              !canWrite || pending || !hasChanges || stale || prices.pending
            }
          >
            {saving
              ? L("Änderungen werden gespeichert …", "Saving changes…")
              : L("Änderungen speichern", "Save changes")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {L("Bearbeitung abbrechen", "Cancel editing")}
          </Button>
        </div>
      </div>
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
      <div className={styles.revisionHeader}>
        <fieldset
          className={styles.revisionFields}
          disabled={pending || !canWrite}
        >
          <legend className="font-semibold">
            {L("Kunde und Anschrift", "Customer and address")}
          </legend>
          {record.customerName && (
            <p className="text-sm break-words">{record.customerName}</p>
          )}
          {record.documentAddresses?.billing && (
            <div className="text-sm break-words">
              <div className="font-medium">
                {L("Rechnungsanschrift", "Billing address")}
              </div>
              {addressSummary(record.documentAddresses.billing)}
            </div>
          )}
          <label>
            {L("Lieferanschrift", "Delivery address")}
            <select
              className="input"
              disabled={shippingLocked}
              value={addressMode}
              onChange={(event) =>
                setAddressMode(event.currentTarget.value as AddressMode)
              }
            >
              <option value="current">
                {L("Bisherige Anschrift", "Current address")}
              </option>
              <option value="billing">
                {L("Rechnungsanschrift übernehmen", "Use billing address")}
              </option>
              <option value="custom">
                {L("Lieferanschrift bearbeiten", "Edit delivery address")}
              </option>
            </select>
          </label>
          {addressMode === "current" && activeAddress && (
            <p className="text-sm break-words">
              {addressSummary(activeAddress)}
            </p>
          )}
          {addressMode === "custom" && (
            <OrderDraftAddress
              address={address}
              disabled={pending || shippingLocked}
              purpose="shipping"
              onChange={setAddress}
              L={L}
            />
          )}
        </fieldset>
        <div className={styles.revisionFields}>
          <fieldset
            className={styles.revisionFields}
            disabled={pending || !canWrite}
          >
            <legend className="font-semibold">
              {L("Auftragsdaten", "Order details")}
            </legend>
            <ShippingMethodChoice
              projectId={project.id}
              method={record.deliveryDetails?.shippingMethod}
              value={
                shippingMethod ??
                record.deliveryDetails?.shippingMethod?.id ??
                ""
              }
              disabled={shippingLocked}
              onChange={setShippingMethod}
              L={L}
            />
            <label>
              {L("Lieferbedingungen", "Delivery terms")}
              <Input
                maxLength={500}
                value={
                  deliveryTerms ?? record.deliveryDetails?.deliveryTerms ?? ""
                }
                onChange={(event) =>
                  setDeliveryTerms(event.currentTarget.value)
                }
              />
            </label>
          </fieldset>
          <fieldset
            className={styles.revisionPayment}
            disabled={pending || !canWrite}
          >
            <legend className="font-semibold">{L("Zahlung", "Payment")}</legend>
            <PaymentConditionChoice
              projectId={project.id}
              kind="method"
              label={L("Zahlungsart", "Payment method")}
              value={
                paymentMethod ?? record.paymentConditions?.method?.id ?? ""
              }
              savedName={record.paymentConditions?.method?.name}
              change={setPaymentMethod}
              L={L}
            />
            <PaymentConditionChoice
              projectId={project.id}
              kind="term"
              label={L("Zahlungsziel", "Payment term")}
              value={paymentTerm ?? record.paymentConditions?.term?.id ?? ""}
              savedName={record.paymentConditions?.term?.name}
              change={setPaymentTerm}
              L={L}
            />
          </fieldset>
          <details className={styles.processDisclosure}>
            <summary>{L("Änderungsgrund ergänzen", "Add a reason")}</summary>
            <label className={styles.processDetails}>
              {L("Änderungsgrund", "Change reason")}
              <Input
                value={reason}
                maxLength={500}
                disabled={pending}
                onChange={(event) => setReason(event.currentTarget.value)}
              />
            </label>
          </details>
        </div>
      </div>
      <fieldset
        className={styles.revisionPositions}
        disabled={pending || !canWrite}
      >
        <legend className="font-semibold">
          {L("Positionen", "Line items")}
        </legend>
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={eligible.length + added.length >= 100}
            onClick={() =>
              setAdded((current) => [
                ...current,
                { ...draftLineFields(), unit: "piece", taxRate: "" },
              ])
            }
          >
            {L("Position hinzufügen", "Add line")}
          </Button>
        </div>
        {eligible.map((line) => {
          const id = line.id!;
          const edit = edits[id];
          const locked = activePick?.lines.find(({ lineId }) => lineId === id);
          const quantity =
            edit?.quantity ?? displaySalesQuantity(line.outstanding!, locale);
          const parsedQuantity = parsePositionQuantity(quantity);
          const belowPick =
            locked &&
            parsedQuantity !== undefined &&
            compareSalesQuantities(parsedQuantity, locked.quantity) < 0;
          const priceLocked =
            hasSalesQuantity(line.delivered) ||
            hasSalesQuantity(line.performed);
          const source = line.itemId
            ? `stock:${line.itemId}`
            : line.articleId
              ? `article:${line.articleId}`
              : "";
          const unit = line.unitSnapshot?.unitCode ?? line.unit ?? "";
          const priceLine = {
            id: line.sourceDraftLineId ?? line.sourceOfferLineId ?? id,
            source,
            location: "",
            description: line.description,
            unit,
            unitCode: unit || undefined,
            quantity,
            unitNet: edit?.unitNet ?? line.unitNet ?? "",
            taxRate: String((line.taxBasisPoints ?? 0) / 100),
            discount: "",
          };
          return (
            <fieldset
              key={id}
              className={styles.revisionLine}
              data-testid="sales-order-revision-line"
            >
              <legend className="sr-only">
                {line.position && `${line.position}. `}
                {line.articleName ?? line.description}
              </legend>
              <div className={styles.revisionLineGrid}>
                <div className="min-w-0 break-words text-sm">
                  {line.position && (
                    <span className="me-2">{line.position}.</span>
                  )}
                  {line.articleName ?? line.description}
                  {line.articleName &&
                    line.description !== line.articleName && (
                      <div className={styles.addressSummary}>
                        {line.description}
                      </div>
                    )}
                </div>
                {edit?.remove ? (
                  <p>
                    {L(
                      "Der offene Rest wird beim Speichern entfernt.",
                      "The remaining quantity will be removed when saved.",
                    )}
                  </p>
                ) : (
                  <>
                    <label>
                      {L("Offene Menge", "Open quantity")}
                      <Input
                        inputMode="decimal"
                        maxLength={14}
                        required
                        value={quantity}
                        aria-invalid={Boolean(belowPick) || undefined}
                        onChange={(event) =>
                          editLine(id, {
                            quantity: event.currentTarget.value,
                            pricing: undefined,
                          })
                        }
                      />
                    </label>
                    <label>
                      {L("Nettostückpreis", "Net unit price")}
                      <Input
                        inputMode="decimal"
                        maxLength={21}
                        required
                        value={edit?.unitNet ?? line.unitNet ?? ""}
                        disabled={priceLocked}
                        onChange={(event) =>
                          editLine(id, {
                            unitNet: event.currentTarget.value,
                            pricing: undefined,
                          })
                        }
                      />
                    </label>
                  </>
                )}
              </div>
              <div className={styles.revisionLineTools}>
                {!edit?.remove &&
                  !priceLocked &&
                  source &&
                  record.orderCustomerId &&
                  currency.success && (
                    <details>
                      <summary>
                        {L("Preisregel prüfen", "Review pricing rule")}
                      </summary>
                      <OrderDraftPriceControl
                        base={base}
                        header={pricingHeader}
                        line={priceLine}
                        disabled={pending}
                        canOverride={sales.owner}
                        apply={(pricing) =>
                          editLine(id, {
                            unitNet: pricing.quote.unitNet,
                            pricing,
                          })
                        }
                        L={L}
                      />
                    </details>
                  )}
                {locked && (
                  <p className="text-sm">
                    {L("Kommissioniert", "Confirmed pick")}:{" "}
                    {displaySalesQuantity(locked.quantity, locale)}
                  </p>
                )}
                {priceLocked && (
                  <p className="text-sm">
                    {L(
                      "Gebuchte Menge bindet den Preis dieser Position.",
                      "Posted quantities bind the price of this line.",
                    )}
                  </p>
                )}
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={Boolean(locked)}
                    onClick={() => editLine(id, { remove: !edit?.remove })}
                  >
                    {edit?.remove
                      ? L("Position behalten", "Keep line")
                      : L(
                          "Offenen Rest entfernen",
                          "Remove remaining quantity",
                        )}
                  </Button>
                </div>
              </div>
            </fieldset>
          );
        })}
        {added.map((line) => (
          <AddedPosition
            key={line.id}
            base={base}
            line={line}
            header={pricingHeader}
            accountPricing={Boolean(record.orderCustomerId && currency.success)}
            automaticResult={prices.result(line)}
            canOverride={sales.owner}
            onChange={(patch) => updateNewLine(line.id, patch)}
            onRemove={() =>
              setAdded((current) => current.filter(({ id }) => id !== line.id))
            }
          />
        ))}
      </fieldset>
      {transition.dialog}
    </form>
  );
}

function AddedPosition({
  base,
  line,
  header,
  accountPricing,
  automaticResult,
  canOverride,
  onChange,
  onRemove,
}: {
  base: string;
  line: AddedLine;
  header: { customerId: string; currency: SalesOrderDraftInput["currency"] };
  accountPricing: boolean;
  automaticResult: ReturnType<ReturnType<typeof useOrderDraftPrices>["result"]>;
  canOverride: boolean;
  onChange: (patch: Partial<AddedLine>) => void;
  onRemove: () => void;
}) {
  const { locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const choice = line.choice;
  function changePriceBasis(changes: Partial<AddedLine>) {
    onChange({
      ...changes,
      unitNet:
        line.selectedPrice?.quote.source === "price_book" ? "" : line.unitNet,
      selectedPrice: undefined,
      priceKey: undefined,
    });
  }

  function select(next: Choice) {
    onChange({
      choice: next,
      source: next.value,
      location: "",
      description: next.name ?? next.label,
      unit: next.unit ?? next.baseUnitCode ?? line.unit,
      unitCode: next.baseUnitCode,
      unitNet: "",
      selectedPrice: undefined,
      priceKey: undefined,
      priceSource: undefined,
    });
  }

  return (
    <fieldset
      className={styles.revisionLine}
      data-testid="sales-order-revision-added-line"
    >
      <legend className="px-1 text-sm font-medium">
        {L("Neue Position", "New line")}
      </legend>
      <SalesArticlePicker base={base} choice={choice} onSelect={select} L={L} />
      {choice?.stockArticle && (
        <SalesStockPositionPicker
          base={base}
          choice={choice}
          onSelect={select}
          L={L}
        />
      )}
      {choice?.value.startsWith("bundle:") && (
        <SalesBundleLocationPicker
          base={base}
          choice={choice}
          value={line.location}
          onChange={(location) => changePriceBasis({ location })}
          firstPageHasMore={false}
          label={L("Lagerort", "Stock location")}
          L={L}
        />
      )}
      <label>
        {L("Beschreibung", "Description")}
        <Input
          required
          maxLength={500}
          value={line.description}
          onChange={(event) =>
            onChange({ description: event.currentTarget.value })
          }
        />
      </label>
      <div className={styles.revisionNewValues}>
        <label>
          {L("Menge", "Quantity")}
          <Input
            inputMode="decimal"
            maxLength={14}
            required
            value={line.quantity}
            onChange={(event) =>
              changePriceBasis({ quantity: event.currentTarget.value })
            }
          />
        </label>
        {choice ? (
          <SalesPositionUnitPicker
            options={choice.units}
            baseUnitCode={choice.baseUnitCode}
            value={line.unitCode}
            locale={locale}
            onChange={(unitCode) => changePriceBasis({ unitCode })}
          />
        ) : (
          <label>
            {L("Einheit", "Unit")}
            <Input
              required
              maxLength={160}
              value={line.unit}
              onChange={(event) =>
                onChange({ unit: event.currentTarget.value })
              }
            />
          </label>
        )}
        <label>
          {L("Nettostückpreis", "Net unit price")}
          <Input
            inputMode="decimal"
            maxLength={21}
            required
            value={line.unitNet}
            onChange={(event) =>
              onChange({
                unitNet: event.currentTarget.value,
                selectedPrice: undefined,
                priceKey: undefined,
                priceSource: "manual",
              })
            }
          />
        </label>
        <label>
          {L("Steuersatz (%)", "Tax rate (%)")}
          <Input
            inputMode="decimal"
            maxLength={6}
            required
            value={line.taxRate}
            onChange={(event) =>
              changePriceBasis({ taxRate: event.currentTarget.value })
            }
          />
        </label>
      </div>
      {accountPricing && choice && (
        <OrderDraftPriceControl
          base={base}
          header={header}
          line={line}
          disabled={false}
          canOverride={canOverride}
          automaticResult={automaticResult}
          apply={(selection) => onChange(applyOrderPrice(line, selection))}
          L={L}
        />
      )}
      <div>
        <Button type="button" size="sm" variant="outline" onClick={onRemove}>
          {L("Neue Position verwerfen", "Discard new line")}
        </Button>
      </div>
    </fieldset>
  );
}
