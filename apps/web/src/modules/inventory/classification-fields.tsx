import { useState } from "react";
import { Plus } from "lucide-react";
import {
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { normalizeErpTagName } from "../../../../../packages/module-contracts/src/erp-classification.ts";
import type { ArticleItemGroup, ArticleTag } from "./api";
import type { ArticleDraft } from "./article-drafts";
import {
  classificationListPath,
  classificationPath,
  type ClassificationKind,
  type ClassificationPage,
  type ErpTag,
  type ItemGroup,
} from "./classification-api";
import { TagChips } from "./classification-chips";
import { ClassificationDialog } from "./classification-dialog";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./classification.module.css";

export function ItemGroupPicker({
  base,
  locale,
  id,
  label,
  value,
  selected,
  onChange,
  showInactive = false,
  disabled = false,
  errorId,
}: {
  base: string;
  locale: Locale;
  id: string;
  label: string;
  value: string | null;
  selected?: ArticleItemGroup | null;
  onChange: (choice: ArticleItemGroup | null) => void;
  showInactive?: boolean;
  disabled?: boolean;
  errorId?: string;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [search, setSearch] = useState("");
  const list = useInventoryQuery<ClassificationPage<ItemGroup>>(
    classificationListPath(base, "item-groups", {
      q: search.trim(),
      status: showInactive ? "all" : "active",
      pageSize: 30,
    }),
  );
  const items = list.data?.items ?? [];
  const fallback = useInventoryQuery<ItemGroup>(
    value && selected?.id !== value && !items.some(({ id }) => id === value)
      ? classificationPath(base, "item-groups", value)
      : null,
  );
  const current = selected?.id === value ? selected : fallback.data;
  const choices =
    current && !items.some(({ id }) => id === current.id)
      ? [current, ...items]
      : items;

  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        type="search"
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        aria-label={L("Warengruppen durchsuchen", "Search item groups")}
        value={search}
        maxLength={160}
        disabled={disabled}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      <select
        className="input"
        id={id}
        disabled={disabled}
        value={value ?? ""}
        aria-invalid={Boolean(errorId) || undefined}
        aria-describedby={errorId}
        onChange={(event) => {
          const key = event.currentTarget.value;
          onChange(key ? (choices.find(({ id }) => id === key) ?? null) : null);
        }}
      >
        <option value="">{L("Keine Auswahl", "No selection")}</option>
        {value && !choices.some(({ id }) => id === value) && (
          <option value={value} disabled>
            {fallback.error
              ? L("Auswahl nicht verfügbar", "Selection unavailable")
              : L("Auswahl wird geladen …", "Loading selection…")}
          </option>
        )}
        {choices.map((choice) => (
          <option
            key={choice.id}
            value={choice.id}
            disabled={!choice.active && !showInactive}
          >
            {choice.groupNumber} · {choice.name}
            {!choice.active && L(" · Inaktiv", " · Inactive")}
          </option>
        ))}
      </select>
      {list.error && (
        <InventoryRequestError
          error={list.error}
          retry={list.refresh}
          locale={locale}
        />
      )}
    </Field>
  );
}

export function ArticleTagPicker({
  base,
  locale,
  id,
  label,
  selectedIds,
  onPick,
  showInactive = false,
  disabled = false,
  errorId,
}: {
  base: string;
  locale: Locale;
  id: string;
  label: string;
  selectedIds: string[];
  onPick: (tag: ArticleTag) => void;
  showInactive?: boolean;
  disabled?: boolean;
  errorId?: string;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [search, setSearch] = useState("");
  const list = useInventoryQuery<ClassificationPage<ErpTag>>(
    classificationListPath(base, "article-tags", {
      q: normalizeErpTagName(search),
      status: showInactive ? "all" : "active",
      pageSize: 30,
    }),
  );
  const choices = (list.data?.items ?? []).filter(
    ({ id }) => !selectedIds.includes(id),
  );
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        type="search"
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        aria-label={L("Artikel-Tags durchsuchen", "Search article tags")}
        value={search}
        maxLength={160}
        disabled={disabled}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      <select
        className="input"
        id={id}
        disabled={disabled}
        value=""
        aria-invalid={Boolean(errorId) || undefined}
        aria-describedby={errorId}
        onChange={(event) => {
          const choice = choices.find(
            ({ id }) => id === event.currentTarget.value,
          );
          if (!choice) return;
          onPick(choice);
          setSearch("");
        }}
      >
        <option value="">
          {list.loading
            ? L("Tags werden geladen …", "Loading tags…")
            : L("Tag auswählen", "Choose a tag")}
        </option>
        {choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name}
            {!choice.active && L(" · Inaktiv", " · Inactive")}
          </option>
        ))}
      </select>
      {list.error && (
        <InventoryRequestError
          error={list.error}
          retry={list.refresh}
          locale={locale}
        />
      )}
    </Field>
  );
}

