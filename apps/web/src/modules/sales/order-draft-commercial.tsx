"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Button, Textarea } from "@/components/ui/primitives";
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
  L,
}: {
  address: DraftAddressFields;
  shipping: DraftShippingAddress;
  compact: boolean;
  invalidId?: string;
  disabled: boolean;
  changeBilling: (value: DraftAddressFields) => void;
  changeShipping: (value: DraftShippingAddress) => void;
  L: Localize;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const same = L("Wie Rechnung", "Same as billing");
  const absent = L("Nicht angegeben", "Not specified");
  useLayoutEffect(() => {
    if (
      invalidId?.startsWith(draftAddressInputId("", "shipping")) &&
      disclosure.current
    )
      disclosure.current.open = true;
  }, [invalidId]);
  return (
    <div className={compact ? styles.customerAddresses : styles.addressStack}>
      <OrderDraftAddress
        address={address}
        compact={compact}
        invalidId={invalidId}
        disabled={disabled}
        onChange={changeBilling}
        L={L}
      />
      <details ref={disclosure} className={styles.addressDisclosure}>
        <summary>
          <span>{L("Lieferanschrift", "Delivery address")}</span>
          <span>
            {shipping === "billing"
              ? same
              : shipping
                ? addressLine(shipping) || absent
                : absent}
          </span>
        </summary>
        <div className={styles.processDetails}>
          <label className={styles.field}>
            {L("Adresse für die Lieferung", "Address for delivery")}
            <select
              className="input"
              disabled={disabled}
              value={
                shipping === "billing"
                  ? "billing"
                  : shipping
                    ? "separate"
                    : "none"
              }
              onChange={(event) => {
                const mode = event.currentTarget.value;
                changeShipping(
                  mode === "billing"
                    ? "billing"
                    : mode === "separate"
                      ? draftAddressValues()
                      : null,
                );
              }}
            >
              <option value="none">{absent}</option>
              <option value="billing">{same}</option>
              <option value="separate">
                {L("Separate Anschrift", "Separate address")}
              </option>
            </select>
          </label>
          {shipping && shipping !== "billing" && (
            <OrderDraftAddress
              address={shipping}
              purpose="shipping"
              invalidId={invalidId}
              disabled={disabled}
              onChange={changeShipping}
              L={L}
            />
          )}
        </div>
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
  customerSelected,
  defaultsLoading,
  defaultsError,
  applyDefaults,
  change,
  L,
}: {
  projectId: string;
  languages: readonly string[];
  values: DraftCustomerValues;
  invalidId?: string;
  disabled: boolean;
  customerSelected: boolean;
  defaultsLoading: boolean;
  defaultsError: boolean;
  applyDefaults: () => void;
  change: <K extends keyof DraftCustomerValues>(
    key: K,
    value: DraftCustomerValues[K],
  ) => void;
  L: Localize;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const invalid = invalidId?.startsWith(draftTermsInputId(""));
  useLayoutEffect(() => {
    if (invalid && disclosure.current) disclosure.current.open = true;
  }, [invalid]);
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
            <label>
              {L("Belegsprache", "Document language")}
              <select
                id={draftTermsInputId("contentLanguage")}
                className="input"
                value={values.contentLanguage}
                onChange={(event) =>
                  change("contentLanguage", event.currentTarget.value)
                }
              >
                <option value="">
                  {L("Projektstandard", "Project default")}
                </option>
                {currentLanguages.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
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
                label={L("Zahlungsbedingungen", "Payment terms")}
                value={values.paymentTerm?.id ?? ""}
                savedName={values.paymentTerm?.name}
                change={(id, name) =>
                  change("paymentTerm", id ? { id, name: name ?? "" } : null)
                }
              />
            </div>
            <label>
              {L("Lieferbedingungen", "Delivery terms")}
              <Textarea
                id={draftTermsInputId("deliveryTerms")}
                rows={2}
                maxLength={SALES_DELIVERY_TEXT_LIMIT}
                value={values.deliveryTerms}
                onChange={(event) =>
                  change("deliveryTerms", event.currentTarget.value)
                }
              />
            </label>
            <label>
              {L("Versandhinweise", "Dispatch instructions")}
              <Textarea
                id={draftTermsInputId("dispatchInstructions")}
                rows={2}
                maxLength={SALES_DELIVERY_TEXT_LIMIT}
                value={values.dispatchInstructions}
                onChange={(event) =>
                  change("dispatchInstructions", event.currentTarget.value)
                }
              />
            </label>
          </fieldset>
        )}
      </details>
      {customerSelected && (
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
      )}
      {defaultsError && (
        <small role="status" className={styles.defaultsError}>
          {L(
            "Kundenvorgaben sind momentan nicht verfügbar. Auftragswerte können manuell eingegeben werden.",
            "Customer defaults are currently unavailable. Order values can be entered manually.",
          )}
        </small>
      )}
    </div>
  );
}
