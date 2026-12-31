"use client";

import { useRef, type RefObject } from "react";
import { Button } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { SalesCustomerSearchView } from "../../../../../packages/schemas/src/sales-draft-search";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";
import { ContextualCustomerCreate } from "./contextual-customer-create";
import type { Localize } from "./offer-suggestions";
import { SalesSearchPicker } from "./sales-search-picker";

export type SalesCustomerChoice = SalesCustomerSearchView["items"][number];

export function salesCustomerFromCreated(
  customer: OfferContext["customers"][number],
): SalesCustomerChoice {
  return { ...customer, city: null };
}

export function useSalesCustomerLookup(
  base: string | null,
  customerId?: string,
) {
  const path =
    base && customerId
      ? `${base}/customer-search?${new URLSearchParams({ customerId })}`
      : null;
  const resource = useResource<SalesCustomerSearchView>(path);
  return {
    customer:
      path && resource.path === path && !resource.loading
        ? resource.data?.items[0]
        : undefined,
    loading: Boolean(
      path &&
      (resource.loading ||
        (resource.path !== path && resource.errorPath !== path)),
    ),
    error: path && resource.errorPath === path ? resource.error : null,
    refresh: resource.refresh,
  };
}

export function SalesCustomerPicker({
  base,
  label,
  selected,
  onSelect,
  includeCompanies,
  id,
  disabled,
  invalid,
  help,
  L,
  inputRef,
}: {
  base: string | null;
  label: string;
  selected?: Pick<SalesCustomerChoice, "name" | "number" | "formattedNumber">;
  onSelect: (customer: SalesCustomerChoice | null) => void;
  includeCompanies?: boolean;
  id?: string;
  disabled?: boolean;
  invalid?: boolean;
  help?: string;
  L: Localize;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const localInput = useRef<HTMLInputElement>(null);
  const control = inputRef ?? localInput;
  function title(customer: NonNullable<typeof selected>) {
    const number = customer.formattedNumber ?? customer.number;
    return number === null ? customer.name : `${customer.name} · ${number}`;
  }
  return (
    <div className="work-stack min-w-0">
      <SalesSearchPicker
        base={
          base
            ? `${base}/customer-search${includeCompanies ? "?includeCompanies=true" : ""}`
            : null
        }
        id={id}
        inputRef={control}
        label={label}
        selected={selected && title(selected)}
        placeholder={L(
          "Kundennummer, Name oder Ort",
          "Customer number, name or city",
        )}
        empty={L("Keine passenden Kunden.", "No matching customers.")}
        option={(row: SalesCustomerChoice) => ({
          key: row.customerId
            ? `customer:${row.customerId}`
            : `company:${row.companyId}`,
          label: title(row),
          detail: row.city ?? undefined,
        })}
        onSelect={onSelect}
        L={L}
        disabled={disabled}
        required
        invalid={invalid}
        describedBy={id && help ? `${id}-help` : undefined}
      />
      {help && (
        <small className="field-hint" id={id && `${id}-help`}>
          {help}
        </small>
      )}
      <div className="flex flex-wrap gap-ods-8">
        <ContextualCustomerCreate
          selectionRef={control}
          disabled={disabled}
          onSelected={(customer) =>
            onSelect(salesCustomerFromCreated(customer))
          }
        />
        {selected && !disabled && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onSelect(null)}
          >
            {L("Kundenauswahl entfernen", "Clear customer")}
          </Button>
        )}
      </div>
    </div>
  );
}
