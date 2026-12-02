import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  hasAttributeValue,
  validateAttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { ArticleDetail } from "./api";
import type { ArticleDraft } from "./article-drafts";
import { sameKeys } from "./article-draft-collections";
import {
  articleAttributesPath,
  descriptionFor,
  labelFor,
  type AttributeDefinition,
  type EffectiveAttribute,
  type EffectiveAttributes,
} from "./attribute-api";
import { AttributePicker } from "./attribute-picker";
import {
  AttributeValueField,
  attributeValueLabel,
} from "./attribute-value-field";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./attributes.module.css";

function addedRow(definition: AttributeDefinition): EffectiveAttribute {
  return {
    definition,
    group: {
      id: definition.groupId,
      code: "",
      name: definition.groupName ?? "",
      description: null,
      translations: {},
      sortOrder: 0,
      active: true,
      version: 1,
    },
    value: null,
    suggested: definition.defaultValue,
    required: false,
    conflict: false,
    sources: [],
    issue: null,
    identityLocked: false,
  };
}

const issueLabels: Record<
  NonNullable<EffectiveAttribute["issue"]>,
  Record<Locale, string>
> = {
  "missing-required": {
    de: "Pflichtmerkmal fehlt.",
    en: "Required value is missing.",
  },
  "archived-definition": {
    de: "Die Merkmalsdefinition ist archiviert.",
    en: "The attribute definition is archived.",
  },
  "archived-option": {
    de: "Der gespeicherte Wert enthält eine archivierte Option.",
    en: "The saved value includes an archived option.",
  },
  "invalid-value": {
    de: "Der gespeicherte Wert entspricht den aktuellen Regeln nicht.",
    en: "The saved value no longer meets the current rules.",
  },
};

export function effectiveAttributeIssueLabel(
  issue: NonNullable<EffectiveAttribute["issue"]>,
  locale: Locale,
) {
  return issueLabels[issue][locale];
}

