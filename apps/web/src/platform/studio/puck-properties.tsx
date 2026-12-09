"use client";

import { useId, type ReactNode } from "react";
import type { CustomField } from "@puckeditor/core";
import {
  Button,
  Field,
  FieldLabel,
  Input,
  Textarea,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  conditionOperatorsForSource,
  type StudioCondition,
  type StudioConditionSource,
} from "../../../../../packages/studio/src/layout";

export function Property({
  label,
  children,
}: {
  label: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id)}
    </Field>
  );
}

export function choiceField<T extends string | number>(
  label: string,
  choices: readonly { label: string; value: T }[],
): CustomField<T> {
  return {
    type: "custom",
    label,
    render: function ChoiceControl({ value, onChange, readOnly }) {
      return (
        <Property label={label}>
          {(id) => (
            <select
              id={id}
              className="input"
              value={value ?? choices[0]?.value}
              disabled={readOnly}
              onChange={(event) => {
                const picked = choices.find(
                  (choice) => choice.value.toString() === event.target.value,
                );
                if (picked) onChange(picked.value);
              }}
            >
              {choices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          )}
        </Property>
      );
    },
  };
}

export function textField(
  label: string,
  limit: number,
  multiline = false,
): CustomField<string> {
  return {
    type: "custom",
    label,
    render: function TextControl({ value, onChange, readOnly }) {
      const Control = multiline ? Textarea : Input;
      return (
        <Property label={label}>
          {(id) => (
            <Control
              id={id}
              value={value ?? ""}
              onChange={(event) => onChange(event.target.value)}
              maxLength={limit}
              readOnly={readOnly}
            />
          )}
        </Property>
      );
    },
  };
}

export function checkboxField(label: string): CustomField<boolean> {
  return {
    type: "custom",
    label,
    render: function CheckboxControl({ value, onChange, readOnly }) {
      return (
        <Property label={label}>
          {(id) => (
            <input
              id={id}
              type="checkbox"
              className="checkbox"
              checked={!!value}
              onChange={(event) => onChange(event.target.checked)}
              disabled={readOnly}
            />
          )}
        </Property>
      );
    },
  };
}

type Predicate = Exclude<StudioCondition, { op: "and" | "or" }>;
type PredicateOp = Predicate["op"];

const operationLabels = {
  eq: { en: "is", de: "ist" },
  ne: { en: "is not", de: "ist nicht" },
  empty: { en: "is empty", de: "ist leer" },
  notEmpty: { en: "is filled", de: "ist ausgefüllt" },
  gt: { en: "is greater than", de: "ist größer als" },
  lt: { en: "is less than", de: "ist kleiner als" },
  contains: { en: "contains", de: "enthält" },
} satisfies Record<PredicateOp, { en: string; de: string }>;

function predicate(
  source: StudioConditionSource,
  op: PredicateOp = conditionOperatorsForSource(source)[0],
): Predicate {
  const value =
    source.type === "number"
      ? 0
      : source.type === "boolean"
        ? true
        : (source.values?.[0] ?? "");
  return {
    op,
    sourceId: source.id,
    ...(["empty", "notEmpty"].includes(op) ? {} : { value }),
  };
}

function RuleEditor({
  rule,
  sources,
  locale,
  depth,
  onChange,
}: {
  rule: StudioCondition;
  sources: readonly StudioConditionSource[];
  locale: Locale;
  depth: number;
  onChange: (rule: StudioCondition) => void;
}) {
  const de = locale === "de";
  if ("rules" in rule) {
    return (
      <fieldset className="field-group">
        <legend className="field-label">
          {de ? "Bedingungsgruppe" : "Condition group"}
        </legend>
        <Property label={de ? "Verknüpfung" : "Match"}>
          {(id) => (
            <select
              id={id}
              className="input"
              value={rule.op}
              onChange={(event) =>
                onChange({
                  ...rule,
                  op: event.target.value === "and" ? "and" : "or",
                })
              }
            >
              <option value="and">
                {de ? "Alle Bedingungen" : "All conditions"}
              </option>
              <option value="or">
                {de ? "Mindestens eine Bedingung" : "Any condition"}
              </option>
            </select>
          )}
        </Property>
        {rule.rules.map((child, index) => (
          <section
            key={index}
            aria-label={`${de ? "Bedingung" : "Condition"} ${index + 1}`}
          >
            <RuleEditor
              rule={child}
              sources={sources}
              locale={locale}
              depth={depth + 1}
              onChange={(updated) =>
                onChange({
                  ...rule,
                  rules: rule.rules.map((current, position) =>
                    position === index ? updated : current,
                  ),
                })
              }
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                const remaining = rule.rules.filter(
                  (_, position) => position !== index,
                );
                onChange(
                  remaining.length === 1
                    ? remaining[0]
                    : { ...rule, rules: remaining },
                );
              }}
            >
              {de ? "Bedingung entfernen" : "Remove condition"}
            </Button>
          </section>
        ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={rule.rules.length >= 5}
          onClick={() =>
            onChange({ ...rule, rules: [...rule.rules, predicate(sources[0])] })
          }
        >
          {de ? "Bedingung hinzufügen" : "Add condition"}
        </Button>
      </fieldset>
    );
  }
  const source = sources.find((current) => current.id === rule.sourceId);
  const operandLabel = de ? "Vergleichswert" : "Comparison value";
  return (
    <>
      <Property label={de ? "Datenquelle" : "Condition source"}>
        {(id) => (
          <select
            id={id}
            className="input"
            value={rule.sourceId}
            onChange={(event) => {
              const selected = sources.find(
                (current) => current.id === event.target.value,
              );
              if (selected) onChange(predicate(selected));
            }}
          >
            {!source && (
              <option value={rule.sourceId}>
                {de ? "Nicht verfügbar" : "Unavailable"}
              </option>
            )}
            {sources.map((current) => (
              <option key={current.id} value={current.id}>
                {current.label[locale]}
              </option>
            ))}
          </select>
        )}
      </Property>
      {source && (
        <>
          <Property label={de ? "Vergleich" : "Operator"}>
            {(id) => (
              <select
                id={id}
                className="input"
                value={rule.op}
                onChange={(event) => {
                  const selected = conditionOperatorsForSource(source).find(
                    (op) => op === event.target.value,
                  );
                  if (selected) onChange(predicate(source, selected));
                }}
              >
                {conditionOperatorsForSource(source).map((op) => (
                  <option value={op} key={op}>
                    {operationLabels[op][locale]}
                  </option>
                ))}
              </select>
            )}
          </Property>
          {!["empty", "notEmpty"].includes(rule.op) && (
            <Property label={operandLabel}>
              {(id) =>
                source.values ? (
                  <select
                    id={id}
                    className="input"
                    value={String(rule.value ?? "")}
                    onChange={(event) =>
                      onChange({ ...rule, value: event.target.value })
                    }
                  >
                    {source.values.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                ) : source.type === "boolean" ? (
                  <select
                    id={id}
                    className="input"
                    value={String(rule.value)}
                    onChange={(event) =>
                      onChange({
                        ...rule,
                        value: event.target.value === "true",
                      })
                    }
                  >
                    <option value="true">{de ? "Ja" : "Yes"}</option>
                    <option value="false">{de ? "Nein" : "No"}</option>
                  </select>
                ) : (
                  <Input
                    id={id}
                    type={source.type === "number" ? "number" : "text"}
                    maxLength={160}
                    value={String(rule.value ?? "")}
                    onChange={(event) =>
                      onChange({
                        ...rule,
                        value:
                          source.type === "number"
                            ? Number(event.target.value)
                            : event.target.value,
                      })
                    }
                  />
                )
              }
            </Property>
          )}
        </>
      )}
      {depth < 2 && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() =>
            onChange({ op: "and", rules: [rule, predicate(sources[0])] })
          }
        >
          {de
            ? "Weitere Bedingung verbinden"
            : "Combine with another condition"}
        </Button>
      )}
    </>
  );
}

export function conditionField(
  sources: readonly StudioConditionSource[],
  locale: Locale,
): CustomField<StudioCondition | undefined> {
  const de = locale === "de";
  const label = de ? "Sichtbarkeitsregel" : "Visibility rule";
  return {
    type: "custom",
    label,
    render: function RuleControl({ value, onChange, readOnly }) {
      return (
        <fieldset className="field-group" disabled={readOnly}>
          <legend className="field-label">{label}</legend>
          {value && sources.length ? (
            <RuleEditor
              rule={value}
              sources={sources}
              locale={locale}
              depth={0}
              onChange={onChange}
            />
          ) : (
            !value && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!sources.length}
                onClick={() => onChange(predicate(sources[0]))}
              >
                {de ? "Regel hinzufügen" : "Add visibility rule"}
              </Button>
            )
          )}
          {value && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onChange(undefined)}
            >
              {de ? "Regel entfernen" : "Remove visibility rule"}
            </Button>
          )}
        </fieldset>
      );
    },
  };
}
