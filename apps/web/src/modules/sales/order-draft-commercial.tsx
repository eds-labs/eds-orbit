"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Modal, Textarea, Select } from "@/components/ui/primitives";
import { SALES_DELIVERY_TEXT_LIMIT } from "../../../../../packages/schemas/src/sales-delivery-details";
import {
  draftAddressValues,
  type DraftAddressFields,
  type DraftCustomerValues,
  type DraftShippingAddress,
} from "./order-draft-customer";
import { draftAddressInputId, OrderDraftAddress } from "./order-draft-fields";
import type { Localize } from "./offer-suggestions";
import { PaymentConditionChoice } from "./payment-condition-choice";
import styles from "./order-draft.module.css";

export const draftTermsInputId = (field: string) =>
  `sales-order-draft-terms-${field}`;

function addressLine(address: DraftAddressFields) {
  return [
    [address.street, address.houseNumber].filter(Boolean).join(" "),
    [address.postalCode, address.city].filter(Boolean).join(" "),
    address.countryCode,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function OrderDraftCustomerAddresses({
  address,
  shipping,
  compact,
  invalidId,
  disabled,
  changeBilling,
  changeShipping,
  canClearShipping = true,
  shippingDisabled = false,
  restoreShipping,
  L,
}: {
  address: DraftAddressFields;
  shipping: DraftShippingAddress;
  compact: boolean;
  invalidId?: string;
  disabled: boolean;
  changeBilling?: (value: DraftAddressFields) => void;
  changeShipping: (value: DraftShippingAddress) => void;
  canClearShipping?: boolean;
  shippingDisabled?: boolean;
  restoreShipping?: () => void;
  L: Localize;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const billingTrigger = useRef<HTMLButtonElement>(null);
  const shippingTrigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"billing" | "shipping" | null>(null);
  const billingTitle = L("Rechnungsanschrift", "Billing address");
  const deliveryTitle = L("Lieferanschrift", "Delivery address");
  const same = L("Wie Rechnung", "Same as billing");
  const absent = L("Nicht angegeben", "Not specified");
  const deliverySummary = shipping === "billing"
    ? same
    : shipping
      ? addressLine(shipping) || absent
      : absent;
  useLayoutEffect(() => {
    if (invalidId?.startsWith(draftAddressInputId("", "shipping"))) {
      if (compact) setDialog("shipping");
      else if (disclosure.current) disclosure.current.open = true;
    } else if (compact && invalidId?.startsWith(draftAddressInputId(""))) {
      setDialog("billing");
    }
  }, [compact, invalidId]);

  const billingFields = (
    <OrderDraftAddress
      address={address}
      invalidId={invalidId}
      disabled={disabled || !changeBilling}
      onChange={(value) => changeBilling?.(value)}
      L={L}
    />
  );
  const shippingFields = (
    <>
      <label className={styles.field}>
        {L("Adresse für die Lieferung", "Address for delivery")}
        <Select
          density="compact"
          disabled={disabled || shippingDisabled}
          value={shipping === "billing" ? "billing" : shipping ? "separate" : "none"}
          onChange={(event) => {
            const mode = event.currentTarget.value;
            changeShipping(
              mode === "billing" ? "billing" : mode === "separate" ? draftAddressValues() : null,
            );
          }}
        >
          {(canClearShipping || !shipping) && <option value="none" disabled={!canClearShipping}>{absent}</option>}
          <option value="billing">{same}</option>
          <option value="separate">{L("Separate Anschrift", "Separate address")}</option>
        </Select>
      </label>
      {shipping && shipping !== "billing" && (
        <OrderDraftAddress
          address={shipping}
          purpose="shipping"
          invalidId={invalidId}
          disabled={disabled || shippingDisabled}
          onChange={changeShipping}
          L={L}
        />
      )}
      {restoreShipping && (
        <Button type="button" size="sm" variant="outline" disabled={disabled || shippingDisabled} onClick={restoreShipping}>
          {L("Gespeicherte Anschrift wiederherstellen", "Restore saved address")}
        </Button>
      )}
    </>
  );

  if (compact) {
    const billingSummary = addressLine(address) || (changeBilling ? L("Anschrift eingeben", "Enter address") : absent);
    return (
      <div className={styles.customerAddresses}>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          ref={billingTrigger}
          title={billingSummary}
          onClick={() => setDialog("billing")}
        >
          <span>{billingTitle}</span>
          <span className={styles.addressSummary}>{billingSummary}</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          ref={shippingTrigger}
          title={deliverySummary}
          onClick={() => setDialog("shipping")}
        >
          <span>{deliveryTitle}</span>
          <span className={styles.addressSummary}>{deliverySummary}</span>
        </Button>
        {dialog && (
          <Modal
            title={dialog === "billing" ? billingTitle : deliveryTitle}
            wide
            onClose={() => {
              const trigger = dialog === "billing" ? billingTrigger : shippingTrigger;
              setDialog(null);
              requestAnimationFrame(() => {
                if (document.activeElement === document.body)
                  trigger.current?.focus({ preventScroll: true });
              });
            }}
          >
            <div className="work-stack min-w-0">
              {dialog === "billing" ? billingFields : shippingFields}
            </div>
          </Modal>
        )}
      </div>
    );
  }
  return (
    <div className={styles.addressStack}>
      {billingFields}
      <details ref={disclosure} className={styles.addressDisclosure}>
        <summary>
          <span>{deliveryTitle}</span>
          <span>{deliverySummary}</span>
        </summary>
        <div className={styles.processDetails}>{shippingFields}</div>
      </details>
    </div>
  );
}

export function OrderDraftCommercialTerms({
  projectId,
  languages,
  values,
  invalidId,
  disabled,
  inlinePayment = false,
  customerSelected,
  defaultsLoading,
  defaultsError,
  applyDefaults,
  readOnlyDocumentFields = false,
  extraTerms,
  change,
  L,
}: {
  projectId: string;
  languages: readonly string[];
  values: DraftCustomerValues;
  invalidId?: string;
  disabled: boolean;
  inlinePayment?: boolean;
  customerSelected: boolean;
  defaultsLoading: boolean;
  defaultsError: boolean;
  applyDefaults?: () => void;
  readOnlyDocumentFields?: boolean;
  extraTerms?: ReactNode;
  change: <K extends keyof DraftCustomerValues>(
    key: K,
    value: DraftCustomerValues[K],
  ) => void;
  L: Localize;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const termsTrigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const invalid = invalidId?.startsWith(draftTermsInputId(""));
  const paymentInvalid = invalidId === draftTermsInputId("paymentMethodId") ||
    invalidId === draftTermsInputId("paymentTermId");
  useLayoutEffect(() => {
    if (!invalid) return;
    if (inlinePayment && !paymentInvalid) setOpen(true);
    else if (disclosure.current) disclosure.current.open = true;
  }, [inlinePayment, invalid, invalidId, paymentInvalid]);
  const summary = [
    values.paymentTerm?.name,
    values.paymentMethod?.name,
    values.contentLanguage?.toUpperCase(),
  ]
    .filter(Boolean)
    .join(" · ");
  const currentLanguages =
    values.contentLanguage && !languages.includes(values.contentLanguage)
      ? [...languages, values.contentLanguage]
      : languages;
  const payment = (
    <>
      <div id={draftTermsInputId("paymentMethodId")} tabIndex={-1}>
        <PaymentConditionChoice
          projectId={projectId}
          kind="method"
          L={L}
          label={L("Zahlungsart", "Payment method")}
          value={values.paymentMethod?.id ?? ""}
          savedName={values.paymentMethod?.name}
          change={(id, name) =>
            change("paymentMethod", id ? { id, name: name ?? "" } : null)
          }
        />
      </div>
      <div id={draftTermsInputId("paymentTermId")} tabIndex={-1}>
        <PaymentConditionChoice
          projectId={projectId}
          kind="term"
          L={L}
          label={L(inlinePayment ? "Zahlungsziel" : "Zahlungsbedingungen", "Payment terms")}
          value={values.paymentTerm?.id ?? ""}
          savedName={values.paymentTerm?.name}
          change={(id, name) =>
            change("paymentTerm", id ? { id, name: name ?? "" } : null)
          }
        />
      </div>
    </>
  );
  const additionalTerms = (
    <>
      <label>
        {L("Belegsprache", "Document language")}
        <Select
          id={draftTermsInputId("contentLanguage")}
          density="compact"
          disabled={readOnlyDocumentFields}
          value={values.contentLanguage}
          onChange={(event) => change("contentLanguage", event.currentTarget.value)}
        >
          <option value="">{L("Projektstandard", "Project default")}</option>
          {currentLanguages.map((tag) => (
            <option key={tag} value={tag}>{tag.toUpperCase()}</option>
          ))}
        </Select>
      </label>
      {!inlinePayment && payment}
      <label>
        {L("Lieferbedingungen", "Delivery terms")}
        <Textarea
          id={draftTermsInputId("deliveryTerms")}
          rows={2}
          maxLength={SALES_DELIVERY_TEXT_LIMIT}
          value={values.deliveryTerms}
          onChange={(event) => change("deliveryTerms", event.currentTarget.value)}
        />
      </label>
      <label>
        {L("Versandhinweise", "Dispatch instructions")}
        <Textarea
          id={draftTermsInputId("dispatchInstructions")}
          rows={2}
          maxLength={SALES_DELIVERY_TEXT_LIMIT}
          readOnly={readOnlyDocumentFields}
          value={values.dispatchInstructions}
          onChange={(event) => change("dispatchInstructions", event.currentTarget.value)}
        />
      </label>
      {extraTerms}
    </>
  );
  const defaultsAction = customerSelected && applyDefaults && (
    <Button
      size="sm"
      type="button"
      variant="outline"
      disabled={disabled || defaultsLoading}
      onClick={applyDefaults}
    >
      {defaultsLoading
        ? L("Vorgaben werden geladen …", "Loading defaults…")
        : defaultsError
          ? L("Kundenvorgaben erneut laden", "Retry customer defaults")
          : L("Kundenvorgaben übernehmen", "Use customer defaults")}
    </Button>
  );
  const defaultsNotice = defaultsError && (
    <small role="status" className={styles.defaultsError}>
      {L(
        "Kundenvorgaben sind momentan nicht verfügbar. Auftragswerte können manuell eingegeben werden.",
        "Customer defaults are currently unavailable. Order values can be entered manually.",
      )}
    </small>
  );

  if (inlinePayment) {
    const advanced = L("Weitere Konditionen", "More terms");
    return (
      <div className={styles.inlineTerms}>
        <fieldset
          className={styles.inlinePayment}
          disabled={disabled}
          aria-label={L("Zahlung", "Payment")}
        >
          {payment}
          <Button
            size="sm"
            type="button"
            variant="outline"
            aria-haspopup="dialog"
            ref={termsTrigger}
            onClick={() => setOpen(true)}
          >
            {advanced}
          </Button>
        </fieldset>
        {defaultsNotice}
        {open && (
          <Modal
            title={advanced}
            onClose={() => {
              setOpen(false);
              requestAnimationFrame(() => {
                if (document.activeElement === document.body)
                  termsTrigger.current?.focus({ preventScroll: true });
              });
            }}
          >
            <div className="work-stack min-w-0">
              <fieldset
                className={styles.fields}
                disabled={disabled}
                aria-label={L("Auftragskonditionen", "Order terms")}
              >
                {additionalTerms}
              </fieldset>
              {defaultsAction}
            </div>
          </Modal>
        )}
      </div>
    );
  }

  return (
    <div className={styles.commercialTerms}>
      <details
        ref={disclosure}
        className={`${styles.addressDisclosure} ${styles.termsDisclosure}`}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          <span>{L("Konditionen", "Terms")}</span>
          {summary && <span>{summary}</span>}
        </summary>
        {(open || invalid) && (
          <fieldset
            className={`${styles.fields} ${styles.termsFields}`}
            disabled={disabled}
            aria-label={L("Auftragskonditionen", "Order terms")}
          >
            {additionalTerms}
          </fieldset>
        )}
      </details>
      {defaultsAction}
      {defaultsNotice}
    </div>
  );
}
