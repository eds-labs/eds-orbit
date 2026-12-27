"use client";

import type { ReactNode } from "react";
import { Field, FieldError, FieldHint, FieldLabel, Input } from "@/components/ui/primitives";
import {
  StudioLayoutRuntime,
  type StudioControlText,
  type StudioNavigationState,
  type StudioValues,
} from "@/platform/studio/layout-runtime";
import type { Locale } from "@/lib/i18n";
import {
  articleStudioView,
  type ArticleStudioFieldId,
} from "../../../../../packages/studio/src/inventory.ts";
import { articleAdditionalStudioMasterKey } from "../../../../../packages/studio/src/inventory-full-fields.ts";
import type {
  StudioComplexComponent,
  StudioLayout,
  StudioRegisteredNode,
  StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import type { ArticleDetail } from "./api";
import { isArticleEan, type ArticleDraft } from "./article-drafts";
import { ArticleMakerFields } from "./article-maker-fields";
import {
  ArticleAdditionalMasterField,
  ArticleConditionField,
} from "./article-master-fields";
import styles from "./article-details.module.css";
import { unitLabelForCode } from "./unit-label";

type Localize = (de: string, en: string) => string;

/** Controlled article fields are reusable by the full article editor. */
function ArticleMasterFields({
  article,
  draft,
  id,
  write,
  L,
  locale,
  baseUnitLabel,
  renderLayout,
}: {
  article: ArticleDetail;
  draft: ArticleDraft;
  id: string;
  write: boolean;
  L: Localize;
  locale: Locale;
  baseUnitLabel?: string;
  renderLayout?: (
    render: (
      name: "sku" | "baseUnit" | "name" | "gtin",
      text: StudioControlText,
      editable: boolean,
    ) => ReactNode,
  ) => ReactNode;
}) {
  const legacyGtin =
    !isArticleEan(article.ean ?? "") && draft.ean === article.ean;
  const field =
    draft.issue && "field" in draft.issue ? draft.issue.field : null;
  const immutable = `${id}-immutable`;
  const stockHint = L(
    "Artikelnummer und Einheit sind schreibgeschützt. Sie bleiben mit den vorhandenen Lagerpositionen verknüpft.",
    "The item number and unit are read-only and remain linked to the existing stock positions.",
  );
  const gtinHint = L(
    "Optional, 8, 12, 13 oder 14 Ziffern mit gültiger Prüfziffer.",
    "Optional, 8, 12, 13 or 14 digits with a valid check digit.",
  );
  const stockField = (
    name: "sku" | "unit",
    value: string,
    text: StudioControlText,
  ) => (
    <Field>
      <FieldLabel htmlFor={`${id}-${name}`}>{text.label}</FieldLabel>
      <Input
        id={`${id}-${name}`}
        value={value}
        readOnly
        aria-describedby={
          renderLayout
            ? text.helpText
              ? `${id}-${name}-hint`
              : undefined
            : immutable
        }
      />
      {renderLayout && text.helpText && (
        <FieldHint id={`${id}-${name}-hint`}>
          {text.helpText}
        </FieldHint>
      )}
    </Field>
  );
  const controls = {
    sku: (text: StudioControlText) => stockField("sku", article.sku, text),
    baseUnit: (text: StudioControlText) =>
      stockField("unit", baseUnitLabel ?? unitLabelForCode(article.baseUnitCode ?? article.unit, locale), text),
    name: ({ label, helpText }: StudioControlText, editable = write) => (
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>{label}</FieldLabel>
        <Input
          id={`${id}-name`}
          value={draft.name}
          onChange={(event) => draft.setName(event.target.value)}
          disabled={draft.saving}
          readOnly={!editable}
          required
          maxLength={500}
          aria-invalid={field === "name" || undefined}
          aria-describedby={
            [
              field === "name" ? `${id}-name-error` : undefined,
              helpText ? `${id}-name-hint` : undefined,
            ].filter(Boolean).join(" ") || undefined
          }
        />
        {field === "name" && <FieldError id={`${id}-name-error`}>
          {L("Gib eine Bezeichnung mit bis zu 500 Zeichen ein.", "Enter a name of up to 500 characters.")}
        </FieldError>}
        {helpText && (
          <FieldHint id={`${id}-name-hint`}>
            {helpText}
          </FieldHint>
        )}
      </Field>
    ),
    gtin: ({ label, helpText }: StudioControlText, editable = write) => (
      <Field>
        <FieldLabel htmlFor={`${id}-ean`}>{label}</FieldLabel>
        <Input
          id={`${id}-ean`}
          value={draft.ean}
          onChange={(event) => draft.setEan(event.target.value)}
          inputMode="numeric"
          maxLength={14}
          disabled={draft.saving}
          readOnly={!editable}
          aria-invalid={field === "ean" || undefined}
          aria-describedby={field === "ean"
            ? `${id}-ean-error ${id}-ean-hint`
            : `${id}-ean-hint`}
        />
        {field === "ean" && <FieldError id={`${id}-ean-error`}>
          {draft.issue?.kind === "identifier-conflict"
            ? L("Diese Kennung ist in diesem Projekt bereits vergeben.", "This code is already assigned in this project.")
            : L("Gib eine EAN / GTIN mit gültiger Prüfziffer ein oder lasse das Feld leer.", "Enter an EAN / GTIN with a valid check digit, or leave it blank.")}
        </FieldError>}
        <FieldHint id={`${id}-ean-hint`}>
          {gtinHint}
          {helpText && helpText !== gtinHint ? " " + helpText : ""}
        </FieldHint>
        {legacyGtin && (
          <FieldHint>
            {L(
              "Diese vorhandene Kennung hat eine ungültige Prüfziffer. Beim Ändern wird der neue Wert geprüft.",
              "This existing code has an invalid check digit. A replacement must pass validation.",
            )}
          </FieldHint>
        )}
      </Field>
    ),
  };
  if (renderLayout)
    return renderLayout((key, text, editable) => controls[key](text, editable));

  return (
    <>
      <div className={styles.formGrid}>
        {controls.sku({ label: L("Artikelnummer / SKU", "Item number / SKU") })}
        {controls.baseUnit({ label: L("Basiseinheit", "Base unit") })}
      </div>
      <FieldHint id={immutable}>
        {stockHint}
      </FieldHint>
      <div className={styles.formGrid}>
        {controls.name({ label: L("Bezeichnung", "Name") })}
        {controls.gtin({ label: "EAN / GTIN" })}
      </div>
    </>
  );
}

export function ArticleGeneralFields({
  article,
  draft,
  base,
  id,
  write,
  locale,
  baseUnitLabel,
  layout,
  view = articleStudioView,
  navigation,
  conditionValues,
  canReadComponent,
  hasComponentLicense,
  renderComponent,
  errorFieldId,
  errorComponentId,
  errorFocusId,
  retainPanels,
}: {
  article: ArticleDetail;
  draft: ArticleDraft;
  base: string;
  id: string;
  write: boolean;
  locale: Locale;
  baseUnitLabel?: string;
  layout: StudioLayout | null;
  view?: StudioView;
  navigation?: StudioNavigationState;
  conditionValues?: StudioValues;
  canReadComponent?: (component: StudioComplexComponent) => boolean;
  hasComponentLicense?: (key: string) => boolean;
  renderComponent?: (
    node: StudioRegisteredNode,
    component: StudioComplexComponent,
  ) => ReactNode;
  errorFieldId?: string;
  errorComponentId?: string;
  errorFocusId?: string;
  retainPanels?: boolean;
}) {
  const identityProps = {
    article,
    draft,
    id,
    write,
    baseUnitLabel,
    locale,
    L: (de: string, en: string) => (locale === "de" ? de : en),
  };
  const makerProps = { article, draft, base, id, write, locale };
  if (!layout) {
    return (
      <>
        <ArticleMasterFields {...identityProps} />
        <ArticleMakerFields {...makerProps} />
      </>
    );
  }

  return (
    <ArticleMasterFields
      {...identityProps}
      renderLayout={(identity) => (
        <ArticleMakerFields
          {...makerProps}
          renderLayout={(maker) => {
            const controls: Record<
              ArticleStudioFieldId,
              (text: StudioControlText, editable: boolean) => ReactNode
            > = {
              "erp.article.sku": (text, editable) =>
                identity("sku", text, editable),
              "erp.article.baseUnit": (text, editable) =>
                identity("baseUnit", text, editable),
              "erp.article.name": (text, editable) =>
                identity("name", text, editable),
              "erp.article.gtin": (text, editable) =>
                identity("gtin", text, editable),
              "erp.article.manufacturer": (text, editable) =>
                maker("manufacturer", text, editable),
              "erp.article.brand": (text, editable) =>
                maker("brand", text, editable),
              "erp.article.manufacturerPartNumber": (text, editable) =>
                maker("manufacturerPartNumber", text, editable),
              "erp.article.condition": (text, editable) => (
                <ArticleConditionField
                  id={id}
                  draft={draft}
                  locale={locale}
                  write={editable}
                  text={text}
                />
              ),
            };
            return (
              <StudioLayoutRuntime
                layout={layout}
                view={view}
                locale={locale}
                navigation={navigation}
                conditionValues={conditionValues}
                canReadComponent={canReadComponent}
                hasComponentLicense={hasComponentLicense}
                renderComponent={renderComponent}
                errorFieldId={errorFieldId}
                errorComponentId={errorComponentId}
                errorFocusId={errorFocusId}
                retainPanels={retainPanels}
                mode={write ? "edit" : "view"}
                canRead={(field) => field.readPermission === "inventory.read"}
                canWrite={(field) =>
                  write && field.writePermission === "inventory.write"
                }
                renderField={(node, field, editable) => {
                  const text = {
                    label: node.label ?? field.label[locale],
                    helpText: node.helpText ?? field.helpText?.[locale],
                  };
                  const masterKey = articleAdditionalStudioMasterKey(field.id);
                  return masterKey ? (
                    <ArticleAdditionalMasterField
                      {...makerProps}
                      field={masterKey}
                      text={text}
                      write={editable}
                    />
                  ) : (
                    controls[field.id as ArticleStudioFieldId]?.(text, editable)
                  );
                }}
              />
            );
          }}
        />
      )}
    />
  );
}
