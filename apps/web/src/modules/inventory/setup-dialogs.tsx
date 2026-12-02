import { useId, type FormEvent } from "react";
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
import {
  trimInventoryCode,
  isInventoryCode,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import type { Locale } from "@/lib/i18n";
import {
  createArticle,
  createCategory,
  patchCategory,
  type ArticleCategory,
  type ArticleDetail,
  type UnitCatalog,
} from "./api";
import { isArticleEan } from "./article-drafts";
import { categoryParentOptions } from "./category-navigation";
import { InventoryRequestError } from "./inventory-request-error";
import { unitLabel } from "./unit-label";
import type { useInventoryQuery } from "./use-inventory-query";
import styles from "./inventory.module.css";

function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export function CreateArticleDialog({
  base,
  locale,
  locations,
  unitCatalog,
  onClose,
  onCreated,
}: {
  base: string;
  locale: Locale;
  locations: string[];
  unitCatalog: ReturnType<typeof useInventoryQuery<UnitCatalog>>;
  onClose: () => void;
  onCreated: (detail: ArticleDetail) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const mutation = useMutation();
  const id = useId();
  const baseUnitChoices = unitCatalog.data?.items ?? [];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const sku = trimInventoryCode(String(form.get("sku") ?? ""));
    const name = field(form, "name");
    const baseUnitCode = field(form, "baseUnitCode");
    const ean = field(form, "ean");
    const location = field(form, "location");
    const created = await mutation.run(async () => {
      if (
        !isInventoryCode(sku) ||
        !name ||
        !baseUnitChoices.some(({ code }) => code === baseUnitCode)
      )
        throw new Error(
          L(
            "Gib Artikelnummer und Bezeichnung ein und wähle eine Basiseinheit.",
            "Enter a SKU and name, and choose a base unit.",
          ),
        );
      if (!isArticleEan(ean))
        throw new Error(
          L(
            "Gib eine EAN/GTIN mit 8, 12, 13 oder 14 Ziffern und gültiger Prüfziffer ein.",
            "Enter an EAN/GTIN with 8, 12, 13 or 14 digits and a valid check digit.",
          ),
        );
      try {
        return await createArticle(base, {
          sku,
          name,
          baseUnitCode,
          ean: ean || null,
          ...(location && { location }),
        });
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.code === "STOCK_POSITION_CONFLICT"
        )
          throw new Error(
            L(
              "Für diese Artikelnummer existiert an diesem Lagerort bereits eine Bestandsposition.",
              "A stock position already exists for this SKU at this location.",
            ),
          );
        if (error instanceof ApiError) {
          const messages: Record<string, string> = {
            INVENTORY_SKU_CONFLICT: L(
              "Diese Artikelnummer ist im Projekt bereits vergeben.",
              "This SKU is already assigned in this project.",
            ),
            INVENTORY_IDENTIFIER_CONFLICT: L(
              "Diese EAN/GTIN oder Artikelnummer ist im Projekt bereits als Kennung vergeben.",
              "This EAN/GTIN or SKU is already assigned as a code in this project.",
            ),
            INVENTORY_GTIN_INVALID: L(
              "Die EAN/GTIN hat keine gültige Prüfziffer.",
              "The EAN/GTIN has an invalid check digit.",
            ),
            INVENTORY_UNIT_INVALID: L(
              "Wähle eine vorhandene Basiseinheit aus dem Einheitenstamm.",
              "Choose an existing base unit from the unit catalog.",
            ),
          };
          if (messages[error.code]) throw new Error(messages[error.code]);
        }
        throw error;
      }
    });
    if (created) onCreated(created);
  }
  return (
    <Modal title={L("Artikel anlegen", "Create item")} onClose={onClose}>
      <form
        className={styles.dialogForm}
        onSubmit={(event) => void submit(event)}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${id}-sku`}>
              {L("Artikelnummer (SKU)", "SKU")}
            </FieldLabel>
            <Input
              required
              maxLength={320}
              id={`${id}-sku`}
              name="sku"
              autoComplete="off"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>
              {L("Bezeichnung", "Name")}
            </FieldLabel>
            <Input required maxLength={500} id={`${id}-name`} name="name" />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-unit`}>
              {L("Basiseinheit", "Base unit")}
            </FieldLabel>
            {unitCatalog.loading && !baseUnitChoices.length ? (
              <Loading
                label={L("Einheiten werden geladen …", "Loading units…")}
              />
            ) : unitCatalog.error ? (
              <InventoryRequestError
                error={unitCatalog.error}
                locale={locale}
                retry={unitCatalog.refresh}
              />
            ) : (
              <select
                id={`${id}-unit`}
                className="input"
                name="baseUnitCode"
                required
                defaultValue="piece"
              >
                <option value="">
                  {L("Basiseinheit auswählen", "Select a base unit")}
                </option>
                {baseUnitChoices.map((unit) => (
                  <option key={unit.code} value={unit.code}>
                    {unitLabel(unit, locale)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-ean`}>EAN/GTIN</FieldLabel>
            <Input
              id={`${id}-ean`}
              name="ean"
              inputMode="numeric"
              autoComplete="off"
              maxLength={14}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-location`}>
              {L("Lagerort (optional)", "Location (optional)")}
            </FieldLabel>
            <Input
              id={`${id}-location`}
              name="location"
              maxLength={160}
              list={`${id}-locations`}
              aria-describedby={`${id}-location-hint`}
            />
            <datalist id={`${id}-locations`}>
              {locations.map((location) => (
                <option key={location} value={location} />
              ))}
            </datalist>
            <p id={`${id}-location-hint`} className={styles.help}>
              {L(
                "Mit Lagerort wird eine Bestandsposition mit Menge 0 angelegt.",
                "Entering a location creates a stock position with quantity 0.",
              )}
            </p>
          </Field>
        </FieldGroup>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.dialogActions}>
          <Button type="button" variant="outline" onClick={onClose}>
            {L("Abbrechen", "Cancel")}
          </Button>
          <Button
            type="submit"
            disabled={
              mutation.pending || !baseUnitChoices.length || !!unitCatalog.error
            }
          >
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : L("Artikel speichern", "Save item")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function CategoryDialog({
  base,
  locale,
  categories,
  category,
  initialParent,
  onClose,
  onSaved,
}: {
  base: string;
  locale: Locale;
  categories: ArticleCategory[];
  category: ArticleCategory | null;
  initialParent: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const mutation = useMutation();
  const id = useId();
  const parentOptions = categoryParentOptions(
    categories,
    category?.id ?? null,
    locale,
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      name: field(form, "name"),
      parentId: field(form, "parentId") || null,
      sortOrder: Number(field(form, "sortOrder")),
    };
    const saved = await mutation.run(async () => {
      if (!input.name)
        throw new Error(
          L("Gib einen Kategorienamen ein.", "Enter a category name."),
        );
      try {
        return await (category
          ? patchCategory(base, category.id, input)
          : createCategory(base, input));
      } catch (error) {
        if (error instanceof ApiError && error.code === "CATEGORY_CYCLE")
          throw new Error(
            L(
              "Die gewählte übergeordnete Kategorie würde einen Zyklus erzeugen.",
              "The chosen parent category would create a cycle.",
            ),
          );
        throw error;
      }
    });
    if (saved) onSaved();
  }
  return (
    <Modal
      title={
        category
          ? L("Kategorie bearbeiten", "Edit category")
          : L("Kategorie anlegen", "Create category")
      }
      onClose={onClose}
    >
      <form
        className={styles.dialogForm}
        onSubmit={(event) => void submit(event)}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>
              {L("Kategoriename", "Category name")}
            </FieldLabel>
            <Input
              required
              id={`${id}-name`}
              name="name"
              maxLength={500}
              defaultValue={category?.name ?? ""}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-parent`}>
              {L("Übergeordnete Kategorie", "Parent category")}
            </FieldLabel>
            <select
              className="input"
              id={`${id}-parent`}
              name="parentId"
              defaultValue={
                category ? (category.parentId ?? "") : initialParent
              }
            >
              <option value="">
                {L("Keine (oberste Ebene)", "None (top level)")}
              </option>
              {parentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-order`}>
              {L("Reihenfolge", "Position in order")}
            </FieldLabel>
            <Input
              required
              type="number"
              id={`${id}-order`}
              name="sortOrder"
              min={0}
              max={10000}
              step={1}
              defaultValue={category?.sortOrder ?? 0}
              aria-describedby={`${id}-order-hint`}
            />
            <p id={`${id}-order-hint`} className={styles.help}>
              {L(
                "Kleinere Zahlen erscheinen innerhalb derselben Ebene zuerst.",
                "Lower numbers appear first within the same level.",
              )}
            </p>
          </Field>
        </FieldGroup>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.dialogActions}>
          <Button type="button" variant="outline" onClick={onClose}>
            {L("Abbrechen", "Cancel")}
          </Button>
          <Button type="submit" disabled={mutation.pending}>
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : L("Kategorie speichern", "Save category")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
