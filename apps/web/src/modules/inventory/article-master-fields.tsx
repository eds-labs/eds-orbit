"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { StudioControlText } from "@/platform/studio/layout-runtime";
import type { ArticleAdditionalStudioMasterKey } from "../../../../../packages/studio/src/inventory-full-fields.ts";
import { erpCountryCodes } from "../../../../../packages/module-contracts/src/countries.ts";
import { useInventoryAccess } from "./access";
import {
  articleListPath,
  articlePath,
  type ArticleDetail,
  type ArticleList,
} from "./api";
import type { ArticleDraft } from "./article-drafts";
import { articleHref } from "./article-navigation";
import {
  articleConditions,
  articleMasterMessage,
  articleTypes,
  countryLabel,
  createTaxClass,
  masterFieldLabel,
  masterValueLabel,
  patchTaxClass,
  taxClassesPath,
  type ArticleCondition,
  type ArticleMasterField,
  type ArticleStockMode,
  type ArticleType,
  type TaxClass,
} from "./article-master-api";
import {
  articleAttributesPath,
  labelFor,
  type EffectiveAttributes,
} from "./attribute-api";
import { effectiveAttributeIssueLabel } from "./article-attributes";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./article-details.module.css";

export type MasterSection = "master" | "release" | "commercial" | "internal";

export function masterSectionForField(
  field?: ArticleMasterField,
): MasterSection {
  if (
    field === "salesEnabled" ||
    field === "purchasingEnabled" ||
    field === "stockMode"
  )
    return "release";
  if (
    field === "originCountry" ||
    field === "customsCode" ||
    field === "customsSystem" ||
    field === "taxClassId"
  )
    return "commercial";
  if (field === "internalNote") return "internal";
  return "master";
}

export function CountryOptions({ locale }: { locale: Locale }) {
  const options = useMemo(
    () =>
      erpCountryCodes.map((code) => ({
        code,
        label: countryLabel(code, locale),
      })),
    [locale],
  );
  return (
    <>
      {options.map(({ code, label }) => (
        <option key={code} value={code}>
          {label}
        </option>
      ))}
    </>
  );
}

export function TaxClassOptions({
  items,
  locale,
  includeInactive = false,
  currentId,
}: {
  items: Pick<TaxClass, "id" | "code" | "name" | "active">[];
  locale: Locale;
  includeInactive?: boolean;
  currentId?: string | null;
}) {
  return (
    <>
      {items
        .filter(
          ({ active, id }) => active || includeInactive || id === currentId,
        )
        .map(({ id, code, name, active }) => (
          <option key={id} value={id} disabled={!active && !includeInactive}>
            {code +
              " · " +
              name +
              (!active ? (locale === "de" ? " · Inaktiv" : " · Inactive") : "")}
          </option>
        ))}
    </>
  );
}

