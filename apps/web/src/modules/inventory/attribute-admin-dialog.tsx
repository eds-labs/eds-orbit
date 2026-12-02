import { useId, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useWorkspace } from "@/components/workspace-context";
import {
  attributeKinds,
  attributeNameTranslations,
  attributeNumber,
  compareAttributeNumbers,
  technicalUnits,
  validateAttributeValue,
  type AttributeKind,
  type AttributeTranslations,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import {
  attributeKindLabel,
  labelFor,
  saveAttributeDefinition,
  saveAttributeGroup,
  saveAttributeOption,
  type AttributeDefinition,
  type AttributeGroup,
  type AttributeOption,
} from "./attribute-api";
import {
  AddAttributeLanguage,
  AttributeValueField,
} from "./attribute-value-field";
import { ERP_TAG_COLORS, type ErpTagColor } from "./classification-api";
import { colorLabel, TagColor } from "./classification-chips";
import styles from "./attributes.module.css";

export type AttributeAdminTarget =
  | { kind: "group"; original?: AttributeGroup }
  | { kind: "definition"; original?: AttributeDefinition }
  | {
      kind: "option";
      definition: AttributeDefinition;
      original?: AttributeOption;
    };

type Bounds = {
  minNumeric: string;
  maxNumeric: string;
  precision: string;
  maxLength: string;
  minOptions: string;
  maxOptions: string;
};

function TranslationFields({
  value,
  onChange,
  locale,
  disabled,
  id,
}: {
  value: AttributeTranslations;
  onChange: (value: AttributeTranslations) => void;
  locale: Locale;
  disabled: boolean;
  id: string;
}) {
  const de = locale === "de";
  return (
    <details className={styles.box}>
      <summary>
        {de ? "Übersetzungen" : "Translations"} ({Object.keys(value).length})
      </summary>
      {Object.entries(value).map(([code, translation]) => (
        <fieldset className={styles.box} key={code}>
          <legend>{code}</legend>
          <div className={styles.fields}>
            <Field>
              <FieldLabel htmlFor={id + "-name-" + code}>
                {de ? "Name" : "Name"} ({code})
              </FieldLabel>
              <Input
                id={id + "-name-" + code}
                value={translation.name ?? ""}
                maxLength={160}
                disabled={disabled}
                onChange={(event) =>
                  onChange({
                    ...value,
                    [code]: { ...translation, name: event.currentTarget.value },
                  })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-description-" + code}>
                {de ? "Beschreibung" : "Description"} ({code})
              </FieldLabel>
              <Textarea
                id={id + "-description-" + code}
                value={translation.description ?? ""}
                maxLength={4000}
                disabled={disabled}
                onChange={(event) =>
                  onChange({
                    ...value,
                    [code]: {
                      ...translation,
                      description: event.currentTarget.value,
                    },
                  })
                }
              />
            </Field>
          </div>
          <div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                const rest = { ...value };
                delete rest[code];
                onChange(rest);
              }}
            >
              {de ? "Übersetzung entfernen" : "Remove translation"} ({code})
            </Button>
          </div>
        </fieldset>
      ))}
      <AddAttributeLanguage
        locale={locale}
        existing={Object.keys(value)}
        onAdd={(code) => onChange({ ...value, [code]: {} })}
        disabled={disabled}
      />
    </details>
  );
}

function cleanTranslations(value: AttributeTranslations) {
  return Object.fromEntries(
    Object.entries(value).flatMap(([code, translation]) => {
      const name = translation.name?.trim();
      const description = translation.description?.trim();
      return name || description
        ? [
            [
              code,
              { ...(name && { name }), ...(description && { description }) },
            ],
          ]
        : [];
    }),
  );
}

