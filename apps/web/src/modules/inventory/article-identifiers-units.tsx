import { useId } from "react";
import { Button, Checkbox, Field, FieldHint, FieldLabel, Input, Select } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  articleUnitRoles,
  identifierKinds,
  type ArticleUnitRole,
  type IdentifierKind,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { InventoryUnit } from "./api";
import type {
  ArticleUnitDraft,
  IdentifierDraft,
} from "./article-draft-collections";
import { unitLabel, unitLabelForCode } from "./unit-label";
import styles from "./article-details.module.css";

type Localize = (de: string, en: string) => string;

function kinds(L: Localize): Record<IdentifierKind, string> {
  return {
    gtin: "GTIN",
    ean: "EAN",
    upc: "UPC",
    internal_barcode: L("Interner Barcode", "Internal barcode"),
    alternate_sku: L("Alternative Artikelnummer", "Alternative SKU"),
    external_code: L("Externe Kennung", "External identifier"),
  };
}

function roles(L: Localize): Record<ArticleUnitRole, string> {
  return {
    sale: L("Verkauf", "Sale"),
    purchase: L("Einkauf", "Purchase"),
    packaging: L("Verpackung", "Packaging"),
  };
}

export function ArticleIdentifiers({
  rows,
  units,
  onChange,
  write,
  saving,
  L,
  locale,
  catalog,
  fieldId,
  errorId,
}: {
  rows: IdentifierDraft[];
  units: ArticleUnitDraft[];
  onChange: (rows: IdentifierDraft[]) => void;
  write: boolean;
  saving: boolean;
  L: Localize;
  locale: Locale;
  catalog: readonly InventoryUnit[];
  fieldId: string;
  errorId?: string;
}) {
  const id = useId();
  const labels = kinds(L);
  const packagingCodes = units
    .filter((row) => row.unitCode && row.roles.includes("packaging"))
    .map((row) => row.unitCode);
  function update(key: string, patch: Partial<IdentifierDraft>) {
    onChange(
      rows.map((row) => (row.clientKey === key ? { ...row, ...patch } : row)),
    );
  }
  return (
    <fieldset
      id={fieldId}
      className={styles.editableGroup}
      tabIndex={-1}
      aria-invalid={errorId ? true : undefined}
      aria-describedby={errorId}
    >
      <legend>{L("Alternative Kennungen", "Alternative identifiers")}</legend>
      {rows.length ? (
        <div className={styles.stack}>
          {rows.map((row, index) => {
            const rowId = `${id}-${row.clientKey}`;
            return write ? (
              <fieldset key={row.clientKey} className={styles.editableGroup}>
                <legend>
                  {L("Kennung", "Identifier")} {index + 1}
                </legend>
                <div className={styles.formGrid}>
                  <Field>
                    <FieldLabel htmlFor={`${rowId}-kind`}>
                      {L("Typ", "Identifier type")}
                    </FieldLabel>
                    <Select
                      id={`${rowId}-kind`}
                      value={row.kind}
                      disabled={saving}
                      onChange={(event) =>
                        update(row.clientKey, {
                          kind: event.currentTarget.value as IdentifierKind,
                        })
                      }
                    >
                      {identifierKinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {labels[kind]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${rowId}-code`}>
                      {L("Wert", "Code")}
                    </FieldLabel>
                    <Input
                      id={`${rowId}-code`}
                      value={row.value}
                      autoComplete="off"
                      maxLength={320}
                      inputMode={
                        ["gtin", "ean", "upc"].includes(row.kind)
                          ? "numeric"
                          : "text"
                      }
                      disabled={saving}
                      onChange={(event) =>
                        update(row.clientKey, {
                          value: event.currentTarget.value,
                        })
                      }
                    />
                  </Field>
                  {(packagingCodes.length > 0 || row.unitCode) && (
                    <Field>
                      <FieldLabel htmlFor={`${rowId}-unit`}>
                        {L("Verpackungseinheit", "Packaging unit")}
                      </FieldLabel>
                      <Select
                        id={`${rowId}-unit`}
                        value={row.unitCode ?? ""}
                        disabled={saving}
                        onChange={(event) =>
                          update(row.clientKey, {
                            unitCode: event.currentTarget.value || null,
                          })
                        }
                      >
                        <option value="">
                          {L("Ohne Verpackung", "No packaging unit")}
                        </option>
                        {row.unitCode &&
                          !packagingCodes.includes(row.unitCode) && (
                            <option value={row.unitCode} disabled>
                              {unitLabelForCode(row.unitCode, locale, catalog)}
                            </option>
                          )}
                        {packagingCodes.map((code) => (
                          <option key={code} value={code}>
                            {unitLabelForCode(code, locale, catalog)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                </div>
                <div className={styles.actions}>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() =>
                      onChange(
                        rows.filter((item) => item.clientKey !== row.clientKey),
                      )
                    }
                  >
                    {L("Kennung entfernen", "Remove identifier")}
                  </Button>
                </div>
              </fieldset>
            ) : (
              <dl className={styles.facts} key={row.clientKey}>
                <div>
                  <dt>{labels[row.kind]}</dt>
                  <dd>{row.value}</dd>
                </div>
                {row.unitCode && (
                  <div>
                    <dt>{L("Verpackungseinheit", "Packaging unit")}</dt>
                    <dd>{unitLabelForCode(row.unitCode, locale, catalog)}</dd>
                  </div>
                )}
              </dl>
            );
          })}
        </div>
      ) : (
        <p>
          {L("Keine alternativen Kennungen.", "No alternative identifiers.")}
        </p>
      )}
      {write && (
        <div className={styles.actions}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() =>
              onChange([
                ...rows,
                {
                  clientKey: crypto.randomUUID(),
                  kind: "internal_barcode",
                  value: "",
                  unitCode: null,
                },
              ])
            }
          >
            {L("Kennung hinzufügen", "Add identifier")}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

export function ArticleUnits({
  rows,
  baseUnitCode,
  legacyUnit,
  catalog,
  onChange,
  write,
  saving,
  locale,
  L,
  fieldId,
  errorId,
}: {
  rows: ArticleUnitDraft[];
  baseUnitCode: string | null;
  legacyUnit: string;
  catalog: InventoryUnit[];
  onChange: (rows: ArticleUnitDraft[]) => void;
  write: boolean;
  saving: boolean;
  locale: Locale;
  L: Localize;
  fieldId: string;
  errorId?: string;
}) {
  const id = useId();
  const choices = new Map(catalog.map((unit) => [unit.code, unit]));
  const roleLabels = roles(L);
  const baseUnit = baseUnitCode ? choices.get(baseUnitCode) : undefined;
  const displayUnit = (code: string) => unitLabelForCode(code, locale, catalog);
  function usableUnits(except?: string) {
    const physicalDimension =
      baseUnit?.dimension === "package"
        ? rows
            .filter((row) => row.clientKey !== except)
            .map((row) => choices.get(row.unitCode)?.dimension)
            .find((dimension) => dimension && dimension !== "package")
        : baseUnit?.dimension;
    return catalog.filter(
      (unit) =>
        unit.code !== baseUnitCode &&
        (!physicalDimension ||
          unit.dimension === physicalDimension ||
          unit.dimension === "package"),
    );
  }
  const canEdit = write && !!baseUnitCode && !!baseUnit;
  function update(key: string, patch: Partial<ArticleUnitDraft>) {
    onChange(
      rows.map((row) => (row.clientKey === key ? { ...row, ...patch } : row)),
    );
  }
  return (
    <fieldset
      id={fieldId}
      className={styles.editableGroup}
      tabIndex={-1}
      aria-invalid={errorId ? true : undefined}
      aria-describedby={errorId}
    >
      <legend>{L("Zusätzliche Mengeneinheiten", "Additional units")}</legend>
      <FieldHint>
        {baseUnit
          ? L(
              `Basiseinheit: ${unitLabel(baseUnit, locale)}`,
              `Base unit: ${unitLabel(baseUnit, locale)}`,
            )
          : L(
              `Bestehende Einheit: ${displayUnit(legacyUnit)}`,
              `Existing unit: ${displayUnit(legacyUnit)}`,
            )}
      </FieldHint>
      {!baseUnitCode && (
        <p>
          {L(
            "Diese Alteinheit hat keine Zuordnung im Einheitenstamm. Für sie können keine Umrechnungen hinterlegt werden.",
            "This legacy unit has no catalog mapping. Conversions cannot be set for it.",
          )}
        </p>
      )}
      {rows.length ? (
        <div className={styles.stack}>
          {rows.map((row, index) => {
            const rowId = `${id}-${row.clientKey}`;
            const chosen = choices.get(row.unitCode);
            const packaging =
              chosen &&
              (chosen.dimension === "package" ||
                baseUnit?.dimension === "package");
            const alternatives = usableUnits(row.clientKey).filter(
              ({ code }) =>
                code === row.unitCode ||
                !rows.some((other) => other.unitCode === code),
            );
            return canEdit ? (
              <fieldset key={row.clientKey} className={styles.editableGroup}>
                <legend>
                  {L("Umrechnung", "Conversion")} {index + 1}
                </legend>
                <Field>
                  <FieldLabel htmlFor={`${rowId}-unit`}>
                    {L("Einheit", "Unit")}
                  </FieldLabel>
                  <Select
                    id={`${rowId}-unit`}
                    value={row.unitCode}
                    disabled={saving || row.clientKey === row.unitCode}
                    onChange={(event) =>
                      update(row.clientKey, {
                        unitCode: event.currentTarget.value,
                        numerator: "",
                        denominator: "",
                      })
                    }
                  >
                    <option value="">
                      {L("Einheit auswählen", "Select a unit")}
                    </option>
                    {row.unitCode &&
                      !alternatives.some(
                        ({ code }) => code === row.unitCode,
                      ) && <option value={row.unitCode}>{displayUnit(row.unitCode)}</option>}
                    {alternatives.map((unit) => (
                      <option key={unit.code} value={unit.code}>
                        {unitLabel(unit, locale)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <fieldset className={styles.unitRoles}>
                  <legend className="field-label">
                    {L("Verwendung", "Usage")}
                  </legend>
                  {articleUnitRoles.map((role) => (
                    <label className={styles.categoryChoice} key={role}>
                      <Checkbox
                        checked={row.roles.includes(role)}
                        disabled={saving}
                        onChange={(event) =>
                          update(row.clientKey, {
                            roles: event.currentTarget.checked
                              ? [...row.roles, role]
                              : row.roles.filter((item) => item !== role),
                          })
                        }
                      />
                      {roleLabels[role]}
                    </label>
                  ))}
                </fieldset>
                {packaging ? (
                  <div className={styles.formGrid}>
                    <Field>
                      <FieldLabel htmlFor={`${rowId}-numerator`}>
                        {L("Zähler", "Numerator")}
                      </FieldLabel>
                      <Input
                        id={`${rowId}-numerator`}
                        inputMode="numeric"
                        maxLength={18}
                        disabled={saving}
                        value={row.numerator}
                        onChange={(event) =>
                          update(row.clientKey, {
                            numerator: event.currentTarget.value,
                          })
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`${rowId}-denominator`}>
                        {L("Nenner", "Denominator")}
                      </FieldLabel>
                      <Input
                        id={`${rowId}-denominator`}
                        inputMode="numeric"
                        maxLength={18}
                        disabled={saving}
                        value={row.denominator}
                        onChange={(event) =>
                          update(row.clientKey, {
                            denominator: event.currentTarget.value,
                          })
                        }
                      />
                    </Field>
                  </div>
                ) : (
                  chosen && (
                    <FieldHint>
                      {row.numerator && row.denominator
                        ? `1 ${displayUnit(row.unitCode)} = ${row.numerator}/${row.denominator} ${displayUnit(baseUnitCode ?? legacyUnit)}`
                        : L(
                            "Der Faktor ergibt sich aus dem Einheitenstamm.",
                            "The ratio is derived from the unit catalog.",
                          )}
                    </FieldHint>
                  )
                )}
                <div className={styles.actions}>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() =>
                      onChange(
                        rows.filter((item) => item.clientKey !== row.clientKey),
                      )
                    }
                  >
                    {L("Einheit entfernen", "Remove unit")}
                  </Button>
                </div>
              </fieldset>
            ) : (
              <dl className={styles.facts} key={row.clientKey}>
                <div>
                  <dt>{displayUnit(row.unitCode)}</dt>
                  <dd>
                    {row.roles.map((role) => roleLabels[role]).join(", ")}
                  </dd>
                </div>
                <div>
                  <dt>{L("Umrechnung", "Conversion")}</dt>
                  <dd>{`1 ${displayUnit(row.unitCode)} = ${row.numerator}/${row.denominator} ${displayUnit(baseUnitCode ?? legacyUnit)}`}</dd>
                </div>
              </dl>
            );
          })}
        </div>
      ) : (
        <p>{L("Keine weiteren Einheiten.", "No additional units.")}</p>
      )}
      {canEdit &&
        usableUnits().some(
          ({ code }) => !rows.some((row) => row.unitCode === code),
        ) && (
          <div className={styles.actions}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() =>
                onChange([
                  ...rows,
                  {
                    clientKey: crypto.randomUUID(),
                    unitCode: "",
                    roles: [],
                    numerator: "",
                    denominator: "",
                  },
                ])
              }
            >
              {L("Einheit hinzufügen", "Add unit")}
            </Button>
          </div>
        )}
    </fieldset>
  );
}
