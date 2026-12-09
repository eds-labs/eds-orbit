"use client";

import { useEffect, useId, useState } from "react";
import { patch, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./variants.module.css";

type Choice = { id: string; name: string; active: boolean };
type Defaults = {
  manufacturerId: string | null;
  brandId: string | null;
  itemGroupId: string | null;
  originCountry: string | null;
  customsCode: string | null;
  customsSystem: string | null;
  categoryIds: string[];
  primaryCategoryId: string | null;
  tagIds: string[];
};
type Choices = Record<
  "manufacturers" | "brands" | "itemGroups" | "categories" | "tags",
  Choice[]
>;
type Group = {
  version: number;
  active: boolean;
  defaults: Defaults;
  choices: Choices;
  affectedVariants: number;
};
const scalarFields = [
  "manufacturerId",
  "brandId",
  "itemGroupId",
  "originCountry",
  "customs",
  "primaryCategory",
] as const;
type Scalar = (typeof scalarFields)[number];
type Policy = {
  emptyFields: Scalar[];
  excludedCategoryIds: string[];
  excludedTagIds: string[];
  withoutGroupCategories: boolean;
  withoutGroupTags: boolean;
};
type Child = {
  version: number;
  groupVersion: number;
  own: Defaults;
  inherited: Defaults;
  effective: Defaults;
  policy: Policy;
  primaryConflict: boolean;
  choices: Choices;
};
type Impact = {
  affectedVariants: number;
  newlyMissingRequired: number;
  newlyInvalid: number;
  blocked: boolean;
  overrideCount: number;
  explicitEmptyCount: number;
};
type Localize = (de: string, en: string) => string;

function issueText(error: unknown, L: Localize) {
  const code = error instanceof Error && "code" in error ? error.code : "";
  if (typeof code === "string" && code.includes("VERSION_CONFLICT"))
    return L(
      "Die Variante oder Gruppe wurde inzwischen geändert. Lade die aktuellen Daten neu.",
      "The variant or group changed. Reload the latest data.",
    );
  if (
    typeof code === "string" &&
    (code.includes("IMPACT") || code.includes("REQUIRED"))
  )
    return L(
      "Aktive Varianten hätten danach neue Pflichtdatenkonflikte.",
      "Active variants would have new required-data conflicts.",
    );
  return L(
    "Die Änderung konnte nicht gespeichert werden. Prüfe die ausgewählten Werte.",
    "The change could not be saved. Check the selected values.",
  );
}

function Selection({
  label,
  choices,
  value,
  disabled,
  onChange,
}: {
  label: string;
  choices: Choice[];
  value: string | null;
  disabled: boolean;
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        id={id}
        className="input"
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value || null)}
      >
        <option value="">–</option>
        {choices.map((item) => (
          <option
            key={item.id}
            value={item.id}
            disabled={!item.active && item.id !== value}
          >
            {item.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

function MemberChoices({
  label,
  choices,
  selected,
  disabled,
  onChange,
}: {
  label: string;
  choices: Choice[];
  selected: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset disabled={disabled} className={styles.stack}>
      <legend>{label}</legend>
      {choices.map((item) => (
        <label key={item.id}>
          <input
            type="checkbox"
            checked={selected.includes(item.id)}
            disabled={!item.active && !selected.includes(item.id)}
            onChange={(event) =>
              onChange(
                event.currentTarget.checked
                  ? [...selected, item.id]
                  : selected.filter((id) => id !== item.id),
              )
            }
          />{" "}
          {item.name}
        </label>
      ))}
    </fieldset>
  );
}

export function VariantGroupMasterPanel({
  base,
  groupId,
  locale,
  editable,
  onSaved,
}: {
  base: string;
  groupId: string;
  locale: Locale;
  editable: boolean;
  onSaved?: () => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const path = `${base}/variant-groups/${groupId}/master-defaults`;
  const loaded = useInventoryQuery<Group>(path);
  const [fresh, setFresh] = useState<Group>();
  const [draft, setDraft] = useState<Defaults>();
  const [impact, setImpact] = useState<Impact>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const view = fresh ?? loaded.data;
  if (!view)
    return loaded.error ? (
      <InventoryRequestError
        error={loaded.error}
        locale={locale}
        retry={loaded.refresh}
      />
    ) : (
      <Loading
        label={L(
          "Gruppenstammdaten werden geladen …",
          "Loading group defaults…",
        )}
      />
    );
  const current = draft ?? view.defaults;
  const disabled = !editable || !view.active || pending;
  function change(values: Partial<Defaults>) {
    setDraft({ ...current, ...values });
    setImpact(undefined);
  }
  async function submit(save: boolean) {
    if (!draft || !view || (save && (!impact || impact.blocked))) return;
    const input = { ...draft, version: view.version };
    setError(undefined);
    setPending(true);
    try {
      if (save) {
        setFresh(await patch<Group>(path, input));
        setDraft(undefined);
        setImpact(undefined);
        onSaved?.();
      } else setImpact(await post<Impact>(path + "/impact", input));
    } catch (problem) {
      setError(issueText(problem, L));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className={styles.stack}>
      <p>
        {L("Varianten in dieser Gruppe", "Variants in this group")}:{" "}
        {view.affectedVariants}
      </p>
      <Selection
        label={L("Hersteller", "Manufacturer")}
        choices={view.choices.manufacturers}
        value={current.manufacturerId}
        disabled={disabled}
        onChange={(manufacturerId) => change({ manufacturerId })}
      />
      <Selection
        label={L("Marke", "Brand")}
        choices={view.choices.brands}
        value={current.brandId}
        disabled={disabled}
        onChange={(brandId) => change({ brandId })}
      />
      <Selection
        label={L("Warengruppe", "Item group")}
        choices={view.choices.itemGroups}
        value={current.itemGroupId}
        disabled={disabled}
        onChange={(itemGroupId) => change({ itemGroupId })}
      />
      {(["originCountry", "customsCode", "customsSystem"] as const).map(
        (field) => (
          <Field key={field}>
            <FieldLabel htmlFor={`${id}-${field}`}>
              {field === "originCountry"
                ? L("Ursprungsland (ISO)", "Country of origin (ISO)")
                : field === "customsCode"
                  ? L("Zolltarifnummer", "Customs code")
                  : L("Zollsystem", "Customs system")}
            </FieldLabel>
            <Input
              id={`${id}-${field}`}
              value={current[field] ?? ""}
              maxLength={field === "originCountry" ? 2 : 40}
              disabled={disabled}
              onChange={(event) =>
                change({ [field]: event.currentTarget.value || null })
              }
            />
          </Field>
        ),
      )}
      <MemberChoices
        label={L("Gruppenkategorien", "Group categories")}
        choices={view.choices.categories}
        selected={current.categoryIds}
        disabled={disabled}
        onChange={(categoryIds) =>
          change({
            categoryIds,
            primaryCategoryId:
              current.primaryCategoryId &&
              categoryIds.includes(current.primaryCategoryId)
                ? current.primaryCategoryId
                : null,
          })
        }
      />
      <Selection
        label={L("Hauptkategorie der Gruppe", "Group primary category")}
        choices={view.choices.categories.filter(({ id }) =>
          current.categoryIds.includes(id),
        )}
        value={current.primaryCategoryId}
        disabled={disabled}
        onChange={(primaryCategoryId) => change({ primaryCategoryId })}
      />
      <MemberChoices
        label={L("Gruppen-Tags", "Group tags")}
        choices={view.choices.tags}
        selected={current.tagIds}
        disabled={disabled}
        onChange={(tagIds) => change({ tagIds })}
      />
      {impact && (
        <Alert kind={impact.blocked ? "error" : "info"}>
          {impact.affectedVariants}{" "}
          {L(
            "Varianten mit geänderten effektiven Werten",
            "variants with changed effective values",
          )}
          . {impact.newlyMissingRequired}{" "}
          {L("neue fehlende Pflichtwerte", "new missing required values")}.{" "}
          {impact.newlyInvalid}{" "}
          {L("weitere neue Konflikte", "other new conflicts")}.
          {impact.blocked && (
            <>
              {" "}
              {L(
                "Speichern ist wegen aktiver Varianten gesperrt.",
                "Active variants block saving.",
              )}
            </>
          )}
        </Alert>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      {editable && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={!draft || disabled}
            onClick={() => void submit(false)}
          >
            {L("Auswirkungen prüfen", "Review impact")}
          </Button>{" "}
          <Button
            type="button"
            disabled={!draft || !impact || impact.blocked || disabled}
            onClick={() => void submit(true)}
          >
            {L("Gruppenstammdaten speichern", "Save group defaults")}
          </Button>
        </div>
      )}
    </div>
  );
}

const sourceFields: Record<Scalar, keyof Defaults> = {
  manufacturerId: "manufacturerId",
  brandId: "brandId",
  itemGroupId: "itemGroupId",
  originCountry: "originCountry",
  customs: "customsCode",
  primaryCategory: "primaryCategoryId",
};

export type VariantChildDraftState = { dirty: boolean; saving: boolean };

export function VariantChildMasterPanel({
  base,
  articleId,
  locale,
  editable,
  onSaved,
  onDraftStateChange,
}: {
  base: string;
  articleId: string;
  locale: Locale;
  editable: boolean;
  onSaved?: () => void;
  onDraftStateChange?: (state: VariantChildDraftState) => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const path = `${base}/articles/${articleId}/variant-master`;
  const loaded = useInventoryQuery<Child>(path);
  const [fresh, setFresh] = useState<Child>();
  const [draft, setDraft] = useState<Policy>();
  const [reset, setReset] = useState<Scalar[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const dirty = Boolean(draft);
  useEffect(() => {
    onDraftStateChange?.({ dirty, saving: pending });
  }, [dirty, pending, onDraftStateChange]);
  const view = fresh ?? loaded.data;
  if (!view)
    return loaded.error ? (
      <InventoryRequestError
        error={loaded.error}
        locale={locale}
        retry={loaded.refresh}
      />
    ) : (
      <Loading
        label={L(
          "Vererbte Stammdaten werden geladen …",
          "Loading inherited article data…",
        )}
      />
    );
  const policy = draft ?? view.policy;
  const labels = {
    manufacturerId: L("Hersteller", "Manufacturer"),
    brandId: L("Marke", "Brand"),
    itemGroupId: L("Warengruppe", "Item group"),
    originCountry: L("Ursprungsland", "Country of origin"),
    customs: L("Zolltarif", "Customs code"),
    primaryCategory: L("Hauptkategorie", "Primary category"),
  };
  function changeField(field: Scalar, mode: string) {
    setDraft({
      ...policy,
      emptyFields:
        mode === "empty"
          ? [...new Set([...policy.emptyFields, field])]
          : policy.emptyFields.filter((item) => item !== field),
    });
    setReset((values) =>
      mode === "inherit" && !values.includes(field)
        ? [...values, field]
        : values.filter((item) => item !== field),
    );
  }
  async function save() {
    if (!draft || !view) return;
    setError(undefined);
    setPending(true);
    let saved = false;
    try {
      const result = await patch<Child>(path, {
        ...draft,
        reset,
        version: view.version,
        groupVersion: view.groupVersion,
      });
      setFresh(result);
      setDraft(undefined);
      setReset([]);
      saved = true;
      onSaved?.();
    } catch (problem) {
      setError(issueText(problem, L));
    } finally {
      setPending(false);
      onDraftStateChange?.({ dirty: !saved, saving: false });
    }
  }
  const disabled = !editable || pending;
  const excludedChoices = (
    choices: Choice[],
    sources: string[],
    exclusions: string[],
  ) =>
    choices
      .filter(({ id }) => sources.includes(id) || exclusions.includes(id))
      .map((item) => ({ ...item, active: true }));
  return (
    <section
      className={styles.stack}
      aria-label={L("Vererbung der Stammdaten", "Master data inheritance")}
    >
      <h3>{L("Vererbung der Stammdaten", "Master data inheritance")}</h3>
      {scalarFields.map((field) => {
        const hasOwn = view.own[sourceFields[field]] != null;
        const mode = policy.emptyFields.includes(field)
          ? "empty"
          : hasOwn && !reset.includes(field)
            ? "own"
            : "inherit";
        const choiceKey =
          field === "manufacturerId"
            ? "manufacturers"
            : field === "brandId"
              ? "brands"
              : field === "itemGroupId"
                ? "itemGroups"
                : field === "primaryCategory"
                  ? "categories"
                  : null;
        const next =
          mode === "inherit"
            ? view.inherited[sourceFields[field]]
            : mode === "own"
              ? view.own[sourceFields[field]]
              : null;
        const resolved =
          next && choiceKey
            ? view.choices[choiceKey].find(({ id }) => id === next)?.name
            : next;
        return (
          <Field key={field}>
            <FieldLabel htmlFor={`${id}-${field}`}>{labels[field]}</FieldLabel>
            <select
              id={`${id}-${field}`}
              className="input"
              disabled={disabled}
              value={mode}
              onChange={(event) =>
                changeField(field, event.currentTarget.value)
              }
            >
              {hasOwn && (
                <option value="own">
                  {L("Individueller Wert", "Individual value")}
                </option>
              )}
              <option value="inherit">
                {view.inherited[sourceFields[field]]
                  ? L(
                      "Von Variantengruppe geerbt",
                      "Inherited from variant group",
                    )
                  : L("Vererben, kein Gruppenwert", "Inherit, no group value")}
              </option>
              <option value="empty">
                {L("Bewusst leer", "Intentionally blank")}
              </option>
            </select>
            {resolved && <span className="field-hint">{resolved}</span>}
          </Field>
        );
      })}
      {view.primaryConflict && (
        <Alert kind="error">
          {L(
            "Die geerbte Hauptkategorie ist ausgeschlossen. Wähle eine eigene Hauptkategorie oder stelle die Vererbung wieder her.",
            "The inherited primary category is excluded. Select an individual primary category or restore inheritance.",
          )}
        </Alert>
      )}
      <label>
        <input
          type="checkbox"
          disabled={disabled}
          checked={policy.withoutGroupCategories}
          onChange={(event) =>
            setDraft({
              ...policy,
              withoutGroupCategories: event.currentTarget.checked,
            })
          }
        />{" "}
        {L("Keine Kategorien erben", "Inherit no categories")}
      </label>
      <MemberChoices
        label={L("Gruppenkategorien ausschließen", "Exclude group categories")}
        choices={excludedChoices(
          view.choices.categories,
          view.inherited.categoryIds,
          policy.excludedCategoryIds,
        )}
        selected={policy.excludedCategoryIds}
        disabled={disabled}
        onChange={(excludedCategoryIds) =>
          setDraft({ ...policy, excludedCategoryIds })
        }
      />
      <label>
        <input
          type="checkbox"
          disabled={disabled}
          checked={policy.withoutGroupTags}
          onChange={(event) =>
            setDraft({
              ...policy,
              withoutGroupTags: event.currentTarget.checked,
            })
          }
        />{" "}
        {L("Keine Tags erben", "Inherit no tags")}
      </label>
      <MemberChoices
        label={L("Gruppen-Tags ausschließen", "Exclude group tags")}
        choices={excludedChoices(
          view.choices.tags,
          view.inherited.tagIds,
          policy.excludedTagIds,
        )}
        selected={policy.excludedTagIds}
        disabled={disabled}
        onChange={(excludedTagIds) => setDraft({ ...policy, excludedTagIds })}
      />
      {error && <Alert kind="error">{error}</Alert>}
      {editable && (
        <Button
          type="button"
          disabled={disabled || !draft}
          onClick={() => void save()}
        >
          {L("Vererbung speichern", "Save inheritance")}
        </Button>
      )}
    </section>
  );
}
