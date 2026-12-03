"use client";

import { useRef } from "react";
import { Button, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { SourcePrice } from "../../../../../packages/schemas/src/purchasing";
import { label } from "./requests";
import priceStyles from "./supplier-prices.module.css";
import styles from "./supplier-workspace.module.css";

type TierDraft = {
  key: number;
  minQuantity: string;
  net: string;
};

export type PriceConditionsDraft = {
  minOrderQuantity: string;
  orderMultiple: string;
  tiers: TierDraft[];
};

export const emptyPriceConditions: PriceConditionsDraft = {
  minOrderQuantity: "",
  orderMultiple: "",
  tiers: [],
};

export const priceDecimalPattern = "[0-9]{1,12}([.,][0-9]{1,6})?";

const tierLimit = 20;

export function SupplierPriceConditionsEditor({
  value,
  onChange,
  disabled,
  locale,
}: {
  value: PriceConditionsDraft;
  onChange: (value: PriceConditionsDraft) => void;
  disabled: boolean;
  locale: Locale;
}) {
  const L = label(locale);
  const nextTier = useRef(0);
  const tierToFocus = useRef<number | null>(null);
  const addTierButton = useRef<HTMLButtonElement>(null);

  function addTier() {
    const key = nextTier.current++;
    tierToFocus.current = key;
    onChange({
      ...value,
      tiers: [...value.tiers, { key, minQuantity: "", net: "" }],
    });
  }

  function updateTier(key: number, patch: Partial<Omit<TierDraft, "key">>) {
    onChange({
      ...value,
      tiers: value.tiers.map((tier) =>
        tier.key === key ? { ...tier, ...patch } : tier,
      ),
    });
  }

  function removeTier(index: number) {
    const remaining = value.tiers.filter((_, position) => position !== index);
    tierToFocus.current =
      (remaining[index] ?? remaining[index - 1])?.key ?? null;
    onChange({ ...value, tiers: remaining });
    if (!remaining.length) addTierButton.current?.focus();
  }

  const decimalInput = {
    type: "text",
    inputMode: "decimal",
    maxLength: 19,
    pattern: priceDecimalPattern,
  } as const;

  return (
    <>
      <fieldset
        className={`${styles.formGrid} ${priceStyles.conditionGroup}`}
        disabled={disabled}
      >
        <legend>{L("Bestellmengen", "Order quantities")}</legend>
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
      <fieldset
        className={`${styles.stack} ${priceStyles.conditionGroup}`}
        disabled={disabled}
      >
        <legend>{L("Preisstaffeln", "Price tiers")}</legend>
        {value.tiers.length > 0 && (
          <>
            <p className="field-hint">
              {L(
                "Unter der ersten Staffelschwelle gilt der Nettopreis oben.",
                "Below the first tier quantity, the net price above applies.",
              )}
            </p>
            <ol className={`${styles.stack} ${priceStyles.tierRows}`}>
              {value.tiers.map((tier, index) => (
                <li key={tier.key} className={styles.stack}>
                  <div className={styles.formGrid}>
                    <label className={styles.field}>
                      <span className="field-label">
                        {L("Ab Menge", "From quantity")} {index + 1}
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
                        {L("Staffelnettopreis", "Tier net price")} {index + 1}
                      </span>
                      <Input
                        {...decimalInput}
                        required
                        value={tier.net}
                        onChange={(event) =>
                          updateTier(tier.key, { net: event.target.value })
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
                      {L("Staffel entfernen", "Remove tier")} {index + 1}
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
            disabled={value.tiers.length >= tierLimit}
            onClick={addTier}
          >
            {L("Staffel hinzufügen", "Add tier")}
          </Button>
        </div>
      </fieldset>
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
  } = price.conditions ?? {};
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
                {minOrderQuantity} {price.unitCode}
              </dd>
            </div>
          )}
          {orderMultiple && (
            <div className={styles.field}>
              <dt className="field-label">
                {L("Bestellvielfaches", "Order multiple")}
              </dt>
              <dd>
                {orderMultiple} {price.unitCode}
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
                {L("Ab", "From")} {minQuantity} {price.unitCode}
              </span>
              <span>
                {net} {price.currency} / {price.unitCode}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
