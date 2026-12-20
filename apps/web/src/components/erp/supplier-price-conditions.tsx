"use client";

import { useRef } from "react";
import { Button, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  formatPrice,
  formatPriceQuantity,
  priceInputText,
} from "@/platform/ui/price-format";
import { formatPriceUnit } from "@/platform/ui/unit-label";
import {
  sourcePriceConditions,
  type SourcePrice,
} from "../../../../../packages/schemas/src/purchasing";
import styles from "./supplier-price-conditions.module.css";

const label = (locale: Locale) => (de: string, en: string) =>
  locale === "de" ? de : en;

type TierDraft = {
  key: number;
  minQuantity: string;
  amount: string;
};

export type PriceConditionsDraft = {
  minOrderQuantity: string;
  orderMultiple: string;
  tiers: TierDraft[];
  discountTiers: TierDraft[];
};

export const emptyPriceConditions: PriceConditionsDraft = {
  minOrderQuantity: "",
  orderMultiple: "",
  tiers: [],
  discountTiers: [],
};

export const priceDecimalPattern = "[0-9]{1,12}([.,][0-9]{1,6})?";
const percentagePattern = "[0-9]{1,3}([.,][0-9]{1,2})?";
const decimal = (input: string) => input.trim().replace(",", ".");
const tierLimit = 20;
const decimalInput = {
  type: "text",
  inputMode: "decimal",
  maxLength: 19,
  pattern: priceDecimalPattern,
} as const;

function percentageDigits(basisPoints: number, separator: string) {
  const digits = String(basisPoints).padStart(3, "0");
  const fraction = digits.slice(-2).replace(/0+$/, "");
  return digits.slice(0, -2) + (fraction ? separator + fraction : "");
}

export function formatSupplierDiscount(basisPoints: number, locale: Locale) {
  return `${percentageDigits(basisPoints, locale === "de" ? "," : ".")}%`;
}

export function appliedSupplierDiscount(price: SourcePrice, locale: Locale) {
  const { appliedDiscountBasisPoints, appliedDiscountMinimum, unitCode } =
    price;
  if (!appliedDiscountBasisPoints || !appliedDiscountMinimum) return null;
  const percentage = formatSupplierDiscount(appliedDiscountBasisPoints, locale);
  const minimum = formatPriceQuantity(appliedDiscountMinimum, locale);
  const unit = formatPriceUnit(unitCode, locale);
  return label(locale)(
    `Rabatt ${percentage} ab ${minimum} ${unit}`,
    `Discount ${percentage} from ${minimum} ${unit}`,
  );
}

export function priceConditionsDraft(
  conditions: SourcePrice["conditions"],
  locale: Locale = "en",
): PriceConditionsDraft {
  if (!conditions) return emptyPriceConditions;
  const separator = locale === "de" ? "," : ".";
  const inputQuantity = (value = "") => value.replace(".", separator);
  return {
    minOrderQuantity: inputQuantity(conditions.minOrderQuantity),
    orderMultiple: inputQuantity(conditions.orderMultiple),
    tiers: (conditions.tiers ?? []).map(({ minQuantity, net }, key) => ({
      key,
      minQuantity: inputQuantity(minQuantity),
      amount: priceInputText(net, locale, true),
    })),
    discountTiers: (conditions.discountTiers ?? []).map(
      ({ minQuantity, basisPoints }, key) => ({
        key,
        minQuantity: inputQuantity(minQuantity),
        amount: percentageDigits(basisPoints, separator),
      }),
    ),
  };
}

function basisPoints(input: string) {
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(input)) return undefined;
  const [whole = "", fraction = ""] = input.split(".");
  return Number(whole + fraction.padEnd(2, "0"));
}

