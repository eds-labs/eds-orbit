import { Disclosure } from "@/components/ui/disclosure";
import { useId, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Select,
} from "@/components/ui/primitives";
import { FormActions } from "@/platform/ui/layout-patterns";
import type { Locale } from "@/lib/i18n";
import { useWorkspace } from "@/components/workspace-context";
import {
  attributeFilterSchema,
  compareAttributeNumbers,
  maxArticleAttributeFilters,
  maxArticleAttributeFilterQueryLength,
  technicalUnit,
  type AttributeFilter,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import {
  attributePath,
  labelFor,
  type AttributeDefinition,
} from "./attribute-api";
import { AttributePicker } from "./attribute-picker";
import {
  AttributeValueField,
  attributeValueLabel,
} from "./attribute-value-field";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./attributes.module.css";

const operators: Record<AttributeFilter["op"], Record<Locale, string>> = {
  present: { de: "Vorhanden", en: "Present" },
  missing: { de: "Fehlt", en: "Missing" },
  equals: { de: "Ist gleich", en: "Equals" },
  options: { de: "Eine der Optionen", en: "Any selected option" },
  range: { de: "Wertebereich", en: "Range" },
};

function FilterCondition({
  filter,
  base,
  locale,
}: {
  filter: AttributeFilter;
  base: string;
  locale: Locale;
}) {
  const de = locale === "de";
  const fallbackLocale = useWorkspace().project.language;
  const loaded = useInventoryQuery<AttributeDefinition>(
    attributePath(base, filter.definitionId),
  );
  const attr = loaded.data;
  if (!attr)
    return (
      <span>
        {de ? "Merkmal" : "Attribute"} · {operators[filter.op][locale]}
      </span>
    );
  const unit = attr.unitCode
    ? (technicalUnit(attr.unitCode)?.symbol ?? attr.unitCode)
    : "";
  let criteria = "";
  if (filter.op === "equals")
    criteria = attributeValueLabel(filter.value, attr, locale, fallbackLocale);
  if (filter.op === "options")
    criteria = attributeValueLabel(
      { kind: "multi", optionIds: filter.optionIds },
      attr,
      locale,
      fallbackLocale,
    );
  if (filter.op === "range") {
    const min = filter.min !== undefined ? "≥ " + filter.min : "";
    const max = filter.max !== undefined ? "≤ " + filter.max : "";
    criteria = [min, max, unit].filter(Boolean).join(" ");
  }
  return (
    <span>
      {labelFor(attr, locale, fallbackLocale)} · {operators[filter.op][locale]}
      {criteria && " · " + criteria}
    </span>
  );
}

export function ArticleAttributeFilter({
  base,
  locale,
  value,
  onChange,
  initiallyOpen,
}: {
  base: string;
  locale: Locale;
  value: AttributeFilter[];
  initiallyOpen?: boolean;
  onChange: (filters: AttributeFilter[]) => void;
}) {
  const de = locale === "de";
  const [opened, setOpened] = useState(initiallyOpen ?? (value.length > 0));
  return (
    <Disclosure
      open={opened}
      onToggle={(event) => setOpened(event.currentTarget.open)}
      title={
        (de ? "Nach Merkmalen filtern" : "Filter by attributes") +
        (value.length > 0 ? ` (${value.length})` : "")
      }
    >
      {(opened || value.length > 0) && (
        <FilterForm
          key={JSON.stringify(value)}
          base={base}
          locale={locale}
          value={value}
          onChange={onChange}
        />
      )}
    </Disclosure>
  );
}

function FilterForm({
  base,
  locale,
  value,
  onChange,
}: {
  base: string;
  locale: Locale;
  value: AttributeFilter[];
  onChange: (value: AttributeFilter[]) => void;
}) {
  const id = useId();
  const de = locale === "de";
  const [draft, setDraft] = useState(value);
  const [attribute, setAttribute] = useState<AttributeDefinition | null>(null);
  const [op, setOp] = useState<AttributeFilter["op"]>("present");
  const [exactValue, setExactValue] = useState<AttributeValue | null>(null);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const allowed: AttributeFilter["op"][] = ["present", "missing"];
  if (attribute && ["text", "multiline", "boolean"].includes(attribute.kind))
    allowed.push("equals");
  if (
    attribute &&
    ["integer", "decimal", "measurement"].includes(attribute.kind)
  )
    allowed.push("range");
  if (attribute && ["single", "multi"].includes(attribute.kind))
    allowed.push("options");
  const filter = attribute
    ? attributeFilterSchema.safeParse({
        definitionId: attribute.id,
        op,
        ...(op === "equals" ? { value: exactValue } : {}),
        ...(op === "options"
          ? {
              optionIds:
                exactValue && "optionIds" in exactValue
                  ? exactValue.optionIds
                  : [],
            }
          : {}),
        ...(op === "range" ? { ...(min && { min }), ...(max && { max }) } : {}),
      })
    : null;
  const reversed =
    filter?.success &&
    filter.data.op === "range" &&
    filter.data.min !== undefined &&
    filter.data.max !== undefined &&
    compareAttributeNumbers(filter.data.min, filter.data.max) > 0;
  const dirty = JSON.stringify(draft) !== JSON.stringify(value);
  const exceedsLimit =
    draft.length > maxArticleAttributeFilters ||
    JSON.stringify(draft).length > maxArticleAttributeFilterQueryLength;
  const exceedsWithNew =
    filter?.success &&
    JSON.stringify([...draft, filter.data]).length >
      maxArticleAttributeFilterQueryLength;

  const unit = attribute?.unitCode
    ? technicalUnit(attribute.unitCode)?.symbol
    : null;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dirty && !exceedsLimit) onChange(draft);
  }

  return (
    <form className={styles.box} onSubmit={apply}>
      {draft.length > 1 && (
        <p className={styles.meta}>
          {de
            ? "Alle Merkmalsfilter müssen zutreffen."
            : "All attribute filters must match."}
        </p>
      )}
      {draft.length > 0 && (
        <ul className={styles.list}>
          {draft.map((item) => (
            <li className={styles.actions} key={item.definitionId}>
              <FilterCondition filter={item} base={base} locale={locale} />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  setDraft((items) =>
                    items.filter(
                      (candidate) =>
                        candidate.definitionId !== item.definitionId,
                    ),
                  )
                }
              >
                {de ? "Entfernen" : "Remove"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {draft.length < maxArticleAttributeFilters && (
        <>
          <AttributePicker
            base={base}
            locale={locale}
            filterable
            chosen={attribute}
            selectLabel={de ? "Filtermerkmal" : "Filter attribute"}
            exclude={draft.map(({ definitionId }) => definitionId)}
            onChoose={(next) => {
              setAttribute(next);
              setOp("present");
              setExactValue(null);
              setMin("");
              setMax("");
            }}
          />
          {attribute && (
            <>
              <Field>
                <FieldLabel htmlFor={id}>
                  {de ? "Bedingung" : "Condition"}
                </FieldLabel>
                <Select
                  id={id}
                  value={op}
                  onChange={(event) => {
                    const chosen = allowed.find(
                      (value) => value === event.currentTarget.value,
                    );
                    if (chosen) {
                      setOp(chosen);
                      setExactValue(null);
                    }
                  }}
                >
                  {allowed.map((condition) => (
                    <option key={condition} value={condition}>
                      {operators[condition][locale]}
                    </option>
                  ))}
                </Select>
              </Field>
              {(op === "equals" || op === "options") && (
                <AttributeValueField
                  label={de ? "Filterwert" : "Filter value"}
                  definition={
                    op === "options"
                      ? {
                          ...attribute,
                          kind: "multi",
                          minOptions: 0,
                          maxOptions: 100,
                        }
                      : { ...attribute, translatable: false }
                  }
                  value={exactValue}
                  onChange={setExactValue}
                  locale={locale}
                />
              )}
              {op === "range" && (
                <div className={styles.fields}>
                  <Field>
                    <FieldLabel htmlFor={id + "-min"}>
                      {de ? "Mindestwert" : "Minimum"} {unit}
                    </FieldLabel>
                    <Input
                      id={id + "-min"}
                      inputMode="decimal"
                      value={min}
                      onChange={(event) =>
                        setMin(event.currentTarget.value.replace(",", "."))
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={id + "-max"}>
                      {de ? "Höchstwert" : "Maximum"} {unit}
                    </FieldLabel>
                    <Input
                      id={id + "-max"}
                      inputMode="decimal"
                      value={max}
                      onChange={(event) =>
                        setMax(event.currentTarget.value.replace(",", "."))
                      }
                    />
                  </Field>
                </div>
              )}
              {reversed && (
                <Alert kind="error">
                  {de
                    ? "Der Höchstwert muss mindestens dem Mindestwert entsprechen."
                    : "Maximum must be at least the minimum."}
                </Alert>
              )}
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!filter?.success || !!reversed || !!exceedsWithNew}
                  onClick={() => {
                    if (!filter?.success || exceedsWithNew) return;
                    setDraft((items) => [...items, filter.data]);
                    setAttribute(null);
                    setOp("present");
                    setExactValue(null);
                    setMin("");
                    setMax("");
                  }}
                >
                  {de ? "Filter hinzufügen" : "Add filter"}
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {(exceedsLimit || exceedsWithNew) && (
        <Alert kind="error">
          {de
            ? "Kürze die Merkmalsfilter oder entferne einen Filter."
            : "Shorten the attribute filters or remove a filter."}
        </Alert>
      )}
      <FormActions>
        {draft.length > 0 && (
          <Button type="button" variant="secondary" onClick={() => setDraft([])}>
            {de ? "Merkmalsfilter löschen" : "Clear attribute filters"}
          </Button>
        )}
        <Button type="submit" disabled={!dirty || exceedsLimit}>
          {de ? "Merkmalsfilter anwenden" : "Apply attribute filters"}
        </Button>
      </FormActions>
    </form>
  );
}
