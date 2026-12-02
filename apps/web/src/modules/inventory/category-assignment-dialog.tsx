import { useId, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Modal,
} from "@/components/ui/primitives";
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
}: {
  locale: Locale;
  article: ArticleDetail;
  categories: ArticleCategory[];
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onAssign: (categoryId: string) => void;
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
    >
      <form className="settings-section" onSubmit={submit}>
        <Field>
          <FieldLabel htmlFor={inputId}>
            {L("Zielkategorie", "Target category")}
          </FieldLabel>
          <select
            id={inputId}
            className="input"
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
          </select>
        </Field>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="settings-actions">
          <Button type="submit" disabled={!selectable || pending}>
            {pending
              ? L("Zuordnung läuft …", "Assigning…")
              : L("Zuordnung hinzufügen", "Add assignment")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