export function serializePriceConditions(
  value: PriceConditionsDraft,
  locale: Locale,
):
  | { conditions: SourcePrice["conditions"]; error?: never }
  | { conditions?: never; error: string } {
  const L = label(locale);
  const minimum = decimal(value.minOrderQuantity);
  const multiple = decimal(value.orderMultiple);
  const { tiers, discountTiers } = value;
  if (!minimum && !multiple && !tiers.length && !discountTiers.length)
    return { conditions: undefined };

  const result = sourcePriceConditions.safeParse({
    ...(minimum && { minOrderQuantity: minimum }),
    ...(multiple && { orderMultiple: multiple }),
    ...(tiers.length && {
      tiers: tiers.map(({ minQuantity, amount }) => ({
        minQuantity: decimal(minQuantity),
        net: decimal(amount),
      })),
    }),
    ...(discountTiers.length && {
      discountTiers: discountTiers.map(({ minQuantity, amount }) => ({
        minQuantity: decimal(minQuantity),
        basisPoints: basisPoints(decimal(amount)),
      })),
    }),
  });
  if (result.success) return { conditions: result.data };

  const field = result.error.issues[0]?.path[0];
  if (field === "discountTiers")
    return {
      error: L(
        "Rabattstaffeln erfordern aufsteigende Mengen größer als null und einen Rabatt von 0,01 bis 100 Prozent.",
        "Discount tiers require increasing quantities above zero and a discount from 0.01 to 100 percent.",
      ),
    };
  if (field === "tiers")
    return {
      error: L(
        "Staffelmengen müssen größer als null sein und aufsteigend eingegeben werden.",
        "Tier quantities must be positive and in increasing order.",
      ),
    };
  return {
    error: L(
      "Mindestbestellmenge und Bestellvielfaches müssen gültige Mengen größer als null sein.",
      "Minimum order quantity and order multiple must be valid quantities greater than zero.",
    ),
  };
}

