import { useId, type FormEvent } from "react";
import {
  Alert,
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  createArticle,
  createCategory,
  patchCategory,
  type ArticleCategory,
  type ArticleDetail,
} from "./api";
import { isArticleEan } from "./article-drafts";
import { categoryParentOptions } from "./category-navigation";
import styles from "./inventory.module.css";

function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export function CreateArticleDialog({
  base,
  locale,
  locations,
  onClose,
  onCreated,
}: {
  base: string;
  locale: Locale;
  locations: string[];
  onClose: () => void;
  onCreated: (detail: ArticleDetail) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const mutation = useMutation();
  const id = useId();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const sku = field(form, "sku");
    const name = field(form, "name");
    const unit = field(form, "unit");
    const ean = field(form, "ean");
    const location = field(form, "location");
    const created = await mutation.run(async () => {
      if (!sku || !name || !unit)
        throw new Error(
          L(
            "Artikelnummer, Bezeichnung und Einheit sind erforderlich.",
            "Enter a SKU, name and unit.",
          ),
        );
      if (!isArticleEan(ean))
        throw new Error(
          L(
            "EAN/GTIN muss 8, 12, 13 oder 14 Ziffern enthalten.",
            "EAN/GTIN must contain 8, 12, 13 or 14 digits.",
          ),
        );
      try {
        return await createArticle(base, {
          sku,
          name,
          unit,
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
              maxLength={160}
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
              {L("Einheit", "Unit")}
            </FieldLabel>
            <Input
              required
              maxLength={160}
              id={`${id}-unit`}
              name="unit"
              defaultValue={L("Stück", "piece")}
            />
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
          <Button type="submit" disabled={mutation.pending}>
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
