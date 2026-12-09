import { useId, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Alert,
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post, useMutation } from "@/lib/api";
import type { StudioControlText } from "@/platform/studio/layout-runtime";
import type { Locale } from "@/lib/i18n";
import type { ArticleDetail, ArticleMakerReference } from "./api";
import type { ArticleDraft } from "./article-drafts";
import { useInventoryQuery } from "./use-inventory-query";

type Catalog = "manufacturers" | "brands";
type Localize = (de: string, en: string) => string;

export function ArticleMakerPicker({
  base,
  catalog,
  id,
  label,
  value,
  selected,
  onChange,
  locale,
  inactive = false,
  disabled = false,
  manufacturerId,
  errorId,
  helpText,
}: {
  base: string;
  catalog: Catalog;
  id: string;
  label: string;
  value: string | null;
  selected?: ArticleMakerReference | null;
  onChange: (choice: ArticleMakerReference | null) => void;
  locale: Locale;
  inactive?: boolean;
  disabled?: boolean;
  manufacturerId?: string;
  errorId?: string;
  helpText?: string;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [search, setSearch] = useState("");
  const params = new URLSearchParams({ pageSize: "30" });
  if (!inactive) params.set("active", "true");
  if (search.trim()) params.set("q", search.trim());
  if (manufacturerId) params.set("manufacturerId", manufacturerId);
  const list = useInventoryQuery<{ items: ArticleMakerReference[] }>(
    `${base}/${catalog}?${params}`,
  );
  const listed = list.data?.items ?? [];
  const fallback = useInventoryQuery<ArticleMakerReference>(
    value && selected?.id !== value && !listed.some(({ id }) => id === value)
      ? `${base}/${catalog}/${encodeURIComponent(value)}`
      : null,
  );
  const current = selected?.id === value ? selected : fallback.data;
  const choices =
    current && !listed.some(({ id }) => id === current.id)
      ? [current, ...listed]
      : listed;

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        type="search"
        aria-label={L(`${label} durchsuchen`, `Search choices for ${label}`)}
        maxLength={160}
        value={search}
        disabled={disabled}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      <select
        className="input"
        id={id}
        disabled={disabled}
        value={value ?? ""}
        aria-invalid={Boolean(errorId) || undefined}
        aria-describedby={errorId ?? (helpText ? id + "-hint" : undefined)}
        onChange={(event) =>
          onChange(
            choices.find((choice) => choice.id === event.currentTarget.value) ??
              null,
          )
        }
      >
        <option value="">{L("Keine Auswahl", "No selection")}</option>
        {value && !choices.some(({ id }) => id === value) && (
          <option value={value} disabled>
            {L("Auswahl wird geladen …", "Loading selection…")}
          </option>
        )}
        {choices.map((choice) => (
          <option
            key={choice.id}
            value={choice.id}
            disabled={!inactive && !choice.active}
          >
            {choice.name}
            {!choice.active ? L(" · Inaktiv", " · Inactive") : ""}
          </option>
        ))}
      </select>
      {helpText && <p className="field-hint" id={id + "-hint"}>{helpText}</p>}
      {list.error && (
        <Alert kind="error">
          {L(
            "Die Auswahlliste konnte nicht geladen werden.",
            "The choices could not be loaded.",
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => list.refresh()}
          >
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      )}
    </Field>
  );
}

function CreateMakerDialog({
  base,
  catalog,
  locale,
  onClose,
  onCreated,
}: {
  base: string;
  catalog: Catalog;
  locale: Locale;
  onClose: () => void;
  onCreated: (choice: ArticleMakerReference) => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const mutation = useMutation();
  const [name, setName] = useState("");
  const manufacturer = catalog === "manufacturers";
  const title = manufacturer
    ? L("Hersteller anlegen", "Create manufacturer")
    : L("Marke anlegen", "Create brand");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const trimmed = name.trim();
    if (!trimmed) return;
    const created = await mutation.run(async () => {
      try {
        return await post<ArticleMakerReference>(
          `${base}/${catalog}`,
          manufacturer ? { partnerName: trimmed } : { name: trimmed },
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 409)
          throw new Error(
            L(
              "Der Name ist bereits vorhanden oder ähnlich. Wähle den vorhandenen Eintrag oder verknüpfe den Partner in der Herstellerverwaltung.",
              "This name already exists or is similar. Choose the existing entry or link the partner in manufacturer management.",
            ),
          );
        throw error;
      }
    });
    if (created) onCreated(created);
  }

  return createPortal(
    <Modal
      title={title}
      onClose={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <form
        className="settings-section"
        onSubmit={(event) => void submit(event)}
      >
        <Field>
          <FieldLabel htmlFor={id}>
            {manufacturer
              ? L("Unternehmensname", "Company name")
              : L("Markenname", "Brand name")}
          </FieldLabel>
          <Input
            id={id}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            maxLength={160}
            required
          />
        </Field>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className="settings-actions">
          <Button type="submit" disabled={!name.trim() || mutation.pending}>
            {L("Anlegen", "Create")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={mutation.pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}

export function ArticleMakerFields({
  base,
  article,
  draft,
  id,
  locale,
  write,
  renderLayout,
}: {
  base: string;
  article: ArticleDetail;
  draft: ArticleDraft;
  id: string;
  locale: Locale;
  write: boolean;
  renderLayout?: (render: (
    name: "manufacturer" | "brand" | "manufacturerPartNumber",
    text: StudioControlText,
    editable: boolean,
  ) => ReactNode) => ReactNode;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [creating, setCreating] = useState<Catalog | null>(null);
  const [onlyRelated, setOnlyRelated] = useState(false);
  const error =
    draft.issue && "field" in draft.issue ? draft.issue.field : null;
  const disabled = draft.saving;
  const samePair =
    article.manufacturerId === (draft.manufacturer?.id ?? null) &&
    article.brandId === (draft.brand?.id ?? null);
  const fields = [
    {
      field: "manufacturer",
      catalog: "manufacturers",
      label: L("Hersteller", "Manufacturer"),
      choice: draft.manufacturer,
      change: draft.setManufacturer,
      create: L("Hersteller anlegen", "Create manufacturer"),
    },
    {
      field: "brand",
      catalog: "brands",
      label: L("Marke", "Brand"),
      choice: draft.brand,
      change: draft.setBrand,
      create: L("Marke anlegen", "Create brand"),
    },
  ] as const;

  const mpnLabel = L("Herstellerartikelnummer (HAN/MPN)", "Manufacturer part number (MPN)");
  function renderMaker(
    { field, catalog, choice, change, create }: (typeof fields)[number],
    { label, helpText }: StudioControlText,
  ) {
    return (
      <div key={field} className="field">
        {field === "brand" && draft.manufacturer && (
          <label className="field-label">
            <input
              type="checkbox"
              checked={onlyRelated}
              onChange={(event) => setOnlyRelated(event.currentTarget.checked)}
            />{" "}
            {L("Bekannte Marken dieses Herstellers", "Known brands of this manufacturer")}
          </label>
        )}
        <ArticleMakerPicker
          base={base}
          locale={locale}
          catalog={catalog}
          id={`${id}-${field}`}
          label={label}
          value={choice?.id ?? null}
          selected={choice}
          onChange={change}
          disabled={disabled}
          manufacturerId={field === "brand" && onlyRelated ? draft.manufacturer?.id : undefined}
          errorId={error === field ? `${id}-error` : undefined}
          helpText={helpText}
        />
        <div>
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setCreating(catalog)}>
            {create}
          </Button>
        </div>
      </div>
    );
  }
  function renderMpn({ label, helpText }: StudioControlText) {
    const inputId = id + "-manufacturerPartNumber";
    return (
      <Field>
        <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
        <Input
          id={inputId}
          value={draft.manufacturerPartNumber}
          maxLength={160}
          disabled={disabled}
          aria-invalid={error === "manufacturerPartNumber" || undefined}
          aria-describedby={error === "manufacturerPartNumber" ? `${id}-error` : helpText ? inputId + "-hint" : undefined}
          onChange={(event) => draft.setManufacturerPartNumber(event.currentTarget.value)}
        />
        {helpText && <p className="field-hint" id={inputId + "-hint"}>{helpText}</p>}
      </Field>
    );
  }
  function makerValue(choice: ArticleMakerReference | null) {
    return (choice?.name ?? "—") + (choice?.active === false ? L(" · Inaktiv", " · Inactive") : "");
  }
  function renderStudioControl(field: "manufacturer" | "brand" | "manufacturerPartNumber", text: StudioControlText, editable: boolean) {
    if (editable) {
      if (field === "manufacturerPartNumber") return renderMpn(text);
      return renderMaker(fields[field === "manufacturer" ? 0 : 1], text);
    }
    const value = field === "manufacturerPartNumber"
      ? draft.manufacturerPartNumber || "—"
      : makerValue(draft[field]);
    return (
      <Field>
        <dl>
          <dt className="field-label">{text.label}</dt>
          <dd>{value}</dd>
        </dl>
        {text.helpText && <p className="field-hint">{text.helpText}</p>}
      </Field>
    );
  }

  return (
    <section aria-label={renderLayout ? L("Stammdatenlayout", "Master data layout") : L("Hersteller und Marke", "Manufacturer and brand")}>
      {renderLayout ? renderLayout(renderStudioControl) : write ? (
        <FieldGroup>
          {fields.map((field) => renderMaker(field, { label: field.label }))}
          {renderMpn({ label: mpnLabel })}
        </FieldGroup>
      ) : (
        <dl>
          {fields.map(({ label, choice }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{makerValue(choice)}</dd>
            </div>
          ))}
          <div>
            <dt>{mpnLabel}</dt>
            <dd>{draft.manufacturerPartNumber || "—"}</dd>
          </div>
        </dl>
      )}
      {samePair && article.brandManufacturerMismatch && (
        <Alert kind="warning">
          {L(
            "Für diese Marke sind andere Hersteller hinterlegt. Die Artikelzuordnungen wurden unabhängig gespeichert.",
            "Other manufacturers are recorded for this brand. The item assignments were saved independently.",
          )}
        </Alert>
      )}
      {creating && (
        <CreateMakerDialog
          base={base}
          catalog={creating}
          locale={locale}
          onClose={() => setCreating(null)}
          onCreated={(choice) => {
            if (creating === "manufacturers") draft.setManufacturer(choice);
            else draft.setBrand(choice);
            setCreating(null);
          }}
        />
      )}
    </section>
  );
}
