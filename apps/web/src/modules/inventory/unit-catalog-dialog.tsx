"use client";

import { useWorkspace } from "@/components/workspace-context";
import { ErpPageStar } from "@/platform/erp/workspace";
import { PageHead } from "@/platform/ui/collection";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import {
  Alert,
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  unitDimensions,
  type UnitDimension,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import {
  createUnit,
  deleteUnit,
  inventoryPath,
  unitCatalogPath,
  patchUnit,
  type InventoryUnit,
  type UnitCatalog,
} from "./api";
import { InventoryRequestError } from "./inventory-request-error";
import { unitLabel } from "./unit-label";
import { useInventoryAccess } from "./access";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./inventory.module.css";

type Localize = (de: string, en: string) => string;

type CatalogProps = {
  base: string;
  locale: Locale;
  resource: ReturnType<typeof useInventoryQuery<UnitCatalog>>;
};

export function UnitCatalogWorkspace() {
  const { project, locale } = useWorkspace();
  const { write } = useInventoryAccess();
  const base = inventoryPath(project.id);
  const resource = useInventoryQuery<UnitCatalog>(
    write ? unitCatalogPath(base) : null,
  );
  const title = locale === "de" ? "Mengeneinheiten" : "Units of measure";
  return (
    <>
      <PageHead title={title} description="">
        <ErpPageStar />
      </PageHead>
      {write ? (
        <section className="panel" aria-label={title}>
          <div className="p-4">
            <UnitCatalogPanel {...{ base, locale, resource }} />
          </div>
        </section>
      ) : (
        <Alert>
          {locale === "de" ? "Zugriff verweigert." : "Access denied."}
        </Alert>
      )}
    </>
  );
}

export function UnitCatalogDialog({
  onClose,
  ...props
}: CatalogProps & { onClose: () => void }) {
  const de = props.locale === "de";
  return (
    <Modal
      title={de ? "Einheiten verwalten" : "Manage units"}
      onClose={onClose}
    >
      <UnitCatalogPanel {...props}>
        <div className={styles.dialogActions}>
          <Button type="button" variant="outline" onClick={onClose}>
            {de ? "Schließen" : "Close"}
          </Button>
        </div>
      </UnitCatalogPanel>
    </Modal>
  );
}

function UnitCatalogPanel({
  base,
  locale,
  resource,
  children,
}: CatalogProps & { children?: ReactNode }) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const [code, setCode] = useState("");
  const items = resource.data?.items ?? [];
  const selected = items.find((unit) => unit.code === code);
  const loading = resource.loading && !resource.data;

  function changed(nextCode: string) {
    setCode(nextCode);
    resource.refresh();
  }

  return (
    <div className={styles.dialogForm}>
      {loading && (
        <Loading label={L("Einheiten werden geladen …", "Loading units…")} />
      )}
      {resource.error && (
        <InventoryRequestError
          error={resource.error}
          locale={locale}
          retry={resource.refresh}
        />
      )}
      {resource.data && !resource.error && (
        <>
          <Field>
            <FieldLabel htmlFor={id}>
              {L("Einheit im Projekt", "Project unit")}
            </FieldLabel>
            <select
              id={id}
              className="input"
              value={code}
              onChange={(event) => setCode(event.currentTarget.value)}
            >
              <option value="">{L("Neue Einheit", "New unit")}</option>
              {code && !selected && <option value={code}>{code}</option>}
              {items.map((unit) => (
                <option value={unit.code} key={unit.code}>
                  {unitLabel(unit, locale)} ({unit.code})
                </option>
              ))}
            </select>
          </Field>
          {(!code || selected) && (
            <UnitEditor
              key={code}
              base={base}
              locale={locale}
              unit={selected}
              onChanged={changed}
            />
          )}
        </>
      )}
      {children}
    </div>
  );
}