export function ArticleAttributes({
  base,
  article,
  revision,
  draft,
  locale,
  write,
  id,
}: {
  base: string;
  article: ArticleDetail;
  revision: number;
  draft: ArticleDraft;
  locale: Locale;
  write: boolean;
  id: string;
}) {
  const de = locale === "de";
  const categoryChanged =
    !sameKeys(draft.categoryIds, article.categoryIds) ||
    draft.primaryCategoryId !== (article.primaryCategoryId ?? null);
  const loaded = useInventoryQuery<EffectiveAttributes>(
    articleAttributesPath(
      base,
      article.id,
      categoryChanged
        ? {
            categoryIds: draft.categoryIds,
            primaryCategoryId: draft.primaryCategoryId,
          }
        : undefined,
    ),
  );
  const revisionKey = article.version + ":" + revision;
  const previous = useRef(revisionKey);
  useEffect(() => {
    if (previous.current === revisionKey) return;
    previous.current = revisionKey;
    loaded.refresh();
  }, [revisionKey, loaded.refresh]);

  const [picked, setPicked] = useState<AttributeDefinition[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const fallbackLocale = loaded.data?.defaultLocale;
  const rows = new Map(
    loaded.data?.items.map((item) => [item.definition.id, item]),
  );
  for (const { definition } of Object.values(draft.attributeEdits))
    if (!rows.has(definition.id)) rows.set(definition.id, addedRow(definition));
  for (const definition of picked)
    if (!rows.has(definition.id)) rows.set(definition.id, addedRow(definition));
  const groups = new Map<string, EffectiveAttribute[]>();
  for (const row of rows.values()) {
    const group = groups.get(row.group.id) ?? [];
    group.push(row);
    groups.set(row.group.id, group);
  }

  return (
    <section
      id={id + "-attributes"}
      tabIndex={-1}
      className={styles.stack}
      aria-label={de ? "Artikelmerkmale" : "Article attributes"}
    >
      {loaded.error && (
        <InventoryRequestError
          error={loaded.error}
          retry={loaded.refresh}
          locale={locale}
        />
      )}
      {loaded.loading && !loaded.data && (
        <Loading
          label={
            de
              ? "Artikelmerkmale werden geladen …"
              : "Loading article attributes…"
          }
        />
      )}
      {loaded.data && (
        <div className={styles.actions} role="status">
          <Badge
            tone={loaded.data.quality === "complete" ? "success" : "warning"}
          >
            {loaded.data.quality === "complete"
              ? de
                ? "Vollständig"
                : "Complete"
              : loaded.data.quality === "incomplete"
                ? de
                  ? "Unvollständig"
                  : "Incomplete"
                : de
                  ? "Konflikte"
                  : "Conflicts"}
          </Badge>
          {Object.keys(draft.attributeEdits).length > 0 && (
            <span className={styles.meta}>
              {de
                ? "Der Server prüft den Entwurf beim Speichern."
                : "The server checks the draft when you save."}
            </span>
          )}
        </div>
      )}
      {loaded.data && !rows.size && (
        <Empty
          title={de ? "Keine Merkmale zugeordnet" : "No attributes assigned"}
        />
      )}
      {[...groups.values()].map((items) => {
        const group = items[0]!.group;
        return (
          <fieldset className={styles.box} key={group.id}>
            <legend>
              {labelFor(group, locale, fallbackLocale) ||
                (de ? "Weitere Merkmale" : "Other attributes")}
            </legend>
            {items.map((item) => {
              const { definition } = item;
              const edit = item.identityLocked
                ? undefined
                : draft.attributeEdits[definition.id];
              const inherited = item.inheritedValue ?? null;
              const own =
                item.ownValue === undefined ? item.value : item.ownValue;
              const value = edit
                ? (edit.value ?? (edit.empty ? null : inherited))
                : item.value;
              const origin = edit
                ? edit.empty
                  ? "empty"
                  : edit.value !== null
                    ? "own"
                    : inherited !== null
                      ? "group"
                      : "missing"
                : item.origin;
              const variant = Boolean(
                loaded.data?.variantGroupId || item.sourceGroupId,
              );
              const title = labelFor(definition, locale, fallbackLocale);
              const description = descriptionFor(
                definition,
                locale,
                fallbackLocale,
              );
              const pending =
                draft.saving || loaded.loading || Boolean(loaded.error);
              const editable =
                write && definition.active && !item.identityLocked;
              const groupVersion =
                loaded.data?.variantGroupVersion ??
                item.sourceGroupVersion ??
                undefined;
              const setValue = (next: typeof value, empty = false) =>
                draft.setAttribute(definition, next, own, {
                  empty,
                  persistedEmpty: item.origin === "empty",
                  groupVersion,
                });
              const issue = edit
                ? item.required && !hasAttributeValue(value)
                  ? "missing-required"
                  : null
                : item.issue;
              const defaultValue = origin === "empty" ? null : item.suggested;
              const sourceLabel = {
                fixed: de
                  ? "Aus Variantenoption übernommen"
                  : "Fixed by variant option",
                own: de ? "Individueller Wert" : "Own value",
                empty: de ? "Bewusst leer" : "Explicitly empty",
                group: de
                  ? "Von Variantengruppe geerbt"
                  : "Inherited from variant group",
                category: de
                  ? "Aus Kategorie vorgeschlagen"
                  : "Suggested by category",
                missing: de ? "Nicht angegeben" : "Unspecified",
              };
              return (
                <div
                  className={styles.stack}
                  key={definition.id}
                  id={id + "-attributes-" + definition.id}
                  tabIndex={-1}
                >
                  {variant && origin && (
                    <div>
                      <Badge tone="neutral">{sourceLabel[origin]}</Badge>
                    </div>
                  )}
                  {description && <p className={styles.meta}>{description}</p>}
                  {item.sources.length > 0 && (
                    <p className={styles.meta}>
                      {de ? "Herkunft" : "Source"}{" "}
                      {item.sources
                        .map(
                          (source) =>
                            source.categoryName +
                            (source.distance
                              ? de
                                ? " (geerbt)"
                                : " (inherited)"
                              : ""),
                        )
                        .join(", ")}
                    </p>
                  )}
                  {editable ? (
                    <AttributeValueField
                      label={title}
                      definition={definition}
                      value={value}
                      persisted={own}
                      onChange={setValue}
                      locale={locale}
                      required={item.required}
                      disabled={pending}
                      fallbackLocale={fallbackLocale}
                    />
                  ) : (
                    <div className={styles.stack}>
                      <div>
                        <strong>{title}</strong>
                        {item.required &&
                          (de ? " (Pflichtmerkmal)" : " (required)")}
                      </div>
                      <div>
                        {attributeValueLabel(
                          value,
                          definition,
                          locale,
                          fallbackLocale,
                        )}
                      </div>
                      {item.identityLocked && (
                        <p className={styles.meta}>
                          {de
                            ? "Die Variantenkombination legt diesen Wert fest."
                            : "This value is fixed by the variant combination."}
                        </p>
                      )}
                      {write && !item.identityLocked && value !== null && (
                        <div>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => setValue(null)}
                          >
                            {de ? "Wert entfernen" : "Clear value"}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  {variant && editable && (
                    <div className={styles.actions}>
                      {origin === "group" && value !== null && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          aria-label={
                            de
                              ? `Individuell überschreiben · ${title}`
                              : `Override inherited value · ${title}`
                          }
                          onClick={() => setValue(value)}
                        >
                          {de
                            ? "Individuell überschreiben"
                            : "Override inherited value"}
                        </Button>
                      )}
                      {(origin === "own" || origin === "empty") && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending || groupVersion === undefined}
                          aria-label={
                            de
                              ? `Vererbung wiederherstellen · ${title}`
                              : `Restore inheritance · ${title}`
                          }
                          onClick={() => setValue(null)}
                        >
                          {de
                            ? "Vererbung wiederherstellen"
                            : "Restore inheritance"}
                        </Button>
                      )}
                      {origin !== "empty" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={pending || groupVersion === undefined}
                          aria-label={
                            de
                              ? `Bewusst leeren · ${title}`
                              : `Set explicitly empty · ${title}`
                          }
                          onClick={() => setValue(null, true)}
                        >
                          {de ? "Bewusst leeren" : "Set explicitly empty"}
                        </Button>
                      )}
                      {(origin === "own" || origin === "empty") &&
                        inherited !== null && (
                          <span className={styles.meta}>
                            {de
                              ? "Wert bei Vererbung"
                              : "Inherited value on reset"}{" "}
                            ·{" "}
                            {attributeValueLabel(
                              inherited,
                              definition,
                              locale,
                              fallbackLocale,
                            )}
                          </span>
                        )}
                    </div>
                  )}
                  {issue && (
                    <Alert kind="warning">{issueLabels[issue][locale]}</Alert>
                  )}
                  {item.conflict && (
                    <Alert kind="warning">
                      {de
                        ? "Die Kategorien liefern unterschiedliche Standardwerte. Wähle den Artikelwert selbst."
                        : "The categories supply conflicting defaults. Choose the article value explicitly."}
                    </Alert>
                  )}
                  {defaultValue !== null &&
                    value === null &&
                    !item.conflict &&
                    !item.identityLocked && (
                      <div className={styles.actions}>
                        <span className={styles.meta}>
                          {de
                            ? "Vorgeschlagener Standardwert"
                            : "Suggested default"}{" "}
                          {attributeValueLabel(
                            defaultValue,
                            definition,
                            locale,
                            fallbackLocale,
                          )}
                        </span>
                        {editable && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                              pending ||
                              !!validateAttributeValue(defaultValue, definition)
                                .issue
                            }
                            onClick={() => setValue(defaultValue)}
                          >
                            {de ? "Standardwert übernehmen" : "Use default"}
                          </Button>
                        )}
                      </div>
                    )}
                </div>
              );
            })}
          </fieldset>
        );
      })}
      {write && loaded.data && (
        <details
          className={styles.box}
          onToggle={(event) => setShowPicker(event.currentTarget.open)}
        >
          <summary>
            {de ? "Artikelmerkmal hinzufügen" : "Add article attribute"}
          </summary>
          {showPicker && (
            <AttributePicker
              base={base}
              locale={locale}
              exclude={[...rows.keys()]}
              disabled={draft.saving}
              actionLabel={de ? "Hinzufügen" : "Add attribute"}
              onChoose={(definition) => {
                setPicked((current) => [...current, definition]);
                requestAnimationFrame(() =>
                  document
                    .getElementById(id + "-attributes-" + definition.id)
                    ?.focus(),
                );
              }}
            />
          )}
        </details>
      )}
    </section>
  );
}
