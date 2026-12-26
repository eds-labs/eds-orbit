import { useId, useState, type FormEvent, type RefObject } from "react";
import Link from "next/link";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useWorkspace } from "@/components/workspace-context";
import { validateAttributeValue } from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { ArticleCategory } from "./api";
import { articleHref } from "./article-navigation";
import {
  attributePath,
  categoryAttributePath,
  labelFor,
  saveCategoryAttributes,
  type AttributeDefinition,
  type CategoryAttributeResponse,
  type CategoryAttributeRule,
} from "./attribute-api";
import { AttributePicker } from "./attribute-picker";
import {
  AttributeValueField,
  attributeValueLabel,
} from "./attribute-value-field";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./attributes.module.css";

type DirectRule = CategoryAttributeRule & { definition?: AttributeDefinition };
type DisplayRule = DirectRule & { categoryName?: string; distance?: number };
function RuleEditor({
  base,
  locale,
  rule,
  persisted,
  definitions,
  disabled,
  update,
  remove,
}: {
  base: string;
  locale: Locale;
  rule: DisplayRule;
  persisted?: CategoryAttributeRule;
  definitions: (definition: AttributeDefinition) => void;
  disabled: boolean;
  update?: (next: CategoryAttributeRule) => void;
  remove?: () => void;
}) {
  const de = locale === "de";
  const fallbackLocale = useWorkspace().project.language;
  const id = useId();
  const result = useInventoryQuery<AttributeDefinition>(
    rule.definition ? null : attributePath(base, rule.definitionId),
  );
  const definition = rule.definition ?? result.data;
  if (!definition)
    return result.error ? (
      <InventoryRequestError
        error={result.error}
        retry={result.refresh}
        locale={locale}
      />
    ) : (
      <Loading label={de ? "Merkmal wird geladen …" : "Loading attribute…"} />
    );
  const editable = Boolean(update) && definition.active;
  const {
    definition: _definition,
    categoryName,
    distance: _distance,
    ...payload
  } = rule;
  function change(patch: Partial<CategoryAttributeRule>) {
    definitions(definition!);
    update?.({ ...payload, ...patch });
  }
  return (
    <fieldset className={styles.box}>
      <legend>{labelFor(definition, locale, fallbackLocale)}</legend>
      {categoryName && (
        <p className={styles.meta}>
          {de ? "Geerbt von" : "Inherited from"} {categoryName}
        </p>
      )}
      {!definition.active && <Badge>{de ? "Archiviert" : "Archived"}</Badge>}
      {editable ? (
        <div className={styles.stack}>
          <div className={styles.actions}>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={rule.required}
                disabled={disabled}
                onChange={(event) =>
                  change({ required: event.currentTarget.checked })
                }
              />
              {de ? "Pflichtmerkmal" : "Required attribute"}
            </label>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={rule.inherit}
                disabled={disabled}
                onChange={(event) =>
                  change({ inherit: event.currentTarget.checked })
                }
              />
              {de ? "An Unterkategorien vererben" : "Inherit in subcategories"}
            </label>
            <Field>
              <FieldLabel htmlFor={id}>
                {de ? "Reihenfolge" : "Sort order"}
              </FieldLabel>
              <Input
                type="number"
                id={id}
                min={0}
                max={10000}
                step={1}
                value={rule.sortOrder}
                disabled={disabled}
                onChange={(event) =>
                  change({ sortOrder: Number(event.currentTarget.value) })
                }
              />
            </Field>
          </div>
          <AttributeValueField
            label={de ? "Standardwert" : "Default value"}
            definition={definition}
            value={rule.defaultValue}
            persisted={persisted?.defaultValue}
            onChange={(defaultValue) => change({ defaultValue })}
            locale={locale}
            disabled={disabled}
            fallbackLocale={fallbackLocale}
          />
        </div>
      ) : (
        <div className={styles.actions}>
          <span>
            {rule.required
              ? de
                ? "Pflichtmerkmal"
                : "Required"
              : de
                ? "Optional"
                : "Optional"}
          </span>
          {rule.inherit && (
            <span>{de ? "Vererbbar" : "Inherited by descendants"}</span>
          )}
          <span>
            {de ? "Standardwert" : "Default value"}{" "}
            {attributeValueLabel(
              rule.defaultValue,
              definition,
              locale,
              fallbackLocale,
            )}
          </span>
        </div>
      )}
      {remove && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={remove}
          >
            {de ? "Merkmal entfernen" : "Remove rule"}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

export function CategoryAttributesDialog({
  base,
  projectId,
  category,
  locale,
  write,
  onClose,
  onSaved,
  returnFocus,
}: {
  base: string;
  projectId: string;
  category: ArticleCategory;
  locale: Locale;
  write: boolean;
  onClose: () => void;
  onSaved: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const de = locale === "de";
  const result = useInventoryQuery<CategoryAttributeResponse>(
    categoryAttributePath(base, category.id),
  );
  const [saving, setSaving] = useState(false);
  return (
    <Modal
      title={de ? "Kategoriemerkmale" : "Category attributes"}
      onClose={() => !saving && onClose()}
      returnFocus={returnFocus}
    >
      <h3>{category.name}</h3>
      {result.error && (
        <InventoryRequestError
          error={result.error}
          retry={result.refresh}
          locale={locale}
        />
      )}
      {!result.data && !result.error && (
        <Loading
          label={
            de
              ? "Kategoriemerkmale werden geladen …"
              : "Loading category attributes…"
          }
        />
      )}
      {result.data && (
        <RulesForm
          key={result.data.categoryId + ":" + result.data.version}
          base={base}
          projectId={projectId}
          locale={locale}
          write={write && !result.error}
          current={result.data}
          onClose={onClose}
          onSaving={setSaving}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

function RulesForm({
  base,
  projectId,
  locale,
  write,
  current,
  onClose,
  onSaving,
  onSaved,
}: {
  base: string;
  projectId: string;
  locale: Locale;
  write: boolean;
  current: CategoryAttributeResponse;
  onClose: () => void;
  onSaving: (saving: boolean) => void;
  onSaved: () => void;
}) {
  const de = locale === "de";
  const [rules, setRules] = useState<DirectRule[]>(current.rules);
  const knownDefinitions = new Map(
    rules.flatMap((rule) =>
      rule.definition ? [[rule.definitionId, rule.definition] as const] : [],
    ),
  );
  const mutation = useMutation();
  const payload = rules.map(({ definition: _, ...rule }) => rule);
  const dirty = JSON.stringify(payload) !== JSON.stringify(current.rules);
  const valid = rules.every(
    (rule) =>
      Number.isInteger(rule.sortOrder) &&
      rule.sortOrder >= 0 &&
      rule.sortOrder <= 10000 &&
      (!rule.definition ||
        rule.defaultValue === null ||
        !validateAttributeValue(
          rule.defaultValue,
          rule.definition,
          retainedDefault(rule.definitionId),
        ).issue),
  );

  function retainedDefault(definitionId: string) {
    const persisted = current.rules.find(
      (rule) => rule.definitionId === definitionId,
    )?.defaultValue;
    return persisted && "optionIds" in persisted ? persisted.optionIds : [];
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!write || !dirty || !valid || mutation.pending) return;
    onSaving(true);
    try {
      const updated = await mutation.run(async () => {
        try {
          return await saveCategoryAttributes(
            base,
            current.categoryId,
            current.version,
            payload,
          );
        } catch (error) {
          if (error instanceof ApiError && error.status === 409)
            throw new Error(
              de
                ? "Regeln oder Kategorie wurden zwischenzeitlich geändert. Deine Eingaben sind erhalten."
                : "The rules or category changed while you were editing. Your changes are still here.",
            );
          if (error instanceof ApiError && error.status === 400)
            throw new Error(
              de
                ? "Prüfe Reihenfolge, Merkmale und Standardwerte."
                : "Check the order, attributes and default values.",
            );
          throw error;
        }
      });
      if (updated) onSaved();
    } finally {
      onSaving(false);
    }
  }
  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className={styles.stack}
    >
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      <section
        className={styles.stack}
        aria-label={de ? "Direkte Regeln" : "Direct rules"}
      >
        <h4>{de ? "Direkte Regeln" : "Direct rules"}</h4>
        {!rules.length && (
          <p>
            {de
              ? "Diese Kategorie hat keine direkten Merkmalsregeln."
              : "This category has no direct attribute rules."}
          </p>
        )}
        {rules.map((rule) => (
          <RuleEditor
            key={rule.definitionId}
            base={base}
            locale={locale}
            rule={rule}
            persisted={current.rules.find(
              (existing) => existing.definitionId === rule.definitionId,
            )}
            definitions={(definition) => {
              if (rule.definition) return;
              setRules((items) =>
                items.map((item) =>
                  item.definitionId === rule.definitionId
                    ? { ...item, definition }
                    : item,
                ),
              );
            }}
            disabled={mutation.pending}
            update={
              write
                ? (updated) =>
                    setRules((items) =>
                      items.map((item) =>
                        item.definitionId === rule.definitionId
                          ? { ...item, ...updated }
                          : item,
                      ),
                    )
                : undefined
            }
            remove={
              write
                ? () =>
                    setRules((items) =>
                      items.filter(
                        (item) => item.definitionId !== rule.definitionId,
                      ),
                    )
                : undefined
            }
          />
        ))}
        {write && (
          <AttributePicker
            base={base}
            locale={locale}
            exclude={rules.map(({ definitionId }) => definitionId)}
            actionLabel={de ? "Merkmal hinzufügen" : "Add attribute"}
            disabled={mutation.pending}
            onChoose={(definition) =>
              setRules((items) => [
                ...items,
                {
                  definitionId: definition.id,
                  required: false,
                  inherit: false,
                  sortOrder: 0,
                  defaultValue: null,
                  definition,
                },
              ])
            }
          />
        )}
      </section>
      {current.inherited.length > 0 && (
        <section
          className={styles.stack}
          aria-label={de ? "Geerbte Regeln" : "Inherited rules"}
        >
          <h4>{de ? "Geerbte Regeln" : "Inherited rules"}</h4>
          {current.inherited.map((rule) => (
            <div
              className={styles.stack}
              key={rule.categoryId + ":" + rule.definitionId}
            >
              <RuleEditor
                base={base}
                locale={locale}
                rule={{
                  ...rule,
                  definition: knownDefinitions.get(rule.definitionId),
                }}
                definitions={() => undefined}
                disabled
              />
              {rules.some(
                ({ definitionId }) => definitionId === rule.definitionId,
              ) && (
                <p className={styles.meta}>
                  {de
                    ? "Die direkte Regel hat auf diesem Kategoriepfad Vorrang."
                    : "The direct rule takes precedence in this category path."}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
      <details className={styles.box}>
        <summary>
          {de ? "Betroffene Artikel" : "Affected articles"} (
          {current.affectedArticleCount})
        </summary>
        {(current.affectedArticles ?? []).length > 0 ? (
          <ul className={styles.list}>
            {current.affectedArticles.map((article) => (
              <li key={article.id}>
                {dirty ? (
                  article.sku + " · " + article.name
                ) : (
                  <Link href={articleHref(projectId, article.id)}>
                    {article.sku} · {article.name}
                  </Link>
                )}
                {article.conflictCount > 0 && (
                  <Badge tone="warning">
                    {de ? "Konflikte" : "Conflicts"} ({article.conflictCount})
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {de
              ? "Keine Artikelzuordnungen gefunden."
              : "No assigned articles found."}
          </p>
        )}
        {current.affectedArticleCount >
          (current.affectedArticles?.length ?? 0) && (
          <p className={styles.meta}>
            {de
              ? "Diese Liste zeigt die ersten Ergebnisse."
              : "This list shows the first results."}
          </p>
        )}
      </details>
      <div className={styles.actions}>
        {write && (
          <Button type="submit" disabled={!dirty || !valid || mutation.pending}>
            {mutation.pending
              ? de
                ? "Wird gespeichert …"
                : "Saving…"
              : de
                ? "Regeln speichern"
                : "Save rules"}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={mutation.pending}
        >
          {de ? "Schließen" : "Close"}
        </Button>
      </div>
    </form>
  );
}