function UnitEditor({
  base,
  locale,
  unit,
  onChanged,
}: {
  base: string;
  locale: Locale;
  unit?: InventoryUnit;
  onChanged: (code: string) => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const mutation = useMutation();
  const [dimension, setDimension] = useState<UnitDimension>(
    unit?.dimension ?? "count",
  );
  const [confirm, setConfirm] = useState(false);
  const dimensions: Record<UnitDimension, string> = {
    count: L("Anzahl", "Count"),
    length: L("Länge", "Length"),
    mass: L("Masse", "Mass"),
    volume: L("Volumen", "Volume"),
    time: L("Zeit", "Time"),
    package: L("Verpackung", "Package"),
  };
  const references = {
    count: L("Stück", "piece"),
    length: L("Meter", "metre"),
    mass: L("Kilogramm", "kilogram"),
    volume: L("Liter", "litre"),
    time: L("Stunde", "hour"),
  };

  function readableError(error: unknown) {
    if (error instanceof ApiError) {
      const messages: Record<string, string> = {
        INVENTORY_UNIT_CONFLICT: L(
          "Dieser Einheiten-Code ist bereits vergeben.",
          "This unit code is already in use.",
        ),
        INVENTORY_UNIT_INVALID: L(
          "Prüfe Code, Bezeichnung und Umrechnungsfaktor.",
          "Check the code, label and conversion ratio.",
        ),
        INVENTORY_UNIT_IN_USE: L(
          "Die Einheit wird bereits verwendet. Nur die Bezeichnung kann bearbeitet werden.",
          "This unit is already in use. Its label can still be edited.",
        ),
        INVENTORY_UNIT_INCOMPATIBLE: L(
          "Der Faktor passt nicht zur Dimension.",
          "This ratio is incompatible with the dimension.",
        ),
      };
      if (messages[error.code]) return new Error(messages[error.code]);
    }
    return error;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = unit?.code ?? String(form.get("code") ?? "").trim();
    const label = String(form.get("label") ?? "").trim();
    const factorNumerator =
      dimension === "package"
        ? null
        : String(form.get("numerator") ?? "").trim();
    const factorDenominator =
      dimension === "package"
        ? null
        : String(form.get("denominator") ?? "").trim();
    const result = await mutation.run(async () => {
      if (
        !code ||
        !label ||
        (dimension !== "package" &&
          ![factorNumerator, factorDenominator].every((part) =>
            /^[1-9][0-9]{0,17}$/.test(part ?? ""),
          ))
      )
        throw new Error(
          L(
            "Gib einen Code, eine Bezeichnung und einen gültigen Faktor ein.",
            "Enter a code, a label and a valid ratio.",
          ),
        );
      const values = { label, dimension, factorNumerator, factorDenominator };
      try {
        return unit
          ? await patchUnit(base, code, values)
          : await createUnit(base, { code, ...values });
      } catch (error) {
        throw readableError(error);
      }
    });
    if (result) onChanged(result.code);
  }

  async function remove() {
    if (!unit) return;
    const succeeded = await mutation.run(async () => {
      try {
        await deleteUnit(base, unit.code);
        return true;
      } catch (error) {
        throw readableError(error);
      }
    });
    if (succeeded) onChanged("");
  }

  if (unit?.builtin)
    return (
      <div className={styles.dialogForm}>
        <p className={styles.help}>
          {L(
            "Diese Standardeinheit ist fest vorgegeben.",
            "This standard unit is predefined.",
          )}
        </p>
        {dimension !== "package" && (
          <p>
            1 {unit.code} = {unit.factorNumerator}/{unit.factorDenominator}{" "}
            {references[dimension]}
          </p>
        )}
      </div>
    );

  return (
    <form
      className={styles.dialogForm}
      onSubmit={(event) => void submit(event)}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={`${id}-code`}>{L("Code", "Code")}</FieldLabel>
          <Input
            id={`${id}-code`}
            name="code"
            required
            maxLength={32}
            defaultValue={unit?.code}
            readOnly={!!unit}
            autoComplete="off"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-label`}>
            {L("Bezeichnung", "Label")}
          </FieldLabel>
          <Input
            id={`${id}-label`}
            name="label"
            required
            maxLength={120}
            defaultValue={unit?.label}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-dimension`}>
            {L("Dimension", "Dimension")}
          </FieldLabel>
          <select
            id={`${id}-dimension`}
            className="input"
            value={dimension}
            onChange={(event) =>
              setDimension(event.currentTarget.value as UnitDimension)
            }
          >
            {unitDimensions.map((value) => (
              <option value={value} key={value}>
                {dimensions[value]}
              </option>
            ))}
          </select>
        </Field>
        {dimension === "package" ? (
          <p className={styles.help}>
            {L(
              "Verpackungsfaktoren werden je Artikel hinterlegt.",
              "Packaging ratios are set per item.",
            )}
          </p>
        ) : (
          <>
            <p className={styles.help}>
              {L(
                `Faktor bezogen auf ${references[dimension]}.`,
                `Ratio relative to ${references[dimension]}.`,
              )}
            </p>
            <Field>
              <FieldLabel htmlFor={`${id}-numerator`}>
                {L("Zähler", "Numerator")}
              </FieldLabel>
              <Input
                id={`${id}-numerator`}
                name="numerator"
                inputMode="numeric"
                maxLength={18}
                required
                defaultValue={unit?.factorNumerator ?? "1"}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-denominator`}>
                {L("Nenner", "Denominator")}
              </FieldLabel>
              <Input
                id={`${id}-denominator`}
                name="denominator"
                inputMode="numeric"
                maxLength={18}
                required
                defaultValue={unit?.factorDenominator ?? "1"}
              />
            </Field>
          </>
        )}
      </FieldGroup>
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      <div className={styles.dialogActions}>
        {unit && !confirm && (
          <Button
            type="button"
            variant="outline"
            disabled={mutation.pending}
            onClick={() => setConfirm(true)}
          >
            {L("Einheit entfernen", "Remove unit")}
          </Button>
        )}
        {!confirm && (
          <Button type="submit" disabled={mutation.pending}>
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : L("Einheit speichern", "Save unit")}
          </Button>
        )}
      </div>
      {unit && confirm && (
        <Alert kind="warning">
          <p>
            {L(
              `Einheit ${unit.label} entfernen?`,
              `Remove unit ${unit.label}?`,
            )}
          </p>
          <div className={styles.dialogActions}>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.pending}
              onClick={() => setConfirm(false)}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
            <Button
              type="button"
              disabled={mutation.pending}
              onClick={() => void remove()}
            >
              {L("Entfernen bestätigen", "Confirm removal")}
            </Button>
          </div>
        </Alert>
      )}
    </form>
  );
}
