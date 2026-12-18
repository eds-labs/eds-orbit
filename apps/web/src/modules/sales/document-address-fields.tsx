"use client";

import { Alert } from "@/components/ui/primitives";
import {
  defaultSalesDocumentAddress,
  formattedSalesDocumentAddress,
  type SalesDocumentAddressChoices,
  type SalesDocumentAddresses,
} from "../../../../../packages/schemas/src/sales-document-addresses";
import type { Localize } from "./offer-suggestions";

export function DocumentAddressDetails({
  addresses,
  L,
}: {
  addresses?: SalesDocumentAddresses;
  L: Localize;
}) {
  if (!addresses?.billing && !addresses?.shipping) return null;
  return (
    <dl className="record-detail">
      {(["billing", "shipping"] as const).map((purpose) => {
        const address = addresses[purpose];
        if (!address) return null;
        return (
          <div key={purpose}>
            <dt>
              {purpose === "billing"
                ? L("Rechnungsanschrift", "Billing address")
                : L("Lieferanschrift", "Shipping address")}
            </dt>
            <dd className="whitespace-pre-line break-words">
              {address.name}
              {"\n"}
              {formattedSalesDocumentAddress(address)}
              {"\n"}
              {address.countryCode}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function DocumentAddressPicker({
  purpose,
  directory,
  previous,
  previousSummary,
  selection,
  onChange,
  L,
}: {
  purpose: "billing" | "shipping";
  directory: SalesDocumentAddressChoices | null;
  previous: boolean;
  previousSummary?: string;
  selection: string;
  onChange: (selection: string) => void;
  L: Localize;
}) {
  const suggested = defaultSalesDocumentAddress(
    directory?.items ?? [],
    purpose,
  );
  const items = (directory?.items ?? []).filter(
    ({ kind }) =>
      kind === purpose || (purpose === "billing" && kind === "main"),
  );
  if (!previous && !items.length) return null;
  return (
    <>
      <label>
        {purpose === "billing"
          ? L("Rechnungsadresse aus Kundenstamm", "Customer billing address")
          : L("Lieferadresse aus Kundenstamm", "Customer shipping address")}
        <select
          className="input"
          value={selection}
          onChange={(event) => onChange(event.currentTarget.value)}
        >
          {previous && (
            <option value="previous">
              {previousSummary ||
                L(
                  "Adresse aus vorheriger Fassung",
                  "Address from previous revision",
                )}
            </option>
          )}
          {suggested && (
            <option value="default">
              {L("Standardadresse", "Default address")} ·{" "}
              {suggested.label ?? suggested.city}
            </option>
          )}
          {items.map((address) => (
            <option value={address.id} key={address.id}>
              {[
                address.label,
                address.street,
                address.city,
                address.countryCode,
              ]
                .filter(Boolean)
                .join(" · ")}
            </option>
          ))}
          <option value="manual">
            {purpose === "billing"
              ? L("Adresse manuell eingeben", "Enter address manually")
              : L(
                  "Erfüllungsort manuell angeben",
                  "Specify fulfilment manually",
                )}
          </option>
        </select>
      </label>
      {directory?.hasMore && (
        <Alert kind="warning">
          {L(
            "Es werden die ersten 100 gespeicherten Adressen angezeigt.",
            "The first 100 saved addresses are displayed.",
          )}
        </Alert>
      )}
    </>
  );
}