function PriceTierFields({
  tiers,
  onChange,
  disabled,
  percentage = false,
  locale,
}: {
  tiers: TierDraft[];
  onChange: (tiers: TierDraft[]) => void;
  disabled: boolean;
  percentage?: boolean;
  locale: Locale;
}) {
  const L = label(locale);
  const tierToFocus = useRef<number | null>(null);
  const addTierButton = useRef<HTMLButtonElement>(null);

  function addTier() {
    const key =
      tiers.reduce((maximum, tier) => Math.max(maximum, tier.key), -1) + 1;
    tierToFocus.current = key;
    onChange([...tiers, { key, minQuantity: "", amount: "" }]);
  }

  function updateTier(key: number, patch: Partial<Omit<TierDraft, "key">>) {
    onChange(
      tiers.map((tier) => (tier.key === key ? { ...tier, ...patch } : tier)),
    );
  }

  function removeTier(index: number) {
    const remaining = tiers.filter((_, position) => position !== index);
    tierToFocus.current =
      (remaining[index] ?? remaining[index - 1])?.key ?? null;
    onChange(remaining);
    if (!remaining.length) addTierButton.current?.focus();
  }

  return (
    <fieldset
      className={`${styles.stack} ${styles.conditionGroup}`}
      disabled={disabled}
    >
      <legend>
        {percentage
          ? L("Rabattstaffeln", "Discount tiers")
          : L("Preisstaffeln", "Price tiers")}
      </legend>
      {tiers.length > 0 && (
        <>
          <p className="field-hint">
            {percentage
              ? L(
                  "Der Mengenrabatt gilt für den Basisnettopreis. Ein passender Staffelnettopreis hat Vorrang.",
                  "The quantity discount applies to the base net price. A qualifying tier net price takes precedence.",
                )
              : L(
                  "Unterhalb der ersten Staffelmenge gilt der Nettopreis oben.",
                  "Below the first tier quantity, the net price above applies.",
                )}
          </p>
          <ol className={`${styles.stack} ${styles.tierRows}`}>
            {tiers.map((tier, index) => (
              <li key={tier.key} className={styles.stack}>
                <div className={styles.formGrid}>
                  <label className={styles.field}>
                    <span className="field-label">
                      {percentage
                        ? L("Rabatt ab Menge", "Discount from quantity")
                        : L("Ab Menge", "From quantity")}{" "}
                      {index + 1}
                    </span>
                    <Input
                      {...decimalInput}
                      required
                      value={tier.minQuantity}
                      ref={(input) => {
                        if (input && tierToFocus.current === tier.key) {
                          tierToFocus.current = null;
                          input.focus();
                        }
                      }}
                      onChange={(event) =>
                        updateTier(tier.key, {
                          minQuantity: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    <span className="field-label">
                      {percentage
                        ? L("Rabatt in Prozent", "Discount percentage")
                        : L("Staffelnettopreis", "Tier net price")}{" "}
                      {index + 1}
                    </span>
                    <Input
                      {...decimalInput}
                      maxLength={percentage ? 6 : decimalInput.maxLength}
                      pattern={
                        percentage ? percentagePattern : priceDecimalPattern
                      }
                      required
                      value={tier.amount}
                      onChange={(event) =>
                        updateTier(tier.key, { amount: event.target.value })
                      }
                    />
                  </label>
                </div>
                <div>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => removeTier(index)}
                  >
                    {percentage
                      ? L("Rabattstaffel entfernen", "Remove discount tier")
                      : L("Staffel entfernen", "Remove tier")}{" "}
                    {index + 1}
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
      <div>
        <Button
          ref={addTierButton}
          type="button"
          variant="outline"
          disabled={tiers.length >= tierLimit}
          onClick={addTier}
        >
          {percentage
            ? L("Rabattstaffel hinzufügen", "Add discount tier")
            : L("Staffel hinzufügen", "Add tier")}
        </Button>
      </div>
    </fieldset>
  );
}

export function SupplierPriceConditionsEditor({
  value,
  onChange,
  disabled,
  locale,
  hideMinimum = false,
}: {
  value: PriceConditionsDraft;
  onChange: (value: PriceConditionsDraft) => void;
  disabled: boolean;
  locale: Locale;
  hideMinimum?: boolean;
}) {
  const L = label(locale);
  return (
    <>
      <fieldset
        className={`${styles.formGrid} ${styles.conditionGroup}`}
        disabled={disabled}
      >
        <legend>{L("Bestellmengen", "Order quantities")}</legend>
        {!hideMinimum && (
          <label className={styles.field}>
            <span className="field-label">
              {L("Mindestbestellmenge", "Minimum order quantity")}
            </span>
            <Input
              {...decimalInput}
              value={value.minOrderQuantity}
              onChange={(event) =>
                onChange({ ...value, minOrderQuantity: event.target.value })
              }
            />
          </label>
        )}
        <label className={styles.field}>
          <span className="field-label">
            {L("Bestellvielfaches", "Order multiple")}
          </span>
          <Input
            {...decimalInput}
            value={value.orderMultiple}
            onChange={(event) =>
              onChange({ ...value, orderMultiple: event.target.value })
            }
          />
        </label>
      </fieldset>
      <PriceTierFields
        tiers={value.tiers}
        onChange={(tiers) => onChange({ ...value, tiers })}
        disabled={disabled}
        locale={locale}
      />
      <PriceTierFields
        percentage
        tiers={value.discountTiers}
        onChange={(discountTiers) => onChange({ ...value, discountTiers })}
        disabled={disabled}
        locale={locale}
      />
    </>
  );
}

export function SupplierPriceConditions({
  price,
  locale,
}: {
  price: SourcePrice;
  locale: Locale;
}) {
  const L = label(locale);
  const {
    minOrderQuantity,
    orderMultiple,
    tiers = [],
    discountTiers = [],
  } = price.conditions ?? {};
  const unit = formatPriceUnit(price.unitCode, locale);
  return (
    <div className={styles.stack}>
      {(minOrderQuantity || orderMultiple) && (
        <dl className={`${styles.formGrid} ${styles.priceRevisionDetails}`}>
          {minOrderQuantity && (
            <div className={styles.field}>
              <dt className="field-label">
                {L("Mindestbestellmenge", "Minimum order quantity")}
              </dt>
              <dd>
                {formatPriceQuantity(minOrderQuantity, locale)} {unit}
              </dd>
            </div>
          )}
          {orderMultiple && (
            <div className={styles.field}>
              <dt className="field-label">
                {L("Bestellvielfaches", "Order multiple")}
              </dt>
              <dd>
                {formatPriceQuantity(orderMultiple, locale)} {unit}
              </dd>
            </div>
          )}
        </dl>
      )}
      {tiers.length > 0 && (
        <ul
          className={styles.sourceList}
          aria-label={L("Preisstaffeln", "Price tiers")}
        >
          {tiers.map(({ minQuantity, net }) => (
            <li className={styles.sourceRow} key={minQuantity}>
              <span>
                {L("Ab", "From")} {formatPriceQuantity(minQuantity, locale)}{" "}
                {unit}
              </span>
              <span>
                {formatPrice(net, price.currency, locale, true)} / {unit}
              </span>
            </li>
          ))}
        </ul>
      )}
      {discountTiers.length > 0 && (
        <ul
          className={styles.sourceList}
          aria-label={L("Rabattstaffeln", "Discount tiers")}
        >
          {discountTiers.map(({ minQuantity, basisPoints }) => (
            <li className={styles.sourceRow} key={minQuantity}>
              <span>
                {L("Rabatt ab", "Discount from")}{" "}
                {formatPriceQuantity(minQuantity, locale)} {unit}
              </span>
              <span>{formatSupplierDiscount(basisPoints, locale)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