export function ResolvedTagChip({
  base,
  id,
  known,
  locale,
  onRemove,
}: {
  base: string;
  id: string;
  known?: ArticleTag;
  locale: Locale;
  onRemove: () => void;
}) {
  const remote = useInventoryQuery<ErpTag>(
    known ? null : classificationPath(base, "article-tags", id),
  );
  const tag = known ?? remote.data;
  if (tag) return <TagChips tags={[tag]} locale={locale} onRemove={onRemove} />;
  return (
    <span className={styles.chip}>
      {remote.error ? (
        locale === "de" ? (
          "Tag nicht verfügbar"
        ) : (
          "Tag unavailable"
        )
      ) : (
        <Loading
          label={locale === "de" ? "Tag wird geladen …" : "Loading tag…"}
        />
      )}
      <Button type="button" variant="outline" size="sm" onClick={onRemove}>
        {locale === "de" ? "Entfernen" : "Remove"}
      </Button>
    </span>
  );
}

export function ArticleClassificationFields({
  base,
  draft,
  id,
  locale,
  write,
}: {
  base: string;
  draft: ArticleDraft;
  id: string;
  locale: Locale;
  write: boolean;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [creating, setCreating] = useState<ClassificationKind | null>(null);
  const [revision, setRevision] = useState(0);
  const erroredField =
    draft.issue && "field" in draft.issue ? draft.issue.field : null;
  const errorId = `${id}-error`;
  const group = draft.itemGroup;
  const tags = draft.tags;
  const disabled = draft.saving;
  return (
    <fieldset className={styles.classification}>
      <legend>{L("Artikelklassifikation", "Article classification")}</legend>
      <div className={styles.grid}>
        <div className={styles.stack}>
          {write ? (
            <>
              <ItemGroupPicker
                key={revision}
                base={base}
                locale={locale}
                id={`${id}-itemGroup`}
                label={L("Warengruppe", "Item group")}
                value={group?.id ?? null}
                selected={group}
                onChange={draft.setItemGroup}
                disabled={disabled}
                errorId={erroredField === "itemGroup" ? errorId : undefined}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => setCreating("item-groups")}
              >
                <Plus size={16} aria-hidden="true" />
                {L("Warengruppe anlegen", "Create item group")}
              </Button>
            </>
          ) : (
            <Field>
              <span className="field-label">
                {L("Warengruppe", "Item group")}
              </span>
              <span>
                {group
                  ? `${group.groupNumber} · ${group.name}${!group.active ? L(" · Inaktiv", " · Inactive") : ""}`
                  : "—"}
              </span>
            </Field>
          )}
        </div>
        <div className={styles.stack}>
          {write ? (
            <ArticleTagPicker
              key={revision}
              base={base}
              locale={locale}
              id={`${id}-tags`}
              label={L("Artikel-Tags", "Article tags")}
              selectedIds={tags.map(({ id }) => id)}
              disabled={disabled || tags.length >= 100}
              onPick={(tag) => draft.setTags([...tags, tag])}
              errorId={erroredField === "tags" ? errorId : undefined}
            />
          ) : (
            <span className="field-label">
              {L("Artikel-Tags", "Article tags")}
            </span>
          )}
          <TagChips
            tags={tags}
            locale={locale}
            disabled={disabled}
            onRemove={
              write
                ? (tagId) =>
                    draft.setTags(tags.filter((tag) => tag.id !== tagId))
                : undefined
            }
          />
          {write && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || tags.length >= 100}
              onClick={() => setCreating("article-tags")}
            >
              <Plus size={16} aria-hidden="true" />
              {L("Artikel-Tag anlegen", "Create article tag")}
            </Button>
          )}
        </div>
      </div>
      {creating && (
        <ClassificationDialog
          base={base}
          kind={creating}
          locale={locale}
          inline
          onClose={() => setCreating(null)}
          onSaved={(record) => {
            if ("groupNumber" in record) draft.setItemGroup(record);
            else draft.setTags([...tags, record]);
            setCreating(null);
            setRevision((n) => n + 1);
          }}
        />
      )}
    </fieldset>
  );
}