function TaxClassDialog({
  base,
  locale,
  record,
  onClose,
  onSaved,
}: {
  base: string;
  locale: Locale;
  record: TaxClass | null;
  onClose: () => void;
  onSaved: (item: TaxClass) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [code, setCode] = useState(record?.code ?? "");
  const [name, setName] = useState(record?.name ?? "");
  const [active, setActive] = useState(record?.active ?? true);
  const [rate, setRate] = useState(
    record?.pricePreviewTaxBasisPoints == null ? "" : String(record.pricePreviewTaxBasisPoints / 100).replace(".", locale === "de" ? "," : "."),
  );
  const normalizedRate = rate.trim().replace(",", ".");
  const basisPoints = normalizedRate === "" ? null : Math.round(Number(normalizedRate) * 100);
  const invalidRate = basisPoints !== null &&
    (!/^\d{1,3}(?:\.\d{1,2})?$/.test(normalizedRate) || basisPoints > 10_000);
  const mutation = useMutation();

  async function save() {
    if (invalidRate) return;
    const saved = await mutation.run(async () => {
      try {
        return record
          ? await patchTaxClass(base, record.id, {
              version: record.version,
              name: name.trim(),
              active,
              pricePreviewTaxBasisPoints: basisPoints,
            })
          : await createTaxClass(base, {
              code: code.trim().toUpperCase(),
              name: name.trim(),
              pricePreviewTaxBasisPoints: basisPoints,
            });
      } catch (error) {
        if (error instanceof ApiError)
          throw new Error(articleMasterMessage(error.code, locale));
        throw error;
      }
    });
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      title={
        record
          ? L("Steuerklasse bearbeiten", "Edit tax class")
          : L("Steuerklasse anlegen", "Create tax class")
      }
      onClose={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <div className={styles.stack}>
        <Field>
          <FieldLabel htmlFor="tax-class-code">
            {L("Steuerklassencode", "Tax class code")}
          </FieldLabel>
          <Input
            id="tax-class-code"
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
            readOnly={!!record}
            maxLength={32}
            disabled={mutation.pending}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="tax-class-name">
            {L("Name der Steuerklasse", "Tax class name")}
          </FieldLabel>
          <Input
            id="tax-class-name"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            maxLength={160}
            disabled={mutation.pending}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="tax-class-preview-rate">
            {L("Steuersatz für die Preisvorschau (%)", "VAT rate for price previews (%)")}
          </FieldLabel>
          <Input
            id="tax-class-preview-rate"
            inputMode="decimal"
            maxLength={6}
            value={rate}
            onChange={(event) => setRate(event.currentTarget.value)}
            aria-invalid={invalidRate}
            aria-describedby={invalidRate ? "tax-class-preview-rate-error" : undefined}
            disabled={mutation.pending}
          />
          {invalidRate && (
            <small id="tax-class-preview-rate-error">
              {L("Gib einen Steuersatz von 0 bis 100 % ein.", "Enter a rate between 0 and 100%.")}
            </small>
          )}
        </Field>
        {record && (
          <label>
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.currentTarget.checked)}
              disabled={mutation.pending}
            />{" "}
            {L("Steuerklasse aktiv", "Tax class active")}
          </label>
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={mutation.pending}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
          <Button
            type="button"
            onClick={() => void save()}
            disabled={
              mutation.pending ||
              invalidRate ||
              !name.trim() ||
              (!record &&
                !/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(code.trim().toUpperCase()))
            }
          >
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : L("Steuerklasse speichern", "Save tax class")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function TaxClassField({
  base,
  locale,
  id,
  article,
  draft,
  disabled,
  fieldError,
  text,
}: {
  base: string;
  locale: Locale;
  id: string;
  article: ArticleDetail;
  draft: ArticleDraft;
  disabled: boolean;
  fieldError: boolean;
  text?: StudioControlText;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const { settings } = useInventoryAccess();
  const catalog = useInventoryQuery<{ items: TaxClass[] }>(
    taxClassesPath(base),
  );
  const [dialog, setDialog] = useState<{ record: TaxClass | null } | null>(
    null,
  );
  const items = catalog.data?.items ?? [];
  const selected = items.find(({ id }) => id === draft.master.taxClassId);
  const current = article.master.taxClass;
  const options =
    current && !items.some(({ id }) => id === current.id)
      ? [...items, current]
      : items;
  return (
    <Field>
      <FieldLabel htmlFor={id}>
        {text?.label ?? masterFieldLabel("taxClassId", locale)}
      </FieldLabel>
      <select
        className="input"
        id={id}
        value={draft.master.taxClassId ?? ""}
        onChange={(event) =>
          draft.setMaster({ taxClassId: event.currentTarget.value || null })
        }
        disabled={disabled || catalog.loading || !!catalog.error}
        aria-invalid={fieldError || undefined}
        aria-describedby={text?.helpText ? id + "-hint" : undefined}
      >
        <option value="">
          {L("Keine Steuerklasse zugeordnet", "No tax class assigned")}
        </option>
        <TaxClassOptions
          items={options}
          locale={locale}
          currentId={draft.master.taxClassId}
        />
      </select>
      <p className="field-hint" id={id + "-hint"}>
        {L(
          "Die Steuerklasse ist eine Zuordnung. Belege verwenden weiterhin den dort gewählten Steuersatz.",
          "The tax class records a classification. Documents continue to use their selected tax rate.",
        )}
        {text?.helpText && " " + text.helpText}
      </p>
      {catalog.error && (
        <InventoryRequestError
          error={catalog.error}
          locale={locale}
          retry={catalog.refresh}
        />
      )}
      {settings && !disabled && (
        <div className={styles.actions}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setDialog({ record: null })}
          >
            {L("Steuerklasse anlegen", "Create tax class")}
          </Button>
          {selected && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setDialog({ record: selected })}
            >
              {L("Steuerklasse bearbeiten", "Edit tax class")}
            </Button>
          )}
        </div>
      )}
      {dialog && (
        <TaxClassDialog
          base={base}
          locale={locale}
          record={dialog.record}
          onClose={() => setDialog(null)}
          onSaved={(item) => {
            catalog.refresh({
              items: [...items.filter(({ id }) => id !== item.id), item].sort(
                (a, b) => a.code.localeCompare(b.code),
              ),
            });
            if (!dialog.record && item.active)
              draft.setMaster({ taxClassId: item.id });
            setDialog(null);
          }}
        />
      )}
    </Field>
  );
}

function SuccessorField({
  inputId,
  base,
  article,
  draft,
  disabled,
  locale,
  text,
  fieldError,
}: {
  inputId: string;
  base: string;
  article: ArticleDetail;
  draft: ArticleDraft;
  disabled: boolean;
  locale: Locale;
  text?: StudioControlText;
  fieldError?: boolean;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const { project } = useWorkspace();
  const [search, setSearch] = useState("");
  const q = search.trim();
  const candidate = useInventoryQuery<ArticleList>(
    !disabled && q.length >= 2
      ? articleListPath(base, {
          q,
          category: "all",
          descendants: true,
          location: "",
          page: 1,
          pageSize: 10,
          sort: "sku",
          direction: "asc",
        })
      : null,
  );
  const successorId = draft.master.successorArticleId;
  const persisted =
    article.master.successor?.id === successorId
      ? article.master.successor
      : null;
  const pending = useInventoryQuery<Pick<ArticleDetail, "id" | "sku" | "name">>(
    successorId && !persisted ? articlePath(base, successorId) : null,
  );
  const selected = persisted ?? pending.data;
  const candidates =
    candidate.data?.items.filter(({ id }) => id !== article.id) ?? [];
  return (
    <Field>
      <FieldLabel htmlFor={inputId}>
        {text?.label ?? masterFieldLabel("successorArticleId", locale)}
      </FieldLabel>
      {successorId && (
        <div className={styles.actions}>
          {selected ? (
            <Link href={articleHref(project.id, selected.id)}>
              {selected.sku + " · " + selected.name}
            </Link>
          ) : pending.loading ? (
            <Loading
              label={L(
                "Nachfolgeartikel wird geladen …",
                "Loading successor item…",
              )}
            />
          ) : (
            <p>
              {L(
                "Der ausgewählte Nachfolgeartikel ist derzeit nicht verfügbar.",
                "The selected successor is unavailable.",
              )}
            </p>
          )}
          {!disabled && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => draft.setMaster({ successorArticleId: null })}
            >
              {L("Zuordnung entfernen", "Remove assignment")}
            </Button>
          )}
        </div>
      )}
      {!disabled && (
        <>
          <Input
            id={inputId}
            type="search"
            aria-invalid={fieldError || undefined}
            aria-describedby={text?.helpText ? inputId + "-hint" : undefined}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            placeholder={L("Artikelnummer oder Bezeichnung", "SKU or name")}
          />
          {candidate.error && (
            <InventoryRequestError
              error={candidate.error}
              locale={locale}
              retry={candidate.refresh}
            />
          )}
          {candidate.loading && (
            <Loading
              label={L("Artikel werden gesucht …", "Searching items…")}
            />
          )}
          {candidate.fresh && !candidates.length && (
            <p className="field-hint">
              {L(
                "Keine passenden Artikel gefunden.",
                "No matching items found.",
              )}
            </p>
          )}
          {candidates.length > 0 && (
            <ul
              className={styles.stack}
              aria-label={L(
                "Mögliche Nachfolgeartikel",
                "Possible successor items",
              )}
            >
              {candidates.map((item) => (
                <li key={item.id}>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      draft.setMaster({ successorArticleId: item.id });
                      setSearch("");
                    }}
                  >
                    {item.sku + " · " + item.name}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {text?.helpText && (
        <p className="field-hint" id={inputId + "-hint"}>
          {text.helpText}
        </p>
      )}
      {disabled && !successorId && (
        <p>{L("Kein Nachfolgeartikel zugeordnet", "No successor assigned")}</p>
      )}
    </Field>
  );
}

export function ArticleConditionField({
  id,
  draft,
  locale,
  write,
  text,
}: {
  id: string;
  draft: ArticleDraft;
  locale: Locale;
  write: boolean;
  text?: StudioControlText;
}) {
  const inputId = id + "-master-condition";
  const issue =
    draft.issue?.kind === "invalid-master" &&
    draft.issue.masterField === "condition";
  return (
    <Field>
      <FieldLabel htmlFor={inputId}>
        {text?.label ?? masterFieldLabel("condition", locale)}
      </FieldLabel>
      <select
        className="input"
        id={inputId}
        value={draft.master.condition}
        disabled={!write || draft.saving}
        aria-invalid={issue || undefined}
        aria-describedby={
          issue ? id + "-error" : text?.helpText ? inputId + "-hint" : undefined
        }
        onChange={(event) =>
          draft.setMaster({
            condition: event.currentTarget.value as ArticleCondition,
          })
        }
      >
        {articleConditions.map((choice) => (
          <option key={choice} value={choice}>
            {masterValueLabel(choice, locale)}
          </option>
        ))}
      </select>
      {text?.helpText && (
        <p className="field-hint" id={inputId + "-hint"}>
          {text.helpText}
        </p>
      )}
    </Field>
  );
}

type ArticleMasterFieldProps = {
  article: ArticleDetail;
  draft: ArticleDraft;
  base: string;
  id: string;
  locale: Locale;
  write: boolean;
};

export function ArticleAdditionalMasterField({
  article,
  draft,
  base,
  id,
  locale,
  write,
  field,
  text,
}: ArticleMasterFieldProps & {
  field: ArticleAdditionalStudioMasterKey;
  text?: StudioControlText;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const disabled = !write || draft.saving;
  const master = draft.master;
  const fieldError =
    draft.issue?.kind === "invalid-master" && draft.issue.masterField === field;
  const inputId = id + "-master-" + field;
  const scope = {
    id: inputId,
    "aria-invalid": fieldError || undefined,
    "aria-describedby": fieldError
      ? id + "-error"
      : text?.helpText
        ? inputId + "-hint"
        : undefined,
  };
  const label = text?.label ?? masterFieldLabel(field, locale);
  let control: ReactNode;
  let hint: string | null = null;

  switch (field) {
    case "successorArticleId":
      return (
        <SuccessorField
          inputId={inputId}
          base={base}
          locale={locale}
          article={article}
          draft={draft}
          disabled={disabled}
          text={text}
          fieldError={fieldError}
        />
      );
    case "taxClassId":
      return (
        <TaxClassField
          id={inputId}
          base={base}
          locale={locale}
          article={article}
          draft={draft}
          disabled={disabled}
          text={text}
          fieldError={fieldError}
        />
      );
    case "articleType":
      control = (
        <select
          className="input"
          {...scope}
          value={master.articleType}
          disabled={disabled || article.master.articleType === "bundle"}
          onChange={(event) => {
            const articleType = event.currentTarget.value as ArticleType;
            draft.setMaster({
              articleType,
              ...(articleType === "service"
                ? { stockMode: "none" as const }
                : {}),
            });
          }}
        >
          {articleTypes
            .filter(
              (choice) =>
                choice !== "bundle" || article.master.articleType === "bundle",
            )
            .map((choice) => (
              <option key={choice} value={choice}>
                {masterValueLabel(choice, locale)}
              </option>
            ))}
        </select>
      );
      break;
    case "releaseDate":
    case "discontinueDate": {
      const day = master[field];
      if (day && master.projectDay) {
        if (day > master.projectDay) {
          hint =
            field === "releaseDate"
              ? L("Markteinführung geplant", "Scheduled release")
              : L("Sortimentsauslauf geplant", "Scheduled discontinuation");
        } else {
          hint =
            day === master.projectDay
              ? L("Termin ist heute", "Scheduled for today")
              : L("Termin liegt in der Vergangenheit", "Date has passed");
        }
      }
      control = (
        <Input
          type="date"
          {...scope}
          value={day ?? ""}
          readOnly={disabled}
          onChange={(event) =>
            draft.setMaster({ [field]: event.currentTarget.value || null })
          }
        />
      );
      break;
    }
    case "salesEnabled":
    case "purchasingEnabled":
      return (
        <Field>
          <label className="field-label" htmlFor={inputId}>
            <input
              type="checkbox"
              {...scope}
              checked={master[field]}
              disabled={
                disabled ||
                (field === "purchasingEnabled" &&
                  master.articleType === "bundle")
              }
              onChange={(event) =>
                draft.setMaster({ [field]: event.currentTarget.checked })
              }
            />{" "}
            {label}
          </label>
          {text?.helpText && (
            <p className="field-hint" id={inputId + "-hint"}>
              {text.helpText}
            </p>
          )}
        </Field>
      );
    case "stockMode":
      if (master.articleType === "bundle") {
        hint = L(
          "Der verfügbare Setbestand ergibt sich aus den Komponenten.",
          "Bundle availability comes from its components.",
        );
      } else if (master.articleType === "service") {
        hint = L(
          "Dienstleistungen haben keinen physischen Bestand.",
          "Services have no physical stock.",
        );
      }
      control = (
        <select
          className="input"
          {...scope}
          value={master.stockMode}
          disabled={
            disabled ||
            master.articleType === "service" ||
            master.articleType === "bundle"
          }
          onChange={(event) =>
            draft.setMaster({
              stockMode: event.currentTarget.value as ArticleStockMode,
            })
          }
        >
          <option value="tracked">{masterValueLabel("tracked", locale)}</option>
          <option value="none">{masterValueLabel("none", locale)}</option>
        </select>
      );
      break;
    case "originCountry":
      control = (
        <select
          className="input"
          {...scope}
          value={master.originCountry ?? ""}
          disabled={disabled}
          onChange={(event) =>
            draft.setMaster({
              originCountry: event.currentTarget.value || null,
            })
          }
        >
          <option value="">
            {L(
              "Kein Ursprungsland zugeordnet",
              "No country of origin assigned",
            )}
          </option>
          <CountryOptions locale={locale} />
        </select>
      );
      break;
    case "customsCode":
    case "customsSystem":
      control = (
        <Input
          {...scope}
          value={master[field] ?? ""}
          readOnly={disabled}
          autoComplete="off"
          maxLength={40}
          placeholder={
            field === "customsSystem"
              ? L("Optional, z. B. HS", "Optional, e.g. HS")
              : undefined
          }
          onChange={(event) =>
            draft.setMaster({ [field]: event.currentTarget.value || null })
          }
        />
      );
      break;
    case "internalNote":
      control = (
        <Textarea
          {...scope}
          value={master.internalNote ?? ""}
          readOnly={disabled}
          rows={4}
          maxLength={4000}
          onChange={(event) =>
            draft.setMaster({ internalNote: event.currentTarget.value || null })
          }
        />
      );
      break;
  }
  return (
    <Field>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      {control}
      {(hint || text?.helpText) && (
        <p className="field-hint" id={inputId + "-hint"}>
          {[hint, text?.helpText].filter(Boolean).join(" ")}
        </p>
      )}
    </Field>
  );
}

export function ArticleAdditionalMasterFields({
  section,
  showCondition = true,
  ...props
}: ArticleMasterFieldProps & {
  section: MasterSection | "all";
  showCondition?: boolean;
}) {
  const { article, base, draft, id, locale, write } = props;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const renderFields = (fields: readonly ArticleAdditionalStudioMasterKey[]) =>
    fields.map((field) => (
      <ArticleAdditionalMasterField key={field} {...props} field={field} />
    ));

  return (
    <div className={styles.stack} id={id + "-master"} tabIndex={-1}>
      {(section === "master" || section === "all") && (
        <fieldset className={styles.masterGroup}>
          <legend className="field-label">
            {L("Artikeltyp und Termine", "Item type and dates")}
          </legend>
          <div className={styles.formGrid}>
            <ArticleAdditionalMasterField {...props} field="articleType" />
            {showCondition && (
              <ArticleConditionField
                id={id}
                draft={draft}
                locale={locale}
                write={write}
              />
            )}
            {renderFields(["releaseDate", "discontinueDate"])}
          </div>
          <ArticleAdditionalMasterField {...props} field="successorArticleId" />
        </fieldset>
      )}
      {(section === "release" || section === "all") && (
        <fieldset className={styles.masterGroup}>
          <legend className="field-label">
            {L(
              "Freigaben und Bestandsführung",
              "Permissions and inventory tracking",
            )}
          </legend>
          <div className={styles.formGrid}>
            {renderFields(["salesEnabled", "purchasingEnabled", "stockMode"])}
          </div>
          <ArticleEligibility
            article={article}
            locale={locale}
            base={base}
            unsaved={draft.masterChangedFields.some(
              (field) =>
                masterSectionForField(field) === "release" ||
                field === "articleType",
            )}
          />
        </fieldset>
      )}
      {(section === "commercial" || section === "all") && (
        <fieldset className={styles.masterGroup}>
          <legend className="field-label">
            {L("Kaufmännische Angaben", "Commercial information")}
          </legend>
          <div className={styles.formGrid}>
            {renderFields([
              "taxClassId",
              "originCountry",
              "customsCode",
              "customsSystem",
            ])}
          </div>
        </fieldset>
      )}
      {(section === "internal" || section === "all") && (
        <ArticleAdditionalMasterField {...props} field="internalNote" />
      )}
    </div>
  );
}

export function ArticleEligibility({
  article,
  locale,
  base,
  unsaved = false,
}: {
  article: ArticleDetail;
  locale: Locale;
  base: string;
  unsaved?: boolean;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const quality = useInventoryQuery<EffectiveAttributes>(
    article.attributeQuality !== "complete"
      ? articleAttributesPath(base, article.id)
      : null,
  );
  const affected =
    quality.data?.items.filter(
      ({ issue, conflict }) => issue !== null || conflict,
    ) ?? [];
  const operations = [
    { label: L("Verkauf", "Sales"), reason: article.master.eligibility.sale },
    {
      label: L("Einkauf", "Purchasing"),
      reason: article.master.eligibility.purchase,
    },
    { label: L("Bestand", "Stock"), reason: article.master.eligibility.stock },
  ];
  return (
    <div className={styles.stack}>
      {unsaved && (
        <p className="field-hint">
          {L(
            "Die Verwendbarkeit bezieht sich auf den gespeicherten Stand.",
            "Eligibility describes the saved item.",
          )}
        </p>
      )}
      <dl
        className={styles.facts}
        aria-label={L("Effektive Verwendbarkeit", "Effective eligibility")}
      >
        {operations.map(({ label, reason }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Badge tone={reason ? "neutral" : "success"}>
                {reason ? L("Gesperrt", "Blocked") : L("Möglich", "Available")}
              </Badge>
              {reason && (
                <p className="field-hint">
                  {articleMasterMessage(reason, locale)}
                </p>
              )}
            </dd>
          </div>
        ))}
        <div>
          <dt>{masterFieldLabel("attributeQuality", locale)}</dt>
          <dd>
            <Badge
              tone={
                article.attributeQuality === "complete" ? "success" : "neutral"
              }
            >
              {masterValueLabel(article.attributeQuality, locale)}
            </Badge>
          </dd>
        </div>
      </dl>
      {quality.error && (
        <InventoryRequestError
          error={quality.error}
          locale={locale}
          retry={quality.refresh}
        />
      )}
      {affected.length > 0 && (
        <ul aria-label={L("Zu prüfende Merkmale", "Attributes to review")}>
          {affected.map(({ definition, issue }) => (
            <li key={definition.id}>
              {labelFor(definition, locale, quality.data?.defaultLocale)}
              {" · "}
              {issue
                ? effectiveAttributeIssueLabel(issue, locale)
                : L("Merkmalsvorgaben prüfen", "Review attribute rules")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