export function AttributeAdminDialog({
  base,
  locale,
  groups,
  target,
  onClose,
  onSaved,
}: {
  base: string;
  locale: Locale;
  groups: AttributeGroup[];
  target: AttributeAdminTarget;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const id = useId();
  const de = locale === "de";
  const fallbackLocale = useWorkspace().project.language;
  const { original } = target;
  const definition = target.kind === "definition" ? target.original : undefined;
  const [code, setCode] = useState(original?.code ?? "");
  const [name, setName] = useState(original?.name ?? "");
  const [description, setDescription] = useState(original?.description ?? "");
  const [translations, setTranslations] = useState(
    original?.translations ?? {},
  );
  const [sortOrder, setSortOrder] = useState(String(original?.sortOrder ?? 0));
  const [active, setActive] = useState(original?.active ?? true);
  const [kind, setKind] = useState<AttributeKind>(definition?.kind ?? "text");
  const [groupId, setGroupId] = useState(
    definition?.groupId ?? groups.find((group) => group.active)?.id ?? "",
  );
  const [unitCode, setUnitCode] = useState(definition?.unitCode ?? "");
  const [filterable, setFilterable] = useState(definition?.filterable ?? false);
  const [variantAxis, setVariantAxis] = useState(
    definition?.variantAxis ?? false,
  );
  const [translatable, setTranslatable] = useState(
    definition?.translatable ?? false,
  );
  const [defaultValue, setDefaultValue] = useState<AttributeValue | null>(
    definition?.defaultValue ?? null,
  );
  const [color, setColor] = useState<ErpTagColor | "">(
    target.kind === "option" ? (target.original?.color ?? "") : "",
  );
  const [limits, setLimits] = useState<Bounds>({
    minNumeric: definition?.minNumeric ?? "",
    maxNumeric: definition?.maxNumeric ?? "",
    precision: String(definition?.precision ?? ""),
    maxLength: String(definition?.maxLength ?? ""),
    minOptions: String(definition?.minOptions ?? ""),
    maxOptions: String(definition?.maxOptions ?? ""),
  });
  const mutation = useMutation();
  const translationPayload = cleanTranslations(translations);
  const numeric =
    kind === "integer" || kind === "decimal" || kind === "measurement";
  const text = kind === "text" || kind === "multiline";
  const selection = kind === "single" || kind === "multi";
  const counts = Boolean(
    definition &&
    (definition.articleCount ||
      definition.categoryCount ||
      definition.options.length),
  );

  function limitInput(key: keyof Bounds, label: string, maximum?: number) {
    return (
      <Field>
        <FieldLabel htmlFor={id + "-" + key}>{label}</FieldLabel>
        <Input
          id={id + "-" + key}
          value={limits[key]}
          type={maximum !== undefined ? "number" : "text"}
          inputMode={maximum !== undefined ? "numeric" : "decimal"}
          min={0}
          max={maximum}
          step={maximum !== undefined ? 1 : undefined}
          disabled={mutation.pending}
          onChange={(event) =>
            setLimits((prior) => ({
              ...prior,
              [key]: event.currentTarget.value.replace(",", "."),
            }))
          }
        />
      </Field>
    );
  }
  const parseInteger = (value: string) => (value === "" ? null : Number(value));
  const rule = {
    kind,
    unitCode: kind === "measurement" ? unitCode || null : null,
    translatable: text && translatable,
    minNumeric: numeric ? limits.minNumeric || null : null,
    maxNumeric: numeric ? limits.maxNumeric || null : null,
    precision:
      kind === "decimal" || kind === "measurement"
        ? parseInteger(limits.precision)
        : null,
    maxLength: text ? parseInteger(limits.maxLength) : null,
    minOptions: kind === "multi" ? parseInteger(limits.minOptions) : null,
    maxOptions: kind === "multi" ? parseInteger(limits.maxOptions) : null,
    options: definition?.options ?? [],
  };
  const decimalLimitsValid =
    [rule.minNumeric, rule.maxNumeric].every(
      (limit) => limit === null || attributeNumber.safeParse(limit).success,
    ) &&
    (!rule.minNumeric ||
      !rule.maxNumeric ||
      compareAttributeNumbers(rule.minNumeric, rule.maxNumeric) <= 0);
  const inRange = (value: number | null, maximum: number, minimum = 0) =>
    value === null ||
    (Number.isInteger(value) && value >= minimum && value <= maximum);
  const retainedDefault =
    definition?.defaultValue && "optionIds" in definition.defaultValue
      ? definition.defaultValue.optionIds
      : [];
  const valid =
    name.trim().length > 0 &&
    (Boolean(original) ||
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(code.trim())) &&
    sortOrder.trim() !== "" &&
    inRange(Number(sortOrder), 10000) &&
    attributeNameTranslations.safeParse(translationPayload).success &&
    (target.kind !== "definition" ||
      (Boolean(groupId) &&
        (kind !== "measurement" || !!unitCode) &&
        decimalLimitsValid &&
        inRange(rule.precision, 12) &&
        inRange(rule.maxLength, 16000, 1) &&
        inRange(rule.minOptions, 100) &&
        inRange(rule.maxOptions, 100) &&
        (rule.minOptions == null ||
          rule.maxOptions == null ||
          rule.minOptions <= rule.maxOptions) &&
        (defaultValue === null ||
          !validateAttributeValue(defaultValue, rule, retainedDefault).issue)));
  const title =
    target.kind === "group"
      ? original
        ? de
          ? "Merkmalsgruppe bearbeiten"
          : "Edit attribute group"
        : de
          ? "Neue Merkmalsgruppe"
          : "New attribute group"
      : target.kind === "definition"
        ? original
          ? de
            ? "Merkmal bearbeiten"
            : "Edit attribute"
          : de
            ? "Neues Merkmal"
            : "New attribute"
        : original
          ? de
            ? "Option bearbeiten"
            : "Edit option"
          : de
            ? "Neue Option"
            : "New option";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || mutation.pending) return;
    const common = {
      ...(original ? {} : { code: code.trim() }),
      name: name.trim(),
      description: description.trim() || null,
      translations: translationPayload,
      sortOrder: Number(sortOrder),
      active,
    };
    const saved = await mutation.run(async () => {
      try {
        if (target.kind === "group")
          return await saveAttributeGroup(base, common, target.original);
        if (target.kind === "option")
          return await saveAttributeOption(
            base,
            target.definition.id,
            { ...common, color: color || null },
            target.original,
          );
        const { options: _, ...validation } = rule;
        return await saveAttributeDefinition(
          base,
          {
            ...common,
            ...validation,
            groupId,
            filterable,
            variantAxis: selection && variantAxis,
            ...(!definition ||
            JSON.stringify(defaultValue) !==
              JSON.stringify(definition.defaultValue)
              ? { defaultValue }
              : {}),
          },
          target.original,
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 409)
          throw new Error(
            de
              ? "Der Code ist bereits vergeben, der Eintrag wurde geändert oder die Verwendung verhindert diese Änderung."
              : "The code is already used, the record changed, or its existing use prevents this change.",
          );
        if (error instanceof ApiError && error.status === 400)
          throw new Error(
            de
              ? "Prüfe Code, Eingaben und Standardwert."
              : "Check the code, fields and default value.",
          );
        throw error;
      }
    });
    if (saved) onSaved(saved.id);
  }

  return (
    <Modal title={title} onClose={() => !mutation.pending && onClose()}>
      <form
        className={styles.stack}
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.fields}>
          <Field>
            <FieldLabel htmlFor={id + "-code"}>Code</FieldLabel>
            <Input
              id={id + "-code"}
              value={code}
              maxLength={64}
              readOnly={!!original}
              disabled={mutation.pending}
              onChange={(event) => setCode(event.currentTarget.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={id + "-name"}>Name</FieldLabel>
            <Input
              id={id + "-name"}
              value={name}
              maxLength={160}
              disabled={mutation.pending}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={id + "-order"}>
              {de ? "Reihenfolge" : "Sort order"}
            </FieldLabel>
            <Input
              id={id + "-order"}
              value={sortOrder}
              type="number"
              min={0}
              max={10000}
              disabled={mutation.pending}
              onChange={(event) => setSortOrder(event.currentTarget.value)}
            />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={id + "-description"}>
            {de ? "Beschreibung" : "Description"}
          </FieldLabel>
          <Textarea
            id={id + "-description"}
            value={description}
            maxLength={4000}
            disabled={mutation.pending}
            onChange={(event) => setDescription(event.currentTarget.value)}
          />
        </Field>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={active}
            disabled={mutation.pending}
            onChange={(event) => setActive(event.currentTarget.checked)}
          />
          {de ? "Aktiv" : "Active"}
        </label>
        <TranslationFields
          id={id}
          value={translations}
          onChange={setTranslations}
          locale={locale}
          disabled={mutation.pending}
        />
        {target.kind === "definition" && (
          <>
            <div className={styles.fields}>
              <Field>
                <FieldLabel htmlFor={id + "-group"}>
                  {de ? "Merkmalsgruppe" : "Attribute group"}
                </FieldLabel>
                <select
                  id={id + "-group"}
                  className="input"
                  value={groupId}
                  disabled={mutation.pending}
                  onChange={(event) => setGroupId(event.currentTarget.value)}
                >
                  <option value="">
                    {de ? "Gruppe wählen" : "Choose a group"}
                  </option>
                  {groups
                    .filter((group) => group.active || group.id === groupId)
                    .map((group) => (
                      <option
                        key={group.id}
                        value={group.id}
                        disabled={!group.active}
                      >
                        {labelFor(group, locale, fallbackLocale)}
                      </option>
                    ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor={id + "-kind"}>
                  {de ? "Datentyp" : "Data type"}
                </FieldLabel>
                <select
                  id={id + "-kind"}
                  className="input"
                  value={kind}
                  disabled={mutation.pending || counts}
                  onChange={(event) => {
                    const next = attributeKinds.find(
                      (candidate) => candidate === event.currentTarget.value,
                    );
                    if (next) {
                      setKind(next);
                      setDefaultValue(null);
                    }
                  }}
                >
                  {attributeKinds.map((candidate) => (
                    <option key={candidate} value={candidate}>
                      {attributeKindLabel(candidate, locale)}
                    </option>
                  ))}
                </select>
              </Field>
              {kind === "measurement" && (
                <Field>
                  <FieldLabel htmlFor={id + "-unit"}>
                    {de ? "Vorgabeeinheit" : "Reference unit"}
                  </FieldLabel>
                  <select
                    id={id + "-unit"}
                    className="input"
                    value={unitCode}
                    disabled={mutation.pending || counts}
                    onChange={(event) => setUnitCode(event.currentTarget.value)}
                  >
                    <option value="">
                      {de ? "Einheit wählen" : "Choose a unit"}
                    </option>
                    {technicalUnits.map((unit) => (
                      <option key={unit.code} value={unit.code}>
                        {unit.symbol}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
            {counts && (
              <p className={styles.meta}>
                {de
                  ? "Verwendete Definitionen behalten ihren Typ und ihre Einheit. Lege für eine andere Struktur ein neues Merkmal an."
                  : "Definitions in use keep their type and unit. Create a new attribute for a different structure."}
              </p>
            )}
            <div className={styles.actions}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={filterable}
                  disabled={mutation.pending}
                  onChange={(event) =>
                    setFilterable(event.currentTarget.checked)
                  }
                />
                {de ? "Filterbar" : "Filterable"}
              </label>
              {text && (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={translatable}
                    disabled={mutation.pending}
                    onChange={(event) =>
                      setTranslatable(event.currentTarget.checked)
                    }
                  />
                  {de ? "Übersetzbare Werte" : "Translatable values"}
                </label>
              )}
              {selection && (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={variantAxis}
                    disabled={mutation.pending}
                    onChange={(event) =>
                      setVariantAxis(event.currentTarget.checked)
                    }
                  />
                  {de
                    ? "Als Variantenachse geeignet"
                    : "Eligible as a variant axis"}
                </label>
              )}
            </div>
            <div className={styles.fields}>
              {numeric &&
                limitInput("minNumeric", de ? "Mindestwert" : "Minimum")}
              {numeric &&
                limitInput("maxNumeric", de ? "Höchstwert" : "Maximum")}
              {(kind === "decimal" || kind === "measurement") &&
                limitInput(
                  "precision",
                  de ? "Dezimalpräzision" : "Precision",
                  12,
                )}
              {text &&
                limitInput(
                  "maxLength",
                  de ? "Maximale Textlänge" : "Maximum text length",
                  16000,
                )}
              {kind === "multi" &&
                limitInput(
                  "minOptions",
                  de ? "Mindestanzahl Optionen" : "Minimum options",
                  100,
                )}
              {kind === "multi" &&
                limitInput(
                  "maxOptions",
                  de ? "Höchstanzahl Optionen" : "Maximum options",
                  100,
                )}
            </div>
            <AttributeValueField
              label={de ? "Standardwert" : "Default value"}
              definition={{
                ...rule,
                minNumeric: decimalLimitsValid ? rule.minNumeric : null,
                maxNumeric: decimalLimitsValid ? rule.maxNumeric : null,
              }}
              value={defaultValue}
              persisted={definition?.defaultValue}
              fallbackLocale={fallbackLocale}
              onChange={setDefaultValue}
              locale={locale}
              disabled={mutation.pending}
            />
          </>
        )}
        {target.kind === "option" && (
          <div className={styles.actions}>
            <Field>
              <FieldLabel htmlFor={id + "-color"}>
                {de ? "Farbe" : "Color"}
              </FieldLabel>
              <select
                id={id + "-color"}
                className="input"
                value={color}
                disabled={mutation.pending}
                onChange={(event) =>
                  setColor(
                    ERP_TAG_COLORS.find(
                      (candidate) => candidate === event.currentTarget.value,
                    ) ?? "",
                  )
                }
              >
                <option value="">{de ? "Ohne Farbe" : "No color"}</option>
                {ERP_TAG_COLORS.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {colorLabel(candidate, locale)}
                  </option>
                ))}
              </select>
            </Field>
            {color && <TagColor color={color} locale={locale} />}
          </div>
        )}
        <div className={styles.actions}>
          <Button type="submit" disabled={!valid || mutation.pending}>
            {mutation.pending
              ? de
                ? "Wird gespeichert …"
                : "Saving…"
              : de
                ? "Speichern"
                : "Save"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={mutation.pending}
          >
            {de ? "Abbrechen" : "Cancel"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
