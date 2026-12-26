import { useId, useState, type FormEvent, type RefObject } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { FormActions } from "@/platform/ui/layout-patterns";
import type { Locale } from "@/lib/i18n";
import type { ArticleCategory, ArticleDetail } from "./api";

export function CategoryAssignmentDialog({
  locale,
  article,
  categories,
  pending,
  error,
  onClose,
  onAssign,
  returnFocus,
}: {
  locale: Locale;
  article: ArticleDetail;
  categories: ArticleCategory[];
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onAssign: (categoryId: string) => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const inputId = useId();
  const [selected, setSelected] = useState("");
  const options = categories.filter(({ effectiveActive }) => effectiveActive);
  const selectable = options.some(({ id }) => id === selected);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectable && !pending) onAssign(selected);
  }

  return (
    <Modal
      title={L("Kategorie zuordnen", "Assign to category")}
      description={`${article.sku} · ${article.name}`}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      <form className="settings-section" onSubmit={submit}>
        <Field>
          <FieldLabel htmlFor={inputId}>
            {L("Zielkategorie", "Target category")}
          </FieldLabel>
          <Select
            id={inputId}
            required
            disabled={pending}
            value={selectable ? selected : ""}
            onChange={(event) => setSelected(event.currentTarget.value)}
          >
            <option value="">
              {L("Kategorie auswählen", "Select a category")}
            </option>
            {options.map(({ id, categoryNumber, name }) => (
              <option key={id} value={id}>
                {categoryNumber} · {name}
              </option>
            ))}
          </Select>
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
        <FormActions>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
          <Button type="submit" disabled={!selectable} loading={pending}>
            {pending
              ? L("Zuordnung läuft …", "Assigning…")
              : L("Zuordnung hinzufügen", "Add assignment")}
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}
