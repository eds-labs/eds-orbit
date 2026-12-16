"use client";

import type { Locale } from "@/lib/i18n";
import type { SalesLineTotalsView } from "../../../../../packages/schemas/src/sales-line";
import { displaySalesQuantity } from "./sales-position-values";

export type SalesQuantitySnapshot = NonNullable<
  SalesLineTotalsView["lines"][number]["unitSnapshot"]
>;
export type SalesPositionUnitOption = Omit<
  SalesQuantitySnapshot,
  "baseQuantity"
>;

export function hasSalesUnitChoices(
  options?: readonly SalesPositionUnitOption[],
  baseUnitCode?: string,
  current?: string,
) {
  return Boolean(
    (current && current !== baseUnitCode) ||
    options?.some(({ unitCode }) => unitCode !== baseUnitCode),
  );
}

export function SalesPositionUnitPicker({
  options,
  baseUnitCode,
  value,
  onChange,
  locale,
  disabled,
  id,
  invalid,
}: {
  options?: readonly SalesPositionUnitOption[];
  baseUnitCode?: string;
  value?: string;
  onChange: (value: string | undefined) => void;
  locale: Locale;
  disabled?: boolean;
  id?: string;
  invalid?: boolean;
}) {
  if (!hasSalesUnitChoices(options, baseUnitCode, value)) return null;
  const defaultLabel = locale === "de" ? "Standard" : "Default";
  return (
    <label className="work-stack min-w-0">
      {locale === "de" ? "Verkaufseinheit" : "Sales unit"}
      <select
        className="input w-full min-w-0"
        data-position-cell="unit"
        id={id}
        aria-invalid={invalid || undefined}
        value={value ?? baseUnitCode ?? ""}
        onChange={(event) => onChange(event.currentTarget.value || undefined)}
        disabled={disabled}
      >
        {baseUnitCode && (
          <option value={baseUnitCode}>
            {baseUnitCode} ({defaultLabel})
          </option>
        )}
        {value &&
          value !== baseUnitCode &&
          !options?.some((option) => option.unitCode === value) && (
            <option value={value}>{value}</option>
          )}
        {options
          ?.filter(({ unitCode }) => unitCode !== baseUnitCode)
          .map((option) => (
            <option key={option.unitCode} value={option.unitCode}>
              {option.unitCode}
            </option>
          ))}
      </select>
    </label>
  );
}

export function SalesQuantityBasis({
  snapshot,
  locale,
}: {
  snapshot?: SalesQuantitySnapshot;
  locale: Locale;
}) {
  if (!snapshot || snapshot.baseQuantity === null) return null;
  return (
    <dl className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-sm">
      <div>
        <dt className="text-muted-foreground">
          {locale === "de" ? "Basismenge" : "Base quantity"}
        </dt>
        <dd data-testid="sales-base-quantity">
          {displaySalesQuantity(snapshot.baseQuantity, locale)}{" "}
          {snapshot.baseUnitCode}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">
          {locale === "de" ? "Umrechnungsfaktor" : "Conversion factor"}
        </dt>
        <dd data-testid="sales-unit-factor">
          {snapshot.numerator} / {snapshot.denominator}
        </dd>
      </div>
    </dl>
  );
}
