"use client";

import {
  StudioProfilePicker, StudioProfileSource, useProfiledStudioPath,
} from "@/platform/studio/profile-runtime";
import { studioPersonalViewHref } from "@/platform/studio/paths";
import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile.ts";
import {
  Activity,
  useEffect,
  useId,
  useRef,
  useState,
  useMemo,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Empty,
  Field,
  FieldError,
  FieldHint,
  FieldLabel,
  IconButton,
  Input,
  Loading,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { CommerceArticleChannels, useCommerceCatalog } from "@/platform/commerce/article-channels";
import { Disclosure } from "@/components/ui/disclosure";
import { ArrowUpRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import type { CountryRestrictions } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { ApiError } from "@/lib/api";
import { useDocumentVisible } from "@/lib/use-document-visible";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead } from "@/platform/ui/collection";
import { FormActions, Panel, Section, Toolbar } from "@/platform/ui/layout-patterns";
import { useWorkspaceTabPreference, type WorkspacePreferenceScope } from "@/platform/ui/master-detail-workspace";
import workspaceStyles from "@/platform/ui/master-detail-workspace.module.css";
import {
  StudioTableCell,
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import { articleStockTable } from "../../../../../packages/studio/src/table-references.ts";
import { moduleUsable } from "@/platform/shell/routes";
import { ArticleSources } from "./article-sources";
import type { Locale } from "@/lib/i18n";
import {
  RecordTabs,
  RecordWorkspace,
  ResizableRecordPane,
} from "@/platform/ui/record-workspace";
import {
  addArticlePosition,
  type ArticleCategory,
  type ArticleDetail,
  type StockPosition,
  type UnitCatalog,
} from "./api";
import { ArticleIdentifiers, ArticleUnits } from "./article-identifiers-units";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import {
  bookingKinds,
  bookingQuantity,
  useArticleBooking,
  type ArticleBooking,
  type BookingKind,
} from "./article-booking";
import type { ArticleDraft, ArticleDraftField } from "./article-drafts";
import { BundleOverview, BundlePanel, BundleUsage } from "./bundle-panel";
import type { BundleDraft } from "./bundle-draft";
import type { RelationDraft } from "./relation-draft";
import { RelationPanel } from "./relation-panel";
import { SafetyPanel } from "./safety-panel";
import { restrictionsPath } from "./safety-restrictions";
import type { SafetyDraft } from "./safety-draft";
import { unitLabel, unitLabelForCode } from "./unit-label";
import styles from "./article-details.module.css";

type Localize = (de: string, en: string) => string;
type ArticleTab = FullArticleSection;

import Link from "next/link";
import { withArticleStudioNavigation, articlePricingComponentIds } from "./article-studio-navigation";
import { ArticleGeneralFields } from "./article-studio-fields";
import { studioDetailPath } from "@/platform/studio/api";
import { studioViewHref } from "@/platform/studio/paths";
import {
  advancedArticleStudioView, articleStudioView, articleStockOverviewId, articleTypeSourceId,
} from "../../../../../packages/studio/src/inventory.ts";
import { fullArticleStandardLayout, fullArticleStudioView } from "../../../../../packages/studio/src/inventory-full.ts";
import { articleAdditionalStudioMasterKey } from "../../../../../packages/studio/src/inventory-full-fields.ts";
import { quickArticleStandardLayout, quickArticleStudioView } from "../../../../../packages/studio/src/inventory-quick.ts";
import { fullArticleStudioComponentIds as componentIds, type FullArticleStudioComponent } from "../../../../../packages/studio/src/inventory-full-components.ts";
import { studioFieldVisible, validateStudioLayout, type StudioComplexComponent, type StudioNode, type StudioView } from "../../../../../packages/studio/src/layout.ts";
import { findStudioComponent, findStudioField, visibleStudioNode } from "@/platform/studio/layout-navigation";
import { studioNodeReachable, useStudioNavigation } from "@/platform/studio/layout-runtime";
import {
  ArticlePricing,
  ArticlePricingWorkspace,
  articlePricingSections,
  isPricingSection,
  visibleArticlePricingSections,
  type PricingSection,
  type ArticlePriceDraftControls,
} from "./article-pricing";
import { ArticlePriceQuick, ArticlePurchaseQuick } from "./article-pricing-quick";
import { pricePath, type PricingCapabilities } from "./article-pricing-context";
import { ArticleStockTracking } from "./article-stock-tracking";
import { ArticleStockOperations } from "./article-stock-operations";
import {
  isStockOperation,
  stockOperationTargets,
  type StockOperation,
} from "../../../../../packages/module-contracts/src/erp-navigation";
import { ArticleManualMovement } from "./article-manual-movement";
import { ArticleStockPlanning } from "./article-stock-planning";
import { ArticleStockCounts } from "./article-stock-counts";
import { ArticleStockTransfers } from "./article-stock-transfers";
import { ArticleStockOverview, type StockScope } from "./article-stock-overview";
import { ArticleLocationPreferences } from "./article-location-preferences";
import { locationLabel, stockPositionLocationLabel, warehousesPath, type WarehouseCatalog } from "./warehouse-api";
import { articleHref, rememberArticleVisit } from "./article-navigation";
import { ArticleClassificationFields } from "./classification-fields";
import { ArticleAttributes } from "./article-attributes";
import { ArticleStudioMediaResources, MediaPanel } from "./media-panel";
import { DatasheetAction } from "./media-datasheet";
import { ArticleVariantInfo } from "./article-variant";
import type { VariantChildDraftState } from "./variant-master-form";
import { contentErrorMessage, localizedFieldLabel, LocalizedContentFields } from "./localized-content";
import { plainText } from "../../../../../packages/content-doc/src/index.ts";
import { attributeIssueLabel, attributeValueLabel } from "./attribute-value-field";
import { labelFor } from "./attribute-api";
import { ArticleAdditionalMasterFields, ArticleEligibility, masterSectionForField } from "./article-master-fields";
import { ArticleLifecycleControls } from "./article-lifecycle";
import { ArticleLogistics } from "./article-logistics";
import { articleMasterMessage, masterFieldLabel, masterStoredValueLabel, masterValueLabel, type ArticleMasterField } from "./article-master-api";

const componentById = new Map<string, FullArticleStudioComponent>(
  Object.entries(componentIds).map(([name, componentId]) => [componentId, name as FullArticleStudioComponent]),
);

function studioComponentForIssue(field: ArticleDraftField | null): string | undefined {
  switch (field) {
    case "itemGroup":
    case "tags": return componentIds.classification;
    case "categoryIds":
    case "primaryCategoryId": return componentIds.categories;
    case "attributes": return componentIds.attributes;
    case "identifiers": return componentIds.identifiers;
    case "units": return componentIds.units;
    case "content": return componentIds.content;
    default: return undefined;
  }
}

function tabForField(field: ArticleDraftField, full: boolean, masterField?: ArticleMasterField): ArticleTab {
  if (field === "master") return full ? masterSectionForField(masterField) : "master";
  if (field === "content") return "content";
  if (field === "attributes") return "attributes";
  if (field === "categoryIds" || field === "primaryCategoryId")
    return "categories";
  if (full && (field === "identifiers" || field === "units")) return field;
  return "master";
}

function quantity(value: number, unit: string, locale: Locale) {
  return `${new Intl.NumberFormat(locale).format(value)} ${unit}`;
}
function signedQuantity(value: number, unit: string, locale: Locale) {
  return `${new Intl.NumberFormat(locale, { signDisplay: "always" }).format(value)} ${unit}`;
}
function quantityLabels(L: Localize) {
  return [
    L("Physischer Bestand", "Physical stock"),
    L("Prüfbestand", "Inspection stock"),
    L("Gesperrt", "Blocked"),
    L("Reserviert", "Reserved"),
    L("Verfügbar", "Available"),
  ];
}
function categoryName(id: string, all: Map<string, ArticleCategory>) {
  const path: string[] = [];
  const seen = new Set<string>();
  let current = all.get(id);
  while (current && !seen.has(current.id)) {
    path.unshift(current.name);
    seen.add(current.id);
    current = current.parentId ? all.get(current.parentId) : undefined;
  }
  return path.join(" / ") || "—";
}
function movementLabels(L: Localize): Record<BookingKind, string> {
  return {
    receipt: L("Wareneingang", "Receipt"),
    return: L("Retoure", "Return"),
    withdrawal: L("Entnahme", "Withdrawal"),
    adjustment: L("Inventurkorrektur", "Count correction"),
  };
}

function DraftFeedback({
  draft,
  id,
  categories,
  L,
}: {
  draft: ArticleDraft;
  id: string;
  categories: Map<string, ArticleCategory>;
  L: Localize;
}) {
  const issue = draft.issue;
  if (!issue) return null;
  if (issue.kind === "conflict") {
    const latest = issue.latest;
    return (
      <Alert kind="warning">
        <div className={styles.stack}>
          <p id={id + "-error"} tabIndex={-1}>
            {L(
              "Der Artikel wurde inzwischen geändert. Dein Entwurf ist erhalten.",
              "The article changed while you were editing. Your draft is still here.",
            )}
          </p>
          {latest && issue.latestAttributes !== null ? (
            <>
              <dl className={styles.facts}>
                {draft.changedFields.includes("name") && (
                  <div>
                    <dt>{L("Aktuelle Bezeichnung", "Current name")}</dt>
                    <dd>{latest.name}</dd>
                  </div>
                )}
                {Object.values(draft.attributeEdits).map(({ definition }) => {
                  const fields = issue.latestAttributes;
                  const row = fields?.items.find((item) => item.definition.id === definition.id);
                  const latest = row?.definition ?? definition;
                  const locale = L("de", "en") as Locale;
                  return (
                    <div key={definition.id}>
                      <dt>{labelFor(latest, locale, fields?.defaultLocale)}</dt>
                      <dd>{attributeValueLabel(row?.value ?? null, latest, locale, fields?.defaultLocale)}</dd>
                    </div>
                  );
                })}
                {draft.contentEdits.flatMap(({ locale: code, fields }) => {
                  const current = latest.content?.find(({ locale }) => locale === code)?.fields;
                  return (Object.keys(fields) as (keyof typeof fields)[]).map((field) => {
                    const value = current?.[field];
                    return (
                      <div key={code + field}>
                        <dt>{localizedFieldLabel(field, L("de", "en") as Locale)} · {code}</dt>
                        <dd>{value == null ? "—" : typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : plainText(value)}</dd>
                      </div>
                    );
                  });
                })}
                {draft.masterChangedFields.map((field) => {
                  const locale = L("de", "en") as Locale;
                  return (
                    <div key={field}>
                      <dt>{masterFieldLabel(field, locale)}</dt>
                      <dd>{masterStoredValueLabel(latest.master, field, locale)}</dd>
                    </div>
                  );
                })}
                {draft.changedFields.includes("ean") && (
                  <div>
                    <dt>{L("Aktuelle EAN / GTIN", "Current EAN / GTIN")}</dt>
                    <dd>{latest.ean ?? "—"}</dd>
                  </div>
                )}
                {draft.changedFields.includes("manufacturer") && (
                  <div>
                    <dt>{L("Aktueller Hersteller", "Current manufacturer")}</dt>
                    <dd>{latest.manufacturer?.name ?? "—"}</dd>
                  </div>
                )}
                {draft.changedFields.includes("brand") && (
                  <div>
                    <dt>{L("Aktuelle Marke", "Current brand")}</dt>
                    <dd>{latest.brand?.name ?? "—"}</dd>
                  </div>
                )}
                {draft.changedFields.includes("manufacturerPartNumber") && (
                  <div>
                    <dt>
                      {L(
                        "Aktuelle Herstellerartikelnummer",
                        "Current manufacturer part number",
                      )}
                    </dt>
                    <dd>{latest.manufacturerPartNumber ?? "—"}</dd>
                  </div>
                )}
                {draft.changedFields.includes("itemGroup") && (
                  <div>
                    <dt>{L("Aktuelle Warengruppe", "Current item group")}</dt>
                    <dd>
                      {latest.itemGroup
                        ? latest.itemGroup.groupNumber +
                          " · " +
                          latest.itemGroup.name
                        : "—"}
                    </dd>
                  </div>
                )}
                {draft.changedFields.includes("tags") && (
                  <div>
                    <dt>
                      {L("Aktuelle Artikel-Tags", "Current article tags")}
                    </dt>
                    <dd>
                      {(latest.tags ?? []).map(({ name }) => name).join(", ") ||
                        "—"}
                    </dd>
                  </div>
                )}
                {draft.changedFields.includes("identifiers") && (
                  <div>
                    <dt>
                      {L(
                        "Aktuelle alternative Kennungen",
                        "Current alternative identifiers",
                      )}
                    </dt>
                    <dd>
                      {(latest.identifiers ?? [])
                        .map(({ kind, value }) => `${value} (${kind})`)
                        .join(", ") || "—"}
                    </dd>
                  </div>
                )}
                {draft.changedFields.includes("units") && (
                  <div>
                    <dt>{L("Aktuelle Umrechnungen", "Current conversions")}</dt>
                    <dd>
                      {(latest.units ?? [])
                        .map(
                          ({ unitCode, numerator, denominator }) =>
                            `${unitCode} ${numerator}/${denominator}`,
                        )
                        .join(", ") || "—"}
                    </dd>
                  </div>
                )}
                {draft.changedFields.includes("categoryIds") && (
                  <div>
                    <dt>{L("Aktuelle Kategorien", "Current categories")}</dt>
                    <dd>
                      {latest.categoryIds
                        .map((categoryId) =>
                          categoryName(categoryId, categories),
                        )
                        .join(", ") || "—"}
                    </dd>
                  </div>
                )}
                {(draft.changedFields.includes("primaryCategoryId") ||
                  draft.changedFields.includes("categoryIds")) && (
                  <div>
                    <dt>
                      {L("Aktuelle Hauptkategorie", "Current primary category")}
                    </dt>
                    <dd>
                      {latest.primaryCategoryId
                        ? categoryName(latest.primaryCategoryId, categories)
                        : L("Keine Hauptkategorie", "No primary category")}
                    </dd>
                  </div>
                )}
              </dl>
              <p>
                {L(
                  "Prüfe die aktuellen Werte. Übernimm die neue Version, um anschließend deinen Entwurf zu speichern.",
                  "Review the current values. Accept the new version before saving your draft.",
                )}
              </p>
              <div>
                <Button type="button" variant="outline" onClick={draft.rebase}>
                  {L(
                    "Neue Version übernehmen und Entwurf behalten",
                    "Use the new version and keep my draft",
                  )}
                </Button>
              </div>
            </>
          ) : (
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={draft.saving}
                onClick={() => void draft.loadLatest()}
              >
                {draft.saving
                  ? L("Wird geladen …", "Loading…")
                  : L("Aktuelle Version laden", "Load the current version")}
              </Button>
            </div>
          )}
        </div>
      </Alert>
    );
  }
  if (issue.kind === "invalid-master") {
    return (
      <Alert kind="error">
        <FieldError id={id + "-error"} tabIndex={-1}>{articleMasterMessage(issue.code, L("de", "en") as Locale)}</FieldError>
      </Alert>
    );
  }
  if (issue.kind === "invalid-attribute") {
    return (
      <Alert kind="error">
        <FieldError id={id + "-error"} tabIndex={-1}>
          {issue.reason ? attributeIssueLabel(issue.reason, L("de", "en") as Locale) :
            L("Prüfe die Artikelmerkmale. Dein Entwurf ist erhalten.",
              "Review the article attributes. Your draft is still here.")}
        </FieldError>
      </Alert>
    );
  }
  if (issue.kind === "invalid-content") {
    return (
      <Alert kind="error">
        <FieldError id={id + "-error"} tabIndex={-1}>{contentErrorMessage(issue.code, L("de", "en") as Locale)}</FieldError>
      </Alert>
    );
  }
  const message = {
    "invalid-maker": L(
      "Der Eintrag gehört nicht zu diesem Projekt oder ist nicht mehr verfügbar.",
      "This entry is unavailable in this project.",
    ),
    "inactive-maker": L(
      "Dieser Eintrag ist inzwischen inaktiv. Wähle einen aktiven Eintrag.",
      "This entry is now inactive. Choose an active entry.",
    ),
    "invalid-classification": L(
      "Prüfe die Warengruppe und die Tag-Zuordnungen. Wähle verfügbare Einträge aus diesem Projekt.",
      "Review the item group and tags. Choose available entries from this project.",
    ),
    "inactive-classification": L(
      "Diese Warengruppe oder dieser Tag wurde inzwischen deaktiviert. Entferne die neue Zuordnung oder wähle einen aktiven Eintrag.",
      "This group or tag has been deactivated. Remove the new assignment or choose an active entry.",
    ),
    "invalid-mpn": L(
      "Die Herstellerartikelnummer darf höchstens 160 Zeichen und keine Steuerzeichen enthalten.",
      "The manufacturer part number must be at most 160 characters and contain no control characters.",
    ),
    "invalid-name": L(
      "Prüfe die Artikelbezeichnung.",
      "Review the article name.",
    ),
    "invalid-ean": L(
      "Prüfe die EAN / GTIN des Artikels.",
      "Review the article EAN / GTIN.",
    ),
    "invalid-categories": L(
      "Prüfe die Kategoriezuordnungen. Es können bis zu 500 vorhandene Kategorien zugeordnet werden.",
      "Review the category assignments. You can assign up to 500 existing categories.",
    ),
    "inactive-category": L(
      "Diese Kategorie ist inzwischen inaktiv. Entferne sie aus den neuen Zuordnungen oder wähle eine andere Hauptkategorie.",
      "This category is now inactive. Remove it from the new assignments or choose another primary category.",
    ),
    "invalid-primary-category": L(
      "Wähle eine zugeordnete Kategorie als Hauptkategorie oder entferne die Hauptkategorie.",
      "Choose an assigned category as the primary category or clear the primary category.",
    ),
    "invalid-identifiers": L(
      "Prüfe Typ, Wert und Prüfziffer der alternativen Kennungen.",
      "Check the type, value and check digit of the alternative identifiers.",
    ),
    "identifier-conflict": L(
      "Diese Kennung ist in diesem Projekt bereits vergeben. Prüfe die primäre und die alternativen Kennungen.",
      "This code is already assigned in this project. Check the primary and alternative identifiers.",
    ),
    "invalid-units": L(
      "Prüfe die Einheit, die Verwendung und die beiden positiven ganzen Zahlen für einen eigenen Faktor.",
      "Check the unit, its usage and both positive whole numbers for a custom ratio.",
    ),
    "incompatible-units": L(
      "Die Umrechnung passt nicht zur Basiseinheit oder zum Faktor im Einheitenstamm.",
      "The conversion does not match the base unit or the ratio in the unit catalog.",
    ),
    "unit-in-use": L(
      "Eine Kennung verwendet diese Einheit. Ändere zuerst die Zuordnung der Kennung.",
      "An identifier uses this unit. Update the identifier's assignment first.",
    ),
    "save-failed": L(
      "Die Änderungen konnten nicht gespeichert werden. Dein Entwurf ist erhalten.",
      "The changes could not be saved. Your draft is still here.",
    ),
  }[issue.kind];
  return (
    <Alert kind="error">
      <FieldError id={`${id}-error`} tabIndex={-1}>{message}</FieldError>
    </Alert>
  );
}

function Overview({
  article,
  displayUnit,
  location,
  stockScope,
  locale,
  L,
  showStock = true,
}: {
  article: ArticleDetail;
  displayUnit: string;
  location: string;
  stockScope?: StockScope;
  locale: Locale;
  L: Localize;
  showStock?: boolean;
}) {
  return (
    <section className={styles.stack}>
      <dl className={styles.facts}>
        <div>
          <dt>{L("Artikelnummer / SKU", "Item number / SKU")}</dt>
          <dd>{article.sku}</dd>
        </div>
        <div>
          <dt>{L("Bezeichnung", "Name")}</dt>
          <dd>{article.name}</dd>
        </div>
        <div>
          <dt>EAN / GTIN</dt>
          <dd>{article.ean ?? "—"}</dd>
        </div>
        <div>
          <dt>{L("Einheit", "Unit")}</dt>
          <dd>{displayUnit}</dd>
        </div>
      </dl>
      {showStock && <ArticleStockOverview article={article} location={location} stockScope={stockScope} locale={locale} />}
    </section>
  );
}

const stockColumnIds = ["location", "onHand", "reserved", "available", "physicalOnHand", "inspectionOnHand", "blocked", "publishable", "expiredOnHand"] as const;
type StockColumnId = (typeof stockColumnIds)[number];

function isStockColumn(id: string): id is StockColumnId {
  return stockColumnIds.some((key) => key === id);
}

function Positions({
  article,
  unitCatalog,
  operation,
  locations,
  base,
  projectId,
  studioEnabled,
  returnTo,
  write,
  purchasingWrite,
  locale,
  onChanged,
  onDraftStateChange,
  L,
}: {
  article: ArticleDetail;
  unitCatalog: UnitCatalog["items"];
  operation: StockOperation | null;
  locations: string[];
  base: string;
  projectId: string;
  studioEnabled: boolean;
  returnTo: string;
  write: boolean;
  purchasingWrite: boolean;
  locale: Locale;
  onChanged: (detail?: ArticleDetail) => void;
  onDraftStateChange?: (state: VariantChildDraftState) => void;
  L: Localize;
}) {
  const displayUnit = unitLabelForCode(article.unit, locale, unitCatalog);
  const id = useId();
  const show = (section: StockOperation) => operation === null || operation === section;
  const studio = useStudioTable(projectId, articleStockTable.id, studioEnabled);
  const stockLayout = studioEnabled ? studio.layout : undefined;
  const stockColumns = stockLayout ? studio.columns.flatMap((config) => {
    const column = studio.definition?.columns.find(({ id }) => id === config.id);
    return column && isStockColumn(config.id) ? [{
      id: config.id,
      column,
      config,
      style: studioColumnStyle(studio.columns, config.id),
    }] : [];
  }) : [];
  const tableWidth = stockColumns.reduce((width, { config }) => width + config.width, 0);
  const warehouseOptions = useInventoryQuery<WarehouseCatalog>(warehousesPath(base));
  const warehouses = warehouseOptions.data;
  const hasStructure = Boolean(warehouses?.warehouses.length);
  const positionLocations = warehouses?.locations.filter((entry) =>
    entry.active &&
    warehouses.warehouses.some(({ id, active }) => id === entry.warehouseId && active) &&
    !article.positions.some((position) => position.locationId === entry.id),
  ) ?? [];
  const [location, setLocation] = useState("");
  const [historyRevision, refreshHistory] = useState(0);
  const positionName = (position: ArticleDetail["positions"][number]) => stockPositionLocationLabel(position, warehouses);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<
    "saved" | "conflict" | "failed" | null
  >(null);
  const lock = useRef(false);
  useEffect(() => {
    onDraftStateChange?.({ dirty: Boolean(location), saving: pending });
  }, [location, onDraftStateChange, pending]);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = location.trim();
    if (!value || lock.current || !write || !warehouseOptions.fresh) return;
    lock.current = true;
    setPending(true);
    setFeedback(null);
    try {
      const detail = await addArticlePosition(base, article.id,
        hasStructure ? { locationId: value } : { location: value },
      );
      setLocation("");
      setFeedback("saved");
      onChanged(detail);
    } catch (error) {
      setFeedback(
        error instanceof ApiError && error.code === "STOCK_POSITION_CONFLICT"
          ? "conflict"
          : "failed",
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return (
    <Section
      as="h3"
      title={L("Lagerpositionen an allen Lagerorten", "Stock positions at all locations")}
    >
      {warehouseOptions.error && <InventoryRequestError error={warehouseOptions.error} locale={locale} retry={warehouseOptions.refresh} />}
      {warehouses && hasStructure && (
        <ArticleLocationPreferences article={article} base={base} catalog={warehouses}
          write={write && warehouses.canWrite && !warehouseOptions.error} L={L} onChanged={onChanged} />
      )}
      {stockLayout && <StudioTableTools model={studio} locale={locale} returnTo={returnTo} />}
      {article.positions.length ? (
        <div
          className="table-wrap"
          role="region"
          aria-label={L("Lagerpositionen", "Stock positions")}
          tabIndex={0}
        >
          {stockLayout ? (
            <table
              className={`table-plain-head ${studioTableClassName(stockLayout) ?? ""}`}
              data-studio-table={articleStockTable.id}
              style={{ width: tableWidth, minWidth: tableWidth, tableLayout: "fixed" }}
              aria-label={L("Lagerpositionen", "Stock positions")}
            >
              <colgroup>
                {stockColumns.map(({ id, config }) => <col key={id} style={{ width: config.width }} />)}
              </colgroup>
              <thead>
                <tr>
                  {stockColumns.map(({ id, column, config, style }) => (
                    <th key={id} scope="col" style={style} data-studio-pin={config.pin}>
                      {config.label ?? column.label[locale]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {article.positions.map((position) => (
                  <tr key={position.id}>
                    {stockColumns.map(({ id, column, config, style }) => (
                      <td key={id} style={style} data-studio-pin={config.pin} data-studio-format={config.format}>
                        <StudioTableCell column={column} config={config} value={id === "location" ? positionName(position) : position[id]}
                          locale={locale} unit={id !== "location" && config.format !== "number" ? displayUnit : undefined} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <table
            className={`table-plain-head stacked-table ${styles.stockTable}`}
            role="table"
          >
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">
                  {L("Lagerort", "Location")}
                </th>
                {quantityLabels(L).map((label) => (
                  <th key={label} scope="col" role="columnheader">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {article.positions.map((position) => (
                <tr key={position.id} role="row">
                  <td role="cell" className={styles.positionLocation}>
                    {positionName(position)}
                  </td>
                  {[
                    position.physicalOnHand ?? position.onHand + (position.inspectionOnHand ?? 0),
                    position.inspectionOnHand ?? 0,
                    position.blocked ?? 0,
                    position.reserved,
                    position.available,
                  ].map(
                    (value, index) => (
                      <td key={index} role="cell">
                        <span className={styles.mobileLabel} aria-hidden="true">
                          {quantityLabels(L)[index]}
                        </span>
                        {quantity(value, displayUnit, locale)}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>}
        </div>
      ) : (
        <Empty title={L(
          "Für den Artikel sind noch keine Lagerpositionen angelegt.",
          "This article has no stock positions yet.",
        )} />
      )}
      {show("movements") && write && (
        <ArticleManualMovement
          base={base}
          article={article}
          locale={locale}
          warehouses={warehouses}
          positionName={positionName}
          onChanged={() => {
            refreshHistory((revision) => revision + 1);
            onChanged();
          }}
        />
      )}
      {show("replenishment") && (
        <ArticleStockPlanning
          key={`planning:${article.id}`}
          initiallyOpen={operation === "replenishment"}
          article={article} base={base} projectId={projectId} warehouses={warehouses}
          unitCatalog={unitCatalog} locale={locale} write={write} purchasingWrite={purchasingWrite}
        />
      )}
      {show("counts") && (
        <ArticleStockCounts
          key={`counts:${article.id}`}
          initiallyOpen={operation === "counts"}
          article={article} base={base} locale={locale} write={write}
          warehouses={warehouseOptions.fresh} positionName={positionName}
          onChanged={() => {
            refreshHistory((revision) => revision + 1);
            onChanged();
          }}
        />
      )}
      {show("transfers") && (
        <ArticleStockTransfers
          key={`transfers:${article.id}`}
          initiallyOpen={operation === "transfers"}
          base={base}
          article={article}
          unitCatalog={unitCatalog}
          locale={locale}
          warehouses={warehouseOptions.fresh}
          positionName={positionName}
          canWrite={write}
          onChanged={() => {
            refreshHistory((revision) => revision + 1);
            onChanged();
          }}
        />
      )}
      {show("movements") && (
        <ArticleStockTracking
          key={article.id} base={base} article={article} locale={locale}
          write={write} positionName={positionName} historyRevision={historyRevision} onChanged={() => onChanged()}
        />
      )}
      {show("movements") && article.positions.length > 0 && (
        <ArticleStockOperations
          initiallyOpen={operation === "movements"}
          base={base} article={article} unitCatalog={unitCatalog} locale={locale} write={write && (!article.trackingMode || article.trackingMode === "none")}
          positionName={positionName} historyRevision={historyRevision} onChanged={() => onChanged()}
        />
      )}
      {operation === null && write && warehouseOptions.fresh && (
        <Disclosure title={L("Lagerposition anlegen", "Add stock position")}>
          <form className={styles.stack} onSubmit={(event) => void add(event)}>
            <Field>
              <FieldLabel htmlFor={`${id}-location`}>
                {L("Lagerort", "Location")}
              </FieldLabel>
              {hasStructure ? (
                <Select id={`${id}-location`} value={location} required disabled={pending}
                  aria-describedby={`${id}-location-hint`}
                  onChange={(event) => setLocation(event.currentTarget.value)}>
                  <option value="">{L("Lagerplatz auswählen", "Choose a location")}</option>
                  {warehouses && positionLocations.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {locationLabel(entry, warehouses)}{entry.id === article.effectiveDefaultLocationId ? L(" (Standard)", " (default)") : ""}
                    </option>
                  ))}
                </Select>
              ) : (
              <>
              <Input
                id={`${id}-location`}
                list={`${id}-locations`}
                aria-describedby={`${id}-location-hint`}
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                required
                maxLength={160}
                disabled={pending}
              />
              <datalist id={`${id}-locations`}>
                {locations
                  .filter(
                    (value) =>
                      !article.positions.some(
                        (position) => position.location === value,
                      ),
                  )
                  .map((value) => (
                    <option key={value} value={value} />
                  ))}
              </datalist>
              </>
              )}
            </Field>
            <FieldHint id={`${id}-location-hint`}>
              {L(
                "Die Lagerposition startet mit Bestand null.",
                "The stock position starts with zero on hand.",
              )}
            </FieldHint>
            {feedback && (
              <Alert kind={feedback === "saved" ? "success" : "error"}>
                {feedback === "saved"
                  ? L("Lagerposition gespeichert.", "Stock position saved.")
                  : feedback === "conflict"
                    ? L(
                        "Diese SKU ist an diesem Lagerort bereits einem anderen Artikel zugeordnet.",
                        "This SKU at this location already belongs to another article.",
                      )
                    : L(
                        "Die Lagerposition konnte nicht gespeichert werden.",
                        "The stock position could not be saved.",
                      )}
              </Alert>
            )}
            <FormActions>
              <Button type="submit" loading={pending}>
                {L("Lagerposition speichern", "Save stock position")}
              </Button>
            </FormActions>
          </form>
        </Disclosure>
      )}
    </Section>
  );
}

function BookingFeedback({
  booking,
  displayUnit,
  write,
  locale,
  L,
}: {
  booking: ArticleBooking;
  write: boolean;
  locale: Locale;
  displayUnit: (code: string) => string;
  L: Localize;
}) {
  const result = booking.result;
  if (!result) return null;
  if (!write)
    return booking.locked ? (
      <Alert kind="warning">
        {L(
          "Eine Bestandsbuchung ist noch offen. Der Statusabgleich ist für deine aktuelle Rolle nicht verfügbar.",
          "A stock booking is still open. Your current role cannot check the result.",
        )}
      </Alert>
    ) : null;
  const { operation } = result;
  const { kind, delta, reason } = operation.payload;
  const descriptions = {
    sending: L(
      "Die Bestandsbuchung wird gesendet.",
      "Sending the stock booking.",
    ),
    checking: L(
      "Das Buchungsergebnis wird geprüft.",
      "Checking the booking result.",
    ),
    uncertain: L(
      "Das Buchungsergebnis ist noch offen. Prüfe den Status oder wiederhole dieselbe Buchung.",
      "The booking result is still unknown. Check the status or retry the same booking.",
    ),
    conflict: L(
      "Der Server hat unter dieser Anfragekennung abweichende Buchungsdaten gemeldet. Die Buchung bleibt zur Klärung gesperrt.",
      "The server reported different booking data under this request identifier. The booking stays locked pending resolution.",
    ),
    confirmed: L("Bestandsbuchung bestätigt.", "Stock booking confirmed."),
    rejected:
      result.status === "rejected" && result.code === "STOCK_UNAVAILABLE"
        ? L(
            "Die Buchung würde den reservierten Bestand unterschreiten.",
            "The booking would bring stock below the reserved quantity.",
          )
        : L(
            "Der Server hat die Bestandsbuchung abgewiesen. Die Eingaben bleiben erhalten.",
            "The server rejected the stock booking. Your inputs are still here.",
          ),
  };
  return (
    <Alert
      kind={
        result.status === "confirmed"
          ? "success"
          : result.status === "rejected" || result.status === "conflict"
            ? "error"
            : "warning"
      }
    >
      <div className={styles.stack}>
        <p>{descriptions[result.status]}</p>
        <p>
          <strong>{operation.sku}</strong> · {operation.location} ·{" "}
          {movementLabels(L)[kind]} ·{" "}
          {signedQuantity(delta, displayUnit(operation.unit), locale)}
        </p>
        <p className={styles.operationReason}>
          {L("Begründung", "Reason")} · {reason}
        </p>
        {result.status === "conflict" && (
          <p className={styles.operationReason}>
            {L("Vorgangskennung", "Request identifier")} ·{" "}
            <code>{operation.payload.externalKey}</code>
          </p>
        )}
        {result.status === "uncertain" && (
          <FormActions className={styles.embeddedActions}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void booking.reconcile(false)}
            >
              {L("Buchungsstatus prüfen", "Check booking status")}
            </Button>
            <Button type="button" onClick={() => void booking.reconcile(true)}>
              {L("Dieselbe Buchung wiederholen", "Retry the same booking")}
            </Button>
          </FormActions>
        )}
        {!booking.locked && (
          <div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={booking.dismissResult}
            >
              {L("Hinweis schließen", "Dismiss message")}
            </Button>
          </div>
        )}
      </div>
    </Alert>
  );
}

function BookingForm({
  article,
  unitCatalog,
  base,
  booking,
  write,
  locale,
  onChanged,
  L,
}: {
  article: ArticleDetail;
  unitCatalog: UnitCatalog["items"];
  base: string;
  booking: ArticleBooking;
  write: boolean;
  locale: Locale;
  onChanged: () => void;
  L: Localize;
}) {
  const displayUnit = unitLabelForCode(article.unit, locale, unitCatalog);
  const id = useId();
  const warehouseOptions = useInventoryQuery<WarehouseCatalog>(write ? warehousesPath(base) : null);
  const catalog = warehouseOptions.data;
  const correction = write && article.positions.length > 0 && (
    <ArticleStockTransfers
      base={base} article={article} unitCatalog={unitCatalog} locale={locale} warehouses={warehouseOptions.fresh}
      positionName={(position) => stockPositionLocationLabel(position, catalog)}
      canWrite={write} onChanged={onChanged} correctionOnly
    />
  );
  const draft = booking.draftFor(article.id);
  const position = article.positions.find(
    (value) => value.id === draft.positionId,
  );
  const delta = bookingQuantity(draft);
  const canBook =
    position &&
    draft.kind !== "adjustment" &&
    delta !== null &&
    draft.reason.trim() &&
    position.onHand + delta >= position.reserved;
  const kinds = movementLabels(L);
  if (!write)
    return (
      <p>
        {L(
          "Du hast Lesezugriff auf diesen Artikel.",
          "You have read-only access to this article.",
        )}
      </p>
    );
  if (article.trackingMode && article.trackingMode !== "none")
    return <>{correction}<p>{L(
      "Buche diesen Artikel unter Bestände → Charge, Serie und MHD.",
      "Record movements for this article under Stock → Lots, serial numbers and expiry.",
    )}</p></>;
  if (!article.positions.length)
    return (
      <p>
        {L(
          "Lege unter Bestände eine Lagerposition an, um eine Buchung auszuführen.",
          "Add a stock position under Stock to record a movement.",
        )}
      </p>
    );
  return (
    <div className={styles.stack}>
    {correction}
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        if (canBook && position && !booking.locked)
          void booking.start(article, position, stockPositionLocationLabel(position, catalog));
      }}
    >
      <fieldset className={styles.bookingFields} disabled={booking.locked}>
        <legend className="sr-only">
          {L("Bestandsbuchung", "Stock booking")}
        </legend>
        <div className={styles.formGrid}>
          <Field>
            <FieldLabel htmlFor={`${id}-position`}>
              {L("Lagerort der Buchung", "Booking location")}
            </FieldLabel>
            <Select
              id={`${id}-position`}
              required
              value={draft.positionId}
              onChange={(event) =>
                booking.updateDraft(article.id, {
                  positionId: event.target.value,
                })
              }
            >
              <option value="">
                {L("Lagerort auswählen", "Choose a location")}
              </option>
              {article.positions.map((value) => (
                <option key={value.id} value={value.id}>
                  {stockPositionLocationLabel(value, catalog)}
                </option>
              ))}
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-kind`}>
              {L("Buchungsart", "Movement type")}
            </FieldLabel>
            <Select
              id={`${id}-kind`}
              value={draft.kind === "adjustment" ? "" : draft.kind}
              onChange={(event) =>
                booking.updateDraft(article.id, {
                  kind: event.target.value as BookingKind,
                })
              }
            >
              {draft.kind === "adjustment" && <option value="" disabled>{L("Buchungsart wählen", "Select movement type")}</option>}
              {bookingKinds.filter((value) => value !== "adjustment").map((value) => (
                <option key={value} value={value}>
                  {kinds[value]}
                </option>
              ))}
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-delta`}>
              {L("Mengenänderung", "Quantity change")} ({displayUnit})
            </FieldLabel>
            <Input
              id={`${id}-delta`}
              type="number"
              step={1}
              min={-1_000_000}
              max={1_000_000}
              required
              value={draft.delta}
              aria-describedby={`${id}-sign`}
              aria-invalid={(draft.delta !== "" && delta === null) || undefined}
              onChange={(event) =>
                booking.updateDraft(article.id, { delta: event.target.value })
              }
            />
            <FieldHint id={`${id}-sign`}>
              {L(
                "Wareneingang und Retoure positiv, Entnahme negativ.",
                "Receipts and returns are positive. Withdrawals are negative.",
              )}
            </FieldHint>
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor={`${id}-reason`}>
            {L("Begründung", "Reason")}
          </FieldLabel>
          <Textarea
            id={`${id}-reason`}
            required
            maxLength={500}
            rows={2}
            className={styles.reason}
            value={draft.reason}
            onChange={(event) =>
              booking.updateDraft(article.id, { reason: event.target.value })
            }
          />
        </Field>
      </fieldset>
      {position && delta !== null && (
        <Alert
          kind={
            position.onHand + delta < position.reserved ? "warning" : "info"
          }
        >
          {position.onHand + delta < position.reserved ? (
            L(
              "Vorschau · Die Änderung unterschreitet den reservierten Bestand.",
              "Preview · The change would bring stock below the reserved quantity.",
            )
          ) : (
            <p>
              {L("Vorschau", "Preview")} · {article.sku} · {stockPositionLocationLabel(position, catalog)} ·{" "}
              {kinds[draft.kind]} ·{" "}
              {signedQuantity(delta, displayUnit, locale)}
              <br />
              {L("Bestand", "On hand")}{" "}
              {quantity(position.onHand + delta, displayUnit, locale)} ·{" "}
              {L("Reserviert", "Reserved")}{" "}
              {quantity(position.reserved, displayUnit, locale)} ·{" "}
              {L("Verfügbar", "Available")}{" "}
              {quantity(position.available + delta, displayUnit, locale)}
            </p>
          )}
        </Alert>
      )}
      <FormActions>
        {(draft.positionId ||
          draft.kind !== "receipt" ||
          draft.delta ||
          draft.reason) && (
          <Button
            type="button"
            variant="ghost"
            disabled={booking.locked}
            onClick={() => booking.clearDraft(article.id)}
          >
            {L("Buchungsentwurf verwerfen", "Discard booking draft")}
          </Button>
        )}
        <Button type="submit" disabled={!canBook || booking.locked}>
          {L("Lagerbewegung buchen", "Record stock movement")}
        </Button>
      </FormActions>
    </form>
    </div>
  );
}

function CategoryForm({
  draft,
  categories,
  persistedCategoryIds,
  id,
  write,
  L,
  onShowCategory,
}: {
  draft: ArticleDraft;
  categories: Map<string, ArticleCategory>;
  persistedCategoryIds: string[];
  id: string;
  write: boolean;
  L: Localize;
  onShowCategory?: (categoryId: string) => void;
}) {
  const assigned = new Set(draft.categoryIds);
  const persisted = new Set(persistedCategoryIds);
  const primary = draft.primaryCategoryId;
  const choices = [...categories.values()].filter(
    (category) =>
      category.effectiveActive ||
      assigned.has(category.id) ||
      persisted.has(category.id),
  );
  const invalidAssignments = Boolean(
    draft.issue &&
    "field" in draft.issue &&
    draft.issue.field === "categoryIds",
  );
  const invalidPrimary = Boolean(
    draft.issue &&
    "field" in draft.issue &&
    draft.issue.field === "primaryCategoryId",
  );
  const optionLabel = (categoryId: string) => {
    const category = categories.get(categoryId);
    if (!category)
      return L("Kategorie nicht verfügbar", "Category unavailable");
    const path = categoryName(categoryId, categories);
    return category.effectiveActive
      ? path
      : `${path} · ${L("Inaktiv", "Inactive")}`;
  };
  const showInTree = (categoryId: string) =>
    onShowCategory && categories.has(categoryId) ? (
      <IconButton
        variant="ghost"
        className={styles.categoryJump}
        aria-label={L(
          `${categoryName(categoryId, categories)} im Kategoriebaum anzeigen`,
          `Show ${categoryName(categoryId, categories)} in category tree`,
        )}
        title={L("Im Kategoriebaum anzeigen", "Show in category tree")}
        onClick={() => onShowCategory(categoryId)}
      >
        <ArrowUpRight aria-hidden="true" />
      </IconButton>
    ) : null;
  const inactivePrimary = Boolean(
    primary &&
    assigned.has(primary) &&
    categories.get(primary)?.effectiveActive === false,
  );
  return (
    <div className={styles.stack}>
      <fieldset
        id={`${id}-categoryIds`}
        tabIndex={-1}
        aria-invalid={invalidAssignments || undefined}
        aria-describedby={invalidAssignments ? `${id}-error` : undefined}
        className={styles.assignments}
        disabled={draft.saving}
      >
        <legend>{L("Kategoriezuordnungen", "Category assignments")}</legend>
        {write ? (
          choices.length ? (
            <ul className={styles.categoryAssignments}>
              {choices.map(({ id: categoryId }) => (
                <li className={styles.categoryAssignment} key={categoryId}>
                  <label className={styles.categoryChoice}>
                    <Checkbox
                      checked={assigned.has(categoryId)}
                      onChange={(event) =>
                        draft.setCategories(
                          event.target.checked
                            ? [...draft.categoryIds, categoryId]
                            : draft.categoryIds.filter(
                                (value) => value !== categoryId,
                              ),
                        )
                      }
                    />
                    {optionLabel(categoryId)}
                  </label>
                  {assigned.has(categoryId) && showInTree(categoryId)}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {L(
                "Im Kategoriebaum sind keine aktiven Kategorien verfügbar.",
                "There are no active categories in the category tree.",
              )}
            </p>
          )
        ) : draft.categoryIds.length ? (
          <ul className={styles.categoryAssignments}>
            {draft.categoryIds.map((value) => (
              <li className={styles.categoryAssignment} key={value}>
                <span>{optionLabel(value)}</span>
                {showInTree(value)}
              </li>
            ))}
          </ul>
        ) : (
          <p>{L("Ohne Kategorie", "Uncategorized")}</p>
        )}
      </fieldset>
      {write ? (
        <Field>
          <FieldLabel htmlFor={`${id}-primaryCategoryId`}>
            {L("Hauptkategorie", "Primary category")}
          </FieldLabel>
          <Select
            id={`${id}-primaryCategoryId`}
            value={primary ?? ""}
            disabled={draft.saving}
            aria-invalid={invalidPrimary || undefined}
            aria-describedby={invalidPrimary ? `${id}-error` : undefined}
            onChange={(event) =>
              draft.setPrimaryCategory(event.target.value || null)
            }
          >
            <option value="">
              {L("Keine Hauptkategorie", "No primary category")}
            </option>
            {primary && !assigned.has(primary) && (
              <option value={primary} disabled>
                {optionLabel(primary)}
              </option>
            )}
            {draft.categoryIds.map((categoryId) => (
              <option
                key={categoryId}
                value={categoryId}
                disabled={!categories.get(categoryId)?.effectiveActive}
              >
                {optionLabel(categoryId)}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <dl className={styles.facts}>
          <div>
            <dt>{L("Hauptkategorie", "Primary category")}</dt>
            <dd>
              {primary
                ? optionLabel(primary)
                : L("Keine Hauptkategorie", "No primary category")}
            </dd>
          </div>
        </dl>
      )}
      {inactivePrimary && (
        <Alert kind="warning">
          {write
            ? L(
                "Die Hauptkategorie ist inaktiv. Du kannst eine aktive zugeordnete Kategorie wählen oder die Hauptkategorie entfernen.",
                "The primary category is inactive. You can choose an active assigned category or clear the primary category.",
              )
            : L(
                "Die Hauptkategorie ist inaktiv.",
                "The primary category is inactive.",
              )}
        </Alert>
      )}
    </div>
  );
}

const fullSections = [
  { id: "overview", label: { de: "Übersicht", en: "Overview" } },
  {
    label: { de: "Stammdaten", en: "Master data" },
    children: [
      { id: "master", label: { de: "Allgemein", en: "General" } },
      { id: "release", label: { de: "Freigaben", en: "Permissions" } },
      { id: "commercial", label: { de: "Kaufmännische Angaben", en: "Commercial information" } },
      { id: "internal", label: { de: "Interne Informationen", en: "Internal information" } },
      { id: "identifiers", label: { de: "Kennungen", en: "Identifiers" } },
      { id: "units", label: { de: "Mengeneinheiten", en: "Units of measure" } },
    ],
  },
  { label: { de: "Preise & Kalkulation", en: "Prices & calculation" }, children: articlePricingSections },
  { id: "content", label: { de: "Beschreibungen und Texte", en: "Descriptions and text" } },
  {
    label: { de: "Klassifizierung", en: "Classification" },
    children: [
      { id: "categories", label: { de: "Kategorien", en: "Categories" } },
      { id: "attributes", label: { de: "Attribute und Merkmale", en: "Attributes and characteristics" } },
    ],
  },
  {
    label: { de: "Lager & Logistik", en: "Stock & logistics" },
    children: [
      { id: "positions", label: { de: "Lagerpositionen", en: "Stock positions" } },
      { id: "booking", label: { de: "Bestandsbuchung", en: "Stock booking" } },
    ],
  },
  { id: "sources", label: { de: "Bezugsquellen", en: "Supplier sources" } },
  { id: "variants", label: { de: "Varianten", en: "Variants" } },
  {
    label: { de: "Handelssets & Stücklisten", en: "Trade sets & bills of materials" },
    children: [
      { id: "bom", label: { de: "Stückliste", en: "Bill of materials" } },
      { id: "bomUsage", label: { de: "Verwendung in Stücklisten", en: "Bill of materials usage" } },
    ],
  },
  { id: "relations", label: { de: "Beziehungen", en: "Relationships" } },
  {
    label: { de: "Medien & Dokumente", en: "Media & documents" },
    children: [
      { id: "media", label: { de: "Bilder und Medien", en: "Images and media" } },
      { id: "documents", label: { de: "Dokumente", en: "Documents" } },
    ],
  },
  { id: "sales-channels", label: { de: "Verkaufskanäle", en: "Sales channels" } },
  { id: "safety", label: { de: "Produktsicherheit", en: "Product safety" } },
] as const;
type FullArticleSection =
  | PricingSection
  | "overview"
  | "master"
  | "content"
  | "media"
  | "documents"
  | "release"
  | "commercial"
  | "internal"
  | "identifiers"
  | "units"
  | "positions"
  | "booking"
  | "bom"
  | "bomUsage"
  | "categories"
  | "attributes"
  | "variants"
  | "relations"
  | "sources"
  | "safety"
  | "sales-channels";

function ArticleSections({
  active,
  locale,
  onChange,
  bundle,
  component,
  showSources,
  showCommerce,
  pricingSections,
}: {
  active: FullArticleSection;
  locale: Locale;
  bundle: boolean;
  component: boolean;
  showSources: boolean;
  showCommerce: boolean;
  pricingSections: readonly PricingSection[];
  onChange: (section: FullArticleSection, moveFocus: boolean) => void;
}) {
  const title = locale === "de" ? "Artikelbereiche" : "Article sections";
  const selector = useId();
  const visibleSection = (id: FullArticleSection) =>
    (id !== "booking" || !bundle) &&
    (id !== "bom" || bundle) &&
    (id !== "bomUsage" || component) &&
    (id !== "sources" || showSources) &&
    (id !== "sales-channels" || showCommerce) &&
    (!isPricingSection(id) || pricingSections.includes(id));
  const sections = fullSections.filter((section) => "id" in section
    ? visibleSection(section.id)
    : section.children.some(({ id }) => visibleSection(id)));
  const positionsLabel = (label: string) => bundle
    ? locale === "de" ? "Setverfügbarkeit" : "Bundle availability"
    : label;
  function sectionLink(id: FullArticleSection, label: string) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={styles.sectionLink}
        aria-current={active === id ? "true" : undefined}
        onClick={() => onChange(id, true)}
      >
        {label}
      </Button>
    );
  }
  return (
    <Panel bodyClassName={styles.sectionRail}>
      <nav className={styles.desktopSections} aria-labelledby={`${selector}-heading`}>
        <h2 id={`${selector}-heading`}>{title}</h2>
        <ul>
          {sections.map((section) => (
            <li key={section.label.en}>
              {"id" in section ? (
                sectionLink(section.id, section.label[locale])
              ) : (
                <>
                  <span className={styles.sectionGroup}>
                    {section.label[locale]}
                  </span>
                  <ul>
                    {section.children.filter(({ id }) => visibleSection(id)).map(({ id, label }) => (
                      <li key={id}>{sectionLink(id, id === "positions" ? positionsLabel(label[locale]) : label[locale])}</li>
                    ))}
                  </ul>
                </>
              )}
            </li>
          ))}
        </ul>
      </nav>
      <Field className={styles.mobileSections}>
        <FieldLabel htmlFor={selector}>{title}</FieldLabel>
        <Select
          id={selector}
          value={active}
          onChange={(event) => {
            onChange(event.currentTarget.value as FullArticleSection, false);
          }}
        >
          {sections.map((section) =>
            "id" in section ? (
              <option key={section.id} value={section.id}>
                {section.label[locale]}
              </option>
            ) : (
              <optgroup key={section.label.en} label={section.label[locale]}>
                {section.children.filter(({ id }) => visibleSection(id)).map(({ id, label }) => (
                  <option key={id} value={id}>
                    {id === "positions" ? positionsLabel(label[locale]) : label[locale]}
                  </option>
                ))}
              </optgroup>
            ),
          )}
        </Select>
      </Field>
    </Panel>
  );
}

export function ArticleDetails({
  detail,
  stockOverview = false,
  attributeRevision = 0,
  draft,
  bundleDraft,
  relationDraft,
  safetyDraft,
  safetyOrderLineId,
  safetyProfileWrite,
  relationLocale,
  projectId,
  locations,
  location,
  stockScope,
  categories,
  base,
  scopeKey,
  write,
  locale,
  onChanged,
  onShowCategory,
  onStudioVariantState,
  privateDraftControls,
  pricingDraftControls,
  navigation,
  unitCatalog,
}: {
  detail: ArticleDetail | null;
  stockOverview?: boolean;
  attributeRevision?: number;
  draft: ArticleDraft;
  bundleDraft: BundleDraft;
  relationDraft: RelationDraft;
  safetyDraft: SafetyDraft;
  safetyOrderLineId: string | null;
  safetyProfileWrite: boolean;
  relationLocale?: string;
  projectId: string;
  locations: string[];
  location: string;
  stockScope?: StockScope;
  categories: ArticleCategory[];
  base: string;
  scopeKey: string;
  write: boolean;
  locale: Locale;
  onChanged: (detail?: ArticleDetail) => void;
  onShowCategory?: (categoryId: string) => void;
  onStudioVariantState?: (state: VariantChildDraftState) => void;
  privateDraftControls?: {
    reset: number;
    dirty: boolean;
    onVariantState: (state: VariantChildDraftState) => void;
    onStockState: (state: VariantChildDraftState) => void;
    onStudioStockState?: (state: VariantChildDraftState) => void;
  };
  pricingDraftControls?: ArticlePriceDraftControls;
  navigation?:
    | { kind: "full"; action: ReactNode }
    | {
        kind: "quick";
        action: ReactNode;
        workspace?: {
          scope: WorkspacePreferenceScope;
          returnTo: string;
          rememberArticle: () => void;
        };
      };
  unitCatalog: ReturnType<typeof useInventoryQuery<UnitCatalog>>;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const studioId = `${id}-studio`;
  const full = navigation?.kind === "full";
  const { enabled: showCommerce } = useCommerceCatalog();
  const { features, modules } = useShell();
  const purchasing = modules.find(({ id }) => id === "purchasing");
  const sales = modules.find(({ id }) => id === "sales");
  const articleId = detail?.id;
  const priceAccess = useInventoryQuery<PricingCapabilities>(
    articleId && sales?.access && moduleUsable(sales)
      ? `${pricePath(projectId)}/articles/${articleId}/capabilities` : null,
  );
  const fullStudioEnabled = full && features?.studioArticleFull === true;
  const quickWorkspace = navigation?.kind === "quick" ? navigation.workspace : undefined;
  const quickStudioEnabled = Boolean(quickWorkspace && features?.studioQuickEdit);
  const extendedStudio = fullStudioEnabled || quickStudioEnabled;
  const [preferredTab, setPreferredTab] = useWorkspaceTabPreference<string>(quickWorkspace?.scope ?? null, "");
  const registeredView: StudioView = fullStudioEnabled
    ? fullArticleStudioView
    : quickStudioEnabled ? quickArticleStudioView
      : features?.studioArticleAdvanced ? advancedArticleStudioView : articleStudioView;
  const activeStudioPath = useProfiledStudioPath(projectId,
    (full && (fullStudioEnabled || features?.studioArticle)) || quickStudioEnabled
      ? studioDetailPath(projectId, registeredView.key) + "/active" : null,
  );
  const studioLayout = useInventoryQuery<{
    layout: unknown;
    canEdit: boolean;
    source: "standard" | "published";
    profile?: StudioProfileResolution;
    canEditPersonal?: boolean;
    personalHasSaved?: boolean;
  }>(activeStudioPath);
  const validatedLayout = useMemo(() => {
    if (!studioLayout.data?.layout) return null;
    const standardLayout = studioLayout.data.source === "standard"
      ? fullStudioEnabled ? fullArticleStandardLayout(locale)
        : quickStudioEnabled ? quickArticleStandardLayout(locale) : null
      : null;
    // Older stored layouts can omit controls that the current registry requires on publish.
    // Keep every structural check and offer the owning native editor for required controls.
    const runtimeView = extendedStudio
      ? {
          ...registeredView,
          conditionallyRequiredFields: undefined,
          fields: registeredView.fields.map((field) =>
            field.requiredIn.length ? { ...field, requiredIn: [] } : field,
          ),
        }
      : registeredView;
    const validated = validateStudioLayout(runtimeView, standardLayout ?? studioLayout.data.layout);
    return fullStudioEnabled && validated.ok
      ? { ...validated, layout: withArticleStudioNavigation(validated.layout, locale) }
      : validated;
  }, [studioLayout.data, fullStudioEnabled, quickStudioEnabled, extendedStudio, locale, registeredView]);
  const activeStudioLayout = validatedLayout?.ok ? validatedLayout.layout : null;
  const loadingFullLayout = fullStudioEnabled && studioLayout.loading && !activeStudioLayout;
  const showSources = Boolean(purchasing && purchasing.access && moduleUsable(purchasing));
  const purchasingWrite = purchasing?.access === "owner" || purchasing?.access === "editor";
  const canReadPurchase = showSources && purchasingWrite;
  const pricingAccess = priceAccess.fresh;
  const pricingSections = visibleArticlePricingSections(pricingAccess, canReadPurchase);
  const pricingSectionIds = pricingSections.map(({ id }) => id);
  const showPricing = pricingSections.length > 0;
  const showPricingOverview = pricingSectionIds.includes("pricing-overview");
  const visible = useDocumentVisible();
  const bundle = detail?.master.articleType === "bundle";
  const component = detail?.master.articleType === "stock" || detail?.master.articleType === "packaging";
  const heading = useRef<HTMLHeadingElement>(null);
  const sectionHeading = useRef<HTMLHeadingElement>(null);
  const booking = useArticleBooking({ scopeKey, base, onConfirmed: onChanged });
  const [tab, setTab] = useState<{ articleId: string; tab: ArticleTab } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [nativeWorkspace, setNativeWorkspace] = useState<string | null>(null);
  const [visitedStudioArticleId, setVisitedStudioArticleId] = useState<string | null>(null);
  const [visitedNativeArticleId, setVisitedNativeArticleId] = useState<string | null>(null);
  const [visitedNativeVariantId, setVisitedNativeVariantId] = useState<string | null>(null);
  const [visitedNativePositionsId, setVisitedNativePositionsId] = useState<string | null>(null);
  const [visitedNativeSourcesId, setVisitedNativeSourcesId] = useState<string | null>(null);
  const [pricingRevision, setPricingRevision] = useState(0);
  const sourceDrafts = useRef(new Map<string, { dirty: boolean; saving: boolean }>());
  const [visitedPricingArticle, setVisitedPricingArticle] = useState<string | null>(null);
  const mode = write ? "edit" : "view";
  const values = useMemo(() => ({
    [articleTypeSourceId]: draft.master.articleType,
  }), [draft.master.articleType]);
  const stockRestriction = detail?.master.eligibility.stock;
  function canReadComponent(registration: StudioComplexComponent) {
    if (!detail) return false;
    if (!extendedStudio)
      return !bundle && registration.id === articleStockOverviewId && registration.permission === "inventory.read";
    switch (registration.id) {
      case componentIds.commerceChannels: return showCommerce;
      case componentIds.stockOverview:
      case componentIds.stockPositions: return !bundle;
      case componentIds.stockBooking: return !bundle && write && !stockRestriction;
      case componentIds.bundle:
      case componentIds.bundleAvailability: return bundle;
      case componentIds.bundleUsage: return component;
      case componentIds.supplierSources: return showSources;
      case componentIds.pricingOverview: return full ? showPricingOverview : pricingAccess?.sales === true;
      case componentIds.pricingSales: return pricingSectionIds.includes("pricing-sales");
      case componentIds.pricingPurchase: return pricingSectionIds.includes("pricing-purchase");
      case componentIds.pricingConditions: return pricingSectionIds.includes("pricing-conditions");
      case componentIds.pricingCalculation: return pricingSectionIds.includes("pricing-calculation");
      case componentIds.pricingHistory: return pricingSectionIds.includes("pricing-history");
      default: return registration.permission === "inventory.read";
    }
  }
  const studioAccess = {
    view: registeredView,
    mode,
    conditionValues: values,
    canRead: (field: { readPermission: string }) => field.readPermission === "inventory.read",
    canReadComponent,
    hasComponentLicense: (key: string) =>
      (key === "module:purchasing" && showSources) || (key === "module:sales" && pricingAccess?.sales === true) ||
      (key === "module:commerce" && showCommerce),
  } as const;

  const field = draft.issue && "field" in draft.issue ? draft.issue.field : null;
  const masterField = draft.issue?.kind === "invalid-master" ? draft.issue.masterField : undefined;
  const errorBinding = field === "master" ? masterField : field;
  const errorField = errorBinding ? registeredView.fields.find(({ binding }) =>
    binding === errorBinding || binding.endsWith("." + errorBinding) ||
    binding === errorBinding + "Id",
  ) : undefined;
  const errorFieldId = errorField?.id;
  const errorComponentId = extendedStudio ? studioComponentForIssue(field) : undefined;
  function reachableStudioPath(path: StudioNode[] | null) {
    const target = path?.at(-1);
    return Boolean(path && target && studioNodeReachable(target, studioAccess) &&
      path.every((node) => visibleStudioNode(node, values, registeredView.conditionSources)));
  }
  const errorPath = activeStudioLayout && (errorFieldId
    ? findStudioField(activeStudioLayout.nodes, errorFieldId)
    : errorComponentId ? findStudioComponent(activeStudioLayout.nodes, errorComponentId) : null);
  const reachableError = reachableStudioPath(errorPath);
  // Repair a staged value through the original authorized editor when the layout omits its control.
  const requiresNativeRepair = Boolean(activeStudioLayout && (extendedStudio ? field : errorField) && !reachableError);
  useEffect(() => {
    if (extendedStudio && requiresNativeRepair && articleId) setNativeWorkspace(articleId);
  }, [extendedStudio, requiresNativeRepair, articleId]);
  const missingRequiredField = write && activeStudioLayout
    ? registeredView.fields.find((definition) =>
        (definition.requiredIn.includes("edit") ||
          registeredView.conditionallyRequiredFields?.edit?.includes(definition.id)) &&
        !reachableStudioPath(findStudioField(activeStudioLayout.nodes, definition.id)),
      )
    : undefined;
  const layoutForFields = requiresNativeRepair || (!extendedStudio && missingRequiredField)
    ? null
    : activeStudioLayout;
  const errorFocusId = field === "content" && draft.issue?.kind === "invalid-content"
    ? draft.issue.contentField && `${id}-content-${draft.issue.contentField}`
    : field === "attributes" && draft.issue?.kind === "invalid-attribute"
      ? draft.issue.definitionId && `${id}-attributes-${draft.issue.definitionId}`
      : field ? masterField ? `${id}-master-${masterField}` : `${id}-${field}` : undefined;

  const [handledIssue, setHandledIssue] = useState<ArticleDraft["issue"]>(null);
  const params = useSearchParams();
  const operationParam = params.get("stockOperation");
  const operation = (full || stockOverview) && isStockOperation(operationParam) ? operationParam : null;
  const pricingParam = params.get("articleSection");
  const linkedPricing = isPricingSection(pricingParam) && pricingSectionIds.includes(pricingParam) ? pricingParam : null;
  const hasStudioLink = params.has("studioSection");
  const handledStudioLink = useRef<string | null>(null);
  const sectionParam = params.get("safetyPane");
  const sectionFromLink =
    sectionParam === "restrictions" || sectionParam === "recalls" || sectionParam === "transport"
      ? sectionParam : undefined;
  const recallParam = params.get("recall");
  const recallFromLink = recallParam && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(recallParam) ? recallParam : null;
  const [regulatoryNavigation, setRegulatoryNavigation] = useState<{
    articleId: string;
    pane: "restrictions" | "recalls";
    recallId: string | null;
    sequence: number;
  } | null>(null);
  const localRegulatory = regulatoryNavigation?.articleId === articleId ? regulatoryNavigation : null;
  const linkedTab = sectionFromLink || safetyOrderLineId ? "safety"
    : pricingParam === "sales-channels" && showCommerce ? "sales-channels"
    : linkedPricing ?? (operation || pricingParam === "stock" ? "positions" : null);
  const linkedComponent = linkedTab === "safety" ? componentIds.safety
    : linkedTab === "positions" ? componentIds.stockPositions
    : linkedTab === "sales-channels" ? componentIds.commerceChannels
      : linkedTab ? articlePricingComponentIds[linkedTab] : undefined;
  const needsLegacyLink = !hasStudioLink && Boolean(linkedComponent);
  const reachableLink = needsLegacyLink && linkedComponent && activeStudioLayout
    ? reachableStudioPath(findStudioComponent(activeStudioLayout.nodes, linkedComponent)) : false;
  const fullLayout = fullStudioEnabled && nativeWorkspace !== articleId && (!needsLegacyLink || reachableLink)
    ? layoutForFields : null;
  const nativeOnlyQuickDraft = quickStudioEnabled && (bundleDraft.dirty || relationDraft.dirty || safetyDraft.dirty || privateDraftControls?.dirty);
  const quickLayout = quickStudioEnabled && nativeWorkspace !== articleId && !sectionFromLink && !safetyOrderLineId && !nativeOnlyQuickDraft && (!operation || reachableLink)
    ? layoutForFields : null;
  const workspaceLayout = fullLayout ?? quickLayout;
  const pilotLayout = extendedStudio ? null : layoutForFields;
  const retainStudio = extendedStudio && activeStudioLayout && (workspaceLayout || visitedStudioArticleId === articleId);
  if (workspaceLayout && articleId && visitedStudioArticleId !== articleId) setVisitedStudioArticleId(articleId);
  const restrictions = useInventoryQuery<CountryRestrictions>(articleId ? restrictionsPath(base, articleId) : null);
  const restrictionsVersion = useRef(detail?.version);
  useEffect(() => {
    if (restrictionsVersion.current === detail?.version) return;
    restrictionsVersion.current = detail?.version;
    restrictions.refresh();
  }, [detail?.version, restrictions]);
  const relationError = relationDraft.local?.error;
  const selectedTab =
    tab?.articleId === articleId && tab?.tab
      ? tab.tab
      : safetyDraft.dirty || safetyOrderLineId || sectionFromLink
        ? "safety"
        : relationDraft.dirty
        ? "relations"
        : bundleDraft.dirty || bundleDraft.error
          ? "bom"
          : operation ? "positions"
            : full && linkedPricing ? linkedPricing : full ? "master" : stockOverview ? "positions" : "overview";
  useEffect(() => {
    if (!articleId || tab?.articleId === articleId) return;
    if (safetyDraft.dirty || safetyOrderLineId || sectionFromLink) setTab({ articleId, tab: "safety" });
    else if (relationDraft.dirty) setTab({ articleId, tab: "relations" });
    else if (bundleDraft.dirty) setTab({ articleId, tab: "bom" });
  }, [articleId, relationDraft.dirty, bundleDraft.dirty, safetyDraft.dirty, safetyOrderLineId, sectionFromLink, tab?.articleId]);
  useEffect(() => {
    setRegulatoryNavigation(null);
    if (articleId && sectionFromLink) setTab({ articleId, tab: "safety" });
  }, [articleId, sectionFromLink, recallFromLink]);
  useEffect(() => {
    if (articleId && relationError) setTab({ articleId, tab: "relations" });
  }, [articleId, relationError]);
  useEffect(() => {
    if (articleId && safetyDraft.local?.error) setTab({ articleId, tab: "safety" });
  }, [articleId, safetyDraft.local?.error]);
  useEffect(() => {
    if (!full || !articleId) return;
    const frame = requestAnimationFrame(() =>
      heading.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [full, articleId]);
  const pendingIssue = draft.issue && draft.issue !== handledIssue;
  const active = field && pendingIssue
    ? tabForField(field, full, masterField)
    : (selectedTab === "sources" && !showSources) || (selectedTab === "sales-channels" && !showCommerce) || (isPricingSection(selectedTab) && !pricingSectionIds.includes(selectedTab))
      ? full ? "master" : "overview"
      : selectedTab;
  useEffect(() => {
    if (!articleId || !pendingIssue || loadingFullLayout) return;
    if (field) setTab({ articleId, tab: tabForField(field, full, masterField) });
    setHandledIssue(draft.issue);
    if ((workspaceLayout || pilotLayout) && reachableError) return;
    requestAnimationFrame(() => {
      const prefix = workspaceLayout ? studioId : id;
      const exact = errorFocusId
        ? document.getElementById(prefix + errorFocusId.slice(id.length))
        : null;
      const target = exact && !exact.matches(":disabled") && exact.getClientRects().length
        ? exact
        : document.getElementById(prefix + "-error");
      target?.focus();
    });
  }, [articleId, draft.issue, errorFocusId, field, full, workspaceLayout, id, studioId, loadingFullLayout, masterField, pilotLayout, reachableError, pendingIssue]);
  const studioNavigation = useStudioNavigation({
    layout: extendedStudio ? activeStudioLayout : pilotLayout, locale, active: Boolean(workspaceLayout) || active === "master", conditionValues: values,
    viewKey: registeredView.key,
    conditionSources: registeredView.conditionSources,
    errorFieldId,
    errorComponentId,
    onActivate: () => { if (articleId && !extendedStudio) setTab({ articleId, tab: "master" }); },
    canOpen: (node) => studioNodeReachable(node, studioAccess),
    syncUrl: !quickStudioEnabled,
  });
  useEffect(() => {
    if (!needsLegacyLink) {
      handledStudioLink.current = null;
      return;
    }
    if ((!full && !operation) || loadingFullLayout || !linkedComponent || !linkedTab || !articleId) return;
    const linkKey = [articleId, linkedComponent, sectionFromLink, recallFromLink, safetyOrderLineId, operation].join(":");
    if (handledStudioLink.current === linkKey) return;
    handledStudioLink.current = linkKey;
    if (workspaceLayout) studioNavigation.activateComponent(linkedComponent);
    else setTab({ articleId, tab: linkedTab });
  }, [needsLegacyLink, full, loadingFullLayout, workspaceLayout, operation, linkedComponent, linkedTab, articleId, sectionFromLink, recallFromLink, safetyOrderLineId, studioNavigation]);
  const quickNavigation = quickStudioEnabled ? {
    ...studioNavigation,
    tabFromLink: studioNavigation.tabFromLink ?? (preferredTab || null),
    setLinkedTab: (tabId: string) => {
      studioNavigation.setLinkedTab(tabId);
      setPreferredTab(tabId);
    },
  } : studioNavigation;
  const categoryMap = new Map(
    categories.map((category) => [category.id, category]),
  );
  const tabs: { id: ArticleTab; label: string }[] = [
    { id: "overview", label: L("Übersicht", "Overview") },
    { id: "master", label: L("Stammdaten", "Master data") },
    { id: "positions", label: bundle ? L("Setverfügbarkeit", "Bundle availability") : L("Bestände", "Stock") },
    { id: "booking", label: L("Bestandsbuchung", "Stock booking") },
    { id: "bom", label: L("Stückliste", "Bill of materials") },
    { id: "bomUsage", label: L("Verwendung in Stücklisten", "Bill of materials usage") },
    { id: "media", label: L("Medien", "Media") },
    { id: "content", label: L("Texte", "Text") },
    { id: "categories", label: L("Kategorien", "Categories") },
    { id: "attributes", label: L("Merkmale", "Attributes") },
    { id: "variants", label: L("Varianten", "Variants") },
    { id: "relations", label: L("Beziehungen", "Relationships") },
    { id: "sources", label: L("Bezugsquellen", "Supplier sources") },
    ...pricingSections
      .filter(({ id }) => full || id === "pricing-overview")
      .map(({ id, label }) => ({ id, label: full ? label[locale] : L("Preise", "Prices") })),
    { id: "sales-channels", label: L("Verkaufskanäle", "Sales channels") },
    { id: "safety", label: L("Produktsicherheit", "Product safety") },
  ];
  const visibleTabs = tabs.filter(({ id }) =>
    (id !== "booking" || !bundle) &&
    (id !== "bom" || bundle) &&
    (id !== "bomUsage" || component) &&
    (id !== "sources" || showSources) && (id !== "sales-channels" || showCommerce)
  );
  const showIdentifiers =
    active === "identifiers" || (!full && active === "master");
  const showUnits = active === "units" || (!full && active === "master");
  const editing =
    active === "master" ||
    active === "release" ||
    active === "commercial" ||
    active === "internal" ||
    active === "categories" ||
    active === "attributes" ||
    active === "content" ||
    showIdentifiers ||
    showUnits;
  const units = unitCatalog.data?.items ?? [];
  const formatUnit = (code: string) => unitLabelForCode(code, locale, units);
  const baseUnit = units.find(({ code }) => code === detail?.baseUnitCode);

  async function save(event: FormEvent<HTMLFormElement>, targetId: string) {
    event.preventDefault();
    if (write && (await draft.save())) setSavedId(targetId);
  }
  const feedback = (
    <BookingFeedback booking={booking} displayUnit={formatUnit} write={write} locale={locale} L={L} />
  );
  if (!detail) return feedback;
  const retainNative = Boolean(privateDraftControls);
  const showNative = !fullLayout && !loadingFullLayout;
  if (full && showNative && visitedNativeArticleId !== detail.id) setVisitedNativeArticleId(detail.id);
  const keepNativeVariant = retainNative && (active === "variants" || visitedNativeVariantId === articleId);
  if (retainNative && active === "variants" && visitedNativeVariantId !== detail.id) {
    setVisitedNativeVariantId(detail.id);
  }
  if (active === "sources" && showSources && visitedNativeSourcesId !== detail.id) setVisitedNativeSourcesId(detail.id);
  const pricingActive = isPricingSection(active) ? active : null;
  if (pricingActive && !workspaceLayout && visitedPricingArticle !== detail.id) setVisitedPricingArticle(detail.id);
  const keepNativePositions = retainNative && !bundle && (active === "positions" || visitedNativePositionsId === articleId);
  if (retainNative && !bundle && active === "positions" && visitedNativePositionsId !== detail.id) {
    setVisitedNativePositionsId(detail.id);
  }
  const quickReadOnlyComponent = (controlId: string) => quickStudioEnabled && controlId === studioId;
  const showMaster = active === "master" || active === "release" || active === "commercial" || active === "internal";
  function goToComponent(componentId: string, nativeTab: ArticleTab) {
    if (!articleId) return;
    if (workspaceLayout && reachableStudioPath(findStudioComponent(workspaceLayout.nodes, componentId))) {
      studioNavigation.activateComponent(componentId);
    } else {
      if (workspaceLayout) setNativeWorkspace(articleId);
      setTab({ articleId, tab: nativeTab });
    }
    if (full) requestAnimationFrame(() => sectionHeading.current?.focus());
  }
  function openRegulatory(pane: "restrictions" | "recalls", recallId: string | null) {
    if (!articleId) return;
    setRegulatoryNavigation((previous) => ({ articleId, pane, recallId, sequence: (previous?.sequence ?? 0) + 1 }));
    goToComponent(componentIds.safety, "safety");
  }
  const activeCountries = restrictions.data?.rules.some(
    ({ id: ruleId, mode }) => mode !== "unrestricted" && restrictions.data?.activeRuleIds.includes(ruleId),
  );
  const activeRecalls = restrictions.data?.activeRecalls ?? [];
  const notices = (controlId: string) => (
    <>
      {(activeCountries || activeRecalls.length > 0) && (
        <Alert kind="warning">
          {activeCountries && (
            <Button type="button" size="sm" variant="ghost" onClick={() => openRegulatory("restrictions", null)}>
              {L("Aktive Länderregeln prüfen", "Review active country rules")}
            </Button>
          )}
          {activeRecalls.map((recall) => (
            <Button key={recall.id} type="button" size="sm" variant="ghost" onClick={() => openRegulatory("recalls", recall.id)}>
              {L("Ausgangssperre", "Outbound hold")} · {recall.title}
            </Button>
          ))}
        </Alert>
      )}
      {draft.issue && <DraftFeedback draft={draft} id={controlId} categories={categoryMap} L={L} />}
    </>
  );
  const lifecycle = (
    <ArticleLifecycleControls key={detail.id} article={detail} base={base} projectId={projectId} locale={locale}
      draftDirty={draft.dirty || draft.saving || bundleDraft.dirty || bundleDraft.saving || relationDraft.dirty || relationDraft.saving || safetyDraft.dirty || safetyDraft.saving} write={write} onChanged={onChanged} />
  );
  const requiredMasterField = missingRequiredField && articleAdditionalStudioMasterKey(missingRequiredField.id);
  const requiredFieldAction = workspaceLayout && missingRequiredField && (
    <Alert kind="warning">
      <div className={styles.stack}>
        <p>{L(
          `Dieses Layout blendet das Pflichtfeld „${missingRequiredField.label.de}“ aus.`,
          `This layout hides the required field “${missingRequiredField.label.en}”.`,
        )}</p>
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={pricingDraftControls?.busy}
            onClick={() => {
              setNativeWorkspace(detail.id);
              const nativeSection = full ? masterSectionForField(requiredMasterField) : "master";
              setTab({ articleId: detail.id, tab: nativeSection });
              requestAnimationFrame(() => {
                const nativeFieldId = requiredMasterField
                  ? `${id}-master-${requiredMasterField}`
                  : `${id}-${missingRequiredField.binding}`;
                (document.getElementById(nativeFieldId) ?? sectionHeading.current)?.focus();
              });
            }}
          >
            {L("Pflichtfeld im Standardbereich öffnen", "Open required field in standard section")}
          </Button>
        </div>
      </div>
    </Alert>
  );
  const stockNotice = stockRestriction && write && (
    <Alert kind="info">{articleMasterMessage(stockRestriction, locale)}</Alert>
  );
  const pricingRevisionChanged = () => {
    setPricingRevision((value) => value + 1);
    onChanged();
  };
  const quickPriceKey = `${detail.id}:${pricingDraftControls?.reset ?? 0}`;
  const rememberQuickArticle = () => rememberArticleVisit(scopeKey, detail.id);
  const priceDraftBusy = pricingDraftControls?.busy === true;
  function showPricePanel(render: () => ReactNode) {
    if (!visible && !priceDraftBusy) return null;
    return <Activity mode={visible ? "visible" : "hidden"}>{render()}</Activity>;
  }
  const quickSales = () => pricingAccess?.sales ? showPricePanel(() => (
    <ArticlePriceQuick key={`sales:${quickPriceKey}`} projectId={projectId} article={detail} locale={locale} units={units}
      capabilities={pricingAccess} draftControls={pricingDraftControls} onChanged={pricingRevisionChanged}
      revision={pricingRevision} canReadPurchase={canReadPurchase} onNavigateToDetails={rememberQuickArticle}
      purchaseUnavailable={Boolean(purchasing && purchasing.access !== "none" && !moduleUsable(purchasing))} />
  )) : null;
  const quickPurchase = () => showSources ? showPricePanel(() => (
    <ArticlePurchaseQuick key={`purchase:${quickPriceKey}`} projectId={projectId} article={detail} locale={locale} units={units}
      canReadPrices={canReadPurchase} onChanged={pricingRevisionChanged}
      showSummary={pricingAccess?.sales !== true} revision={pricingRevision} onNavigateToDetails={rememberQuickArticle}
      canWrite={purchasingWrite && detail.master.lifecycle !== "archived" && !detail.master.eligibility.purchase}
      onDraftStateChange={(state) => reportSourceDraft("quick", state)} />
  )) : null;
  function reportSourceDraft(source: string, state: { dirty: boolean; saving: boolean }) {
    const prefix = quickPriceKey + ":";
    const states = sourceDrafts.current;
    for (const key of states.keys()) if (!key.startsWith(prefix)) states.delete(key);
    const key = prefix + source;
    if (state.dirty || state.saving) states.set(key, state);
    else states.delete(key);
    const current = [...states.values()];
    pricingDraftControls?.onPurchaseState?.({
      dirty: current.some((draft) => draft.dirty),
      saving: current.some((draft) => draft.saving),
    });
  }
  const pricingArticle = detail;
  function renderPricing(section: PricingSection, controlId: string): ReactNode {
    return (
      <ArticlePricing key={pricingArticle.id} article={pricingArticle} projectId={projectId} locale={locale} units={units}
        active={section} capabilities={pricingAccess} draftControls={pricingDraftControls && {
          ...pricingDraftControls, onPurchaseState: (state) => reportSourceDraft("pricing", state),
        }}
        purchaseRevision={pricingRevision}
        purchasing={canReadPurchase ? (onPricingChanged, advanced, onDraftStateChange) =>
          panels.supplierSources(controlId, false, { advanced, onPricingChanged, onDraftStateChange }) : undefined} />
    );
  }
  const pricingPanel = (section: PricingSection): ReactNode => pricingSectionIds.includes(section)
    ? showPricePanel(() => renderPricing(section, studioId)) : null;
  const renderLogistics = () => (
    <ArticleLogistics key={detail.id} articleId={detail.id} baseUnitCode={detail.baseUnitCode} base={base} projectId={projectId}
      locale={locale} write={full && write && detail.master.lifecycle !== "archived"} onChanged={onChanged} />
  );

  const panels = {
    overview: () => <Overview article={detail} displayUnit={formatUnit(detail.unit)} location={location} stockScope={stockScope} locale={locale} L={L} showStock={!fullLayout} />,
    stockOverview: () => <ArticleStockOverview article={detail} location={location} stockScope={stockScope} locale={locale} />,
    classification: (controlId = id) => <ArticleClassificationFields base={base} draft={draft} id={controlId} locale={locale} write={write} />,
    eligibility: () => <ArticleEligibility article={detail} locale={locale} base={base} unsaved={draft.dirty} />,
    categories: (controlId = id) => (
      <CategoryForm draft={draft} categories={categoryMap} onShowCategory={onShowCategory}
        persistedCategoryIds={detail.categoryIds} id={controlId} write={write} L={L} />
    ),
    attributes: (controlId = id) => (
      <ArticleAttributes key={detail.id} base={base} article={detail} revision={attributeRevision} draft={draft}
        locale={locale} write={write} id={controlId} />
    ),
    identifiers: (controlId = id) => (
      <ArticleIdentifiers rows={draft.identifiers} units={draft.units} onChange={draft.setIdentifiers}
        write={write} saving={draft.saving} locale={locale} catalog={units} L={L} fieldId={`${controlId}-identifiers`}
        errorId={field === "identifiers" ? `${controlId}-error` : undefined} />
    ),
    units: (controlId = id) => (
      <>
        {unitCatalog.error && <InventoryRequestError error={unitCatalog.error} locale={locale} retry={unitCatalog.refresh} />}
        <ArticleUnits rows={draft.units} baseUnitCode={detail.baseUnitCode} legacyUnit={detail.unit}
          catalog={units} onChange={draft.setUnits} write={write && !unitCatalog.error} saving={draft.saving}
          locale={locale} L={L} fieldId={`${controlId}-units`}
          errorId={field === "units" ? `${controlId}-error` : undefined} />
      </>
    ),
    content: (controlId = id) => draft.contentLanguages ? (
      <LocalizedContentFields key={detail.id} base={base} entity="article" entityId={detail.id}
        id={`${controlId}-content`} locale={locale} languages={draft.contentLanguages}
        name={draft.name} setName={draft.setName} rows={draft.content} persistedRows={draft.persistedContent}
        inheritedRows={detail.variantGroupContent?.items}
        editable={write && !draft.saving} quick={!full} onChange={draft.setContent}
        errorField={draft.issue?.kind === "invalid-content" ? draft.issue.contentField : undefined}
        errorLocale={draft.issue?.kind === "invalid-content" ? draft.issue.locale : undefined} />
    ) : <p>{L("Artikeltexte sind nicht verfügbar.", "Article text is unavailable.")}</p>,
    logistics: renderLogistics,
    stockPositions: (controlId = id) => (
      <>
        {operation && <h2 className="font-semibold">{stockOperationTargets[operation].label[locale]}</h2>}
        {stockNotice}
        <Positions key={`${detail.id}:${privateDraftControls?.reset ?? 0}`}
          article={detail} unitCatalog={units} operation={operation} locations={locations} base={base}
          projectId={projectId} studioEnabled={controlId === studioId && features?.studioTables === true}
          returnTo={quickWorkspace?.returnTo ?? (articleHref(projectId, detail.id) + (params.size ? `?${params}` : ""))}
          write={write && !stockRestriction && !quickReadOnlyComponent(controlId)}
          purchasingWrite={purchasingWrite && !quickReadOnlyComponent(controlId)} locale={locale} onChanged={onChanged}
          onDraftStateChange={controlId === studioId ? privateDraftControls?.onStudioStockState : privateDraftControls?.onStockState} L={L} />
        {!operation && controlId !== studioId && renderLogistics()}
      </>
    ),
    stockBooking: () => (
      <>
        {stockNotice}
        <BookingForm article={detail} unitCatalog={units} base={base} booking={booking} write={write && !stockRestriction} locale={locale} onChanged={onChanged} L={L} />
      </>
    ),
    bundleAvailability: () => <BundleOverview draft={bundleDraft} locale={locale} projectId={projectId} />,
    bundle: () => (
      <BundlePanel key={detail.id} draft={bundleDraft} base={base} projectId={projectId} locale={locale}
        write={write && detail.master.lifecycle !== "archived"} catalog={units} />
    ),
    bundleUsage: () => <BundleUsage key={detail.id} articleId={detail.id} base={base} projectId={projectId} locale={locale} />,
    variants: (controlId = id) => (
      <ArticleVariantInfo key={`${detail.id}:${privateDraftControls?.reset ?? 0}`}
        base={base} articleId={detail.id} locale={locale} editable={write && !quickReadOnlyComponent(controlId)}
        compact={quickReadOnlyComponent(controlId)} onSaved={onChanged}
        onDraftStateChange={controlId === studioId ? onStudioVariantState : privateDraftControls?.onVariantState} />
    ),
    relations: () => (
      <RelationPanel key={detail.id} id={detail.id} draft={relationDraft} base={base} projectId={projectId}
        locale={locale} contentLocale={relationLocale} location={location} locations={locations}
        write={write && detail.master.lifecycle !== "archived"} />
    ),
    commerceChannels: () => <CommerceArticleChannels subject={{ kind: "article", id: detail.id }} expanded />,
    pricingOverview: () => full ? pricingPanel("pricing-overview") : quickSales(),
    pricingSales: () => pricingPanel("pricing-sales"),
    pricingPurchase: () => pricingPanel("pricing-purchase"),
    pricingConditions: () => pricingPanel("pricing-conditions"),
    pricingCalculation: () => pricingPanel("pricing-calculation"),
    pricingHistory: () => pricingPanel("pricing-history"),
    supplierSources: (controlId = id, readOnly = false, priceOptions?: {
      advanced: boolean;
      onPricingChanged: () => void;
      onDraftStateChange: ArticlePriceDraftControls["onPurchaseState"];
    }) => quickReadOnlyComponent(controlId)
      ? quickPurchase()
      : showPricePanel(() => (
      <ArticleSources key={quickPriceKey}
        articleId={detail.id} projectId={projectId} locale={locale}
        canWrite={purchasingWrite && !readOnly && detail.master.lifecycle !== "archived" && !detail.master.eligibility.purchase && !quickReadOnlyComponent(controlId)}
        canReadPrices={purchasingWrite} allowManualEdit={!readOnly && !quickReadOnlyComponent(controlId)}
        baseUnitCode={detail.baseUnitCode} articleUnits={detail.units}
        compact={Boolean(priceOptions)} quick={Boolean(priceOptions && !priceOptions.advanced)}
        onPricingChanged={priceOptions?.onPricingChanged ?? pricingRevisionChanged}
        onDraftStateChange={priceOptions?.onDraftStateChange ?? ((state) => reportSourceDraft(controlId, state))} />
    )),
    safety: () => (
      <SafetyPanel key={`${detail.id}:${localRegulatory?.sequence ?? 0}`} article={detail} base={base} projectId={projectId} locale={locale}
        draft={safetyDraft} write={write && detail.master.lifecycle !== "archived"}
        profileWrite={safetyProfileWrite} orderLineId={safetyOrderLineId}
        requestedPane={localRegulatory?.pane ?? sectionFromLink}
        recallId={localRegulatory ? localRegulatory.recallId : recallFromLink} recallWrite={write} onRecallChanged={restrictions.refresh}
        onShowArticleSection={(section) => {
          if (section === "master") {
            if (fullLayout && reachableStudioPath(findStudioField(fullLayout.nodes, "erp.article.name"))) {
              studioNavigation.activateError("erp.article.name");
            } else {
              if (fullLayout) setNativeWorkspace(detail.id);
              setTab({ articleId: detail.id, tab: "master" });
            }
            if (full) requestAnimationFrame(() => sectionHeading.current?.focus());
          } else {
            goToComponent(section === "media" ? componentIds.media : componentIds.documents,
              section === "documents" && !full ? "media" : section);
          }
        }} />
    ),
    media: (controlId = id) => (
      <MediaPanel key={`${detail.id}-media`} base={base} owner="articles" id={detail.id} locale={locale}
        view={full || quickReadOnlyComponent(controlId) ? "media" : "overview"}
        write={write && !quickReadOnlyComponent(controlId)} onChanged={onChanged} />
    ),
    documents: (controlId = id) => (
      <MediaPanel key={`${detail.id}-documents`} base={base} owner="articles" id={detail.id} locale={locale}
        view="documents" write={write && !quickReadOnlyComponent(controlId)} onChanged={onChanged}>
        {quickReadOnlyComponent(controlId) ? undefined : (documents, refresh, languages) => (
          <DatasheetAction base={base} articleId={detail.id} locale={locale} languages={languages}
            documents={documents} onSaved={refresh} />
        )}
      </MediaPanel>
    ),
  } satisfies Record<FullArticleStudioComponent, (controlId?: string) => ReactNode>;

  const draftActions = write && (
    <>
      {!draft.dirty && savedId === detail.id && (
        <p role="status">{L("Änderungen gespeichert.", "Changes saved.")}</p>
      )}
      <FormActions
        tabIndex={-1}
        role="group"
        aria-label={L("Artikelentwurf", "Article draft")}
        data-article-draft-actions=""
      >
        {draft.dirty && (
          <Button
            type="button"
            variant="secondary"
            size={quickStudioEnabled ? "sm" : "default"}
            disabled={draft.saving}
            onClick={(event) => {
              const actions = event.currentTarget.closest<HTMLElement>("[data-article-draft-actions]");
              draft.discard();
              setSavedId(null);
              actions?.focus({ preventScroll: true });
            }}
          >
            {L("Entwurf verwerfen", "Discard draft")}
          </Button>
        )}
        <Button type="submit" size={quickStudioEnabled ? "sm" : "default"} loading={draft.saving} disabled={!draft.dirty || draft.issue?.kind === "conflict"}>
          <span>{L("Änderungen speichern", "Save changes")}</span>
        </Button>
      </FormActions>
    </>
  );
  const editLayout = studioLayout.data?.canEdit && (
    <Button asChild variant="outline" size="sm">
      <Link prefetch={false} href={studioViewHref(projectId, registeredView.key, quickWorkspace?.returnTo ?? articleHref(projectId, detail.id))}
        onNavigate={quickWorkspace?.rememberArticle}>
        {L("Layout bearbeiten", "Edit layout")}
      </Link>
    </Button>
  );
  const profileControls = features?.studioProfiles && <>
    {full && <StudioProfilePicker projectId={projectId} locale={locale} />}
    <StudioProfileSource profile={studioLayout.data?.profile} locale={locale}
      onPersonalNavigate={quickWorkspace?.rememberArticle}
      personalHref={studioLayout.data?.canEditPersonal || studioLayout.data?.personalHasSaved
        ? studioPersonalViewHref(projectId, registeredView.key, quickWorkspace?.returnTo ?? articleHref(projectId, detail.id))
        : undefined} />
  </>;
  const readOnlyNotice = !write && <p>{L("Du hast Lesezugriff auf diesen Artikel.", "You have read-only access to this article.")}</p>;
  const studioEntry = studioNavigation.entry;
  const studioPricingEntry = studioEntry && Object.values(articlePricingComponentIds).some(
    (componentId) => reachableStudioPath(findStudioComponent(studioEntry.children, componentId)),
  );
  const studioBody = retainStudio && (
    <ArticleStudioMediaResources key={detail.id} base={base} articleId={detail.id} active={Boolean(workspaceLayout)}>
      <Activity mode={workspaceLayout ? "visible" : "hidden"}>
        <div className={styles.stack} data-full-article-studio={fullStudioEnabled ? "" : undefined}
          data-quick-article-studio={quickStudioEnabled ? "" : undefined}>
          {notices(studioId)}
          {fullStudioEnabled && !studioPricingEntry && lifecycle}
          {readOnlyNotice}
          <ArticleGeneralFields article={detail} draft={draft} base={base} id={studioId} write={write}
            locale={locale} baseUnitLabel={baseUnit ? unitLabel(baseUnit, locale) : undefined}
            layout={activeStudioLayout} view={registeredView} conditionValues={values} navigation={quickNavigation}
            canReadComponent={canReadComponent} hasComponentLicense={studioAccess.hasComponentLicense}
            renderComponent={(_node, registration) => {
              const name = componentById.get(registration.id);
              return name ? panels[name](studioId) : null;
            }}
            errorFieldId={errorFieldId} errorComponentId={errorComponentId}
            errorFocusId={errorFocusId && studioId + errorFocusId.slice(id.length)} retainPanels />
          {fullStudioEnabled && write && <form onSubmit={(event) => void save(event, detail.id)} noValidate>{draftActions}</form>}
        </div>
      </Activity>
    </ArticleStudioMediaResources>
  );
  const nativeBody = (
    <>
      {notices(id)}
      {extendedStudio && requiresNativeRepair && (
        <Alert kind="info">{L("Der Entwurf enthält Eingaben außerhalb dieses Layouts. Bearbeite sie in den Standardbereichen.", "This draft needs inputs outside this layout. Use the standard sections to resolve them.")}</Alert>
      )}
      {active === "overview" && (
        <>{panels.overview()}{bundle && <BundleOverview draft={bundleDraft} locale={locale} projectId={projectId} compact />}</>
      )}
      {active === "master" && lifecycle}
      {retainNative && !bundle
        ? keepNativePositions && <Activity mode={active === "positions" ? "visible" : "hidden"}>{panels.stockPositions()}</Activity>
        : active === "positions" && (bundle ? <>{panels.bundleAvailability()}{renderLogistics()}</> : panels.stockPositions())}
      {active === "booking" && !bundle && panels.stockBooking()}
      {active === "bom" && bundle && panels.bundle()}
      {active === "bomUsage" && component && panels.bundleUsage()}
      {active === "relations" && panels.relations()}
      {visitedNativeSourcesId === detail.id && showSources && (
        <Activity mode={active === "sources" ? "visible" : "hidden"}>{panels.supplierSources()}</Activity>
      )}
      {showPricing && visitedPricingArticle === detail.id && (
        <Activity mode={pricingActive ? "visible" : "hidden"}>
          {full ? renderPricing(pricingActive ?? "pricing-overview", id) : <>{quickSales()}{quickPurchase()}</>}
        </Activity>
      )}
      {active === "safety" && panels.safety()}
      {retainNative
        ? keepNativeVariant && <Activity mode={active === "variants" ? "visible" : "hidden"}>{panels.variants()}</Activity>
        : active === "variants" && panels.variants()}
      {active === "media" && panels.media()}
      {active === "documents" && panels.documents()}
      {active === "sales-channels" && showCommerce && panels.commerceChannels()}
      {editing && (
        <form className={styles.stack} onSubmit={(event) => void save(event, detail.id)} noValidate>
          {readOnlyNotice}
          {active === "master" && (
            <>
              {!extendedStudio && studioLayout.loading ? (
                <Loading label={L("Stammdatenlayout wird geladen …", "Loading master data layout…")} />
              ) : (
                <>
                  {!extendedStudio && editLayout && <Toolbar className={styles.embeddedToolbar} actions={editLayout} />}
                  <ArticleGeneralFields article={detail} draft={draft} base={base} id={id} write={write} locale={locale}
                    baseUnitLabel={baseUnit ? unitLabel(baseUnit, locale) : undefined}
                    layout={pilotLayout} view={registeredView} conditionValues={values}
                    navigation={pilotLayout?.schemaVersion === 2 ? studioNavigation : undefined}
                    canReadComponent={canReadComponent} renderComponent={panels.stockOverview} errorFieldId={errorFieldId} />
                </>
              )}
              {panels.classification()}
            </>
          )}
          {showMaster && <ArticleAdditionalMasterFields base={base} id={id} article={detail} draft={draft}
            locale={locale} write={write} section={full ? active : "all"} showCondition={!pilotLayout && !studioLayout.loading} />}
          {showIdentifiers && panels.identifiers()}
          {showUnits && panels.units()}
          {active === "content" && panels.content()}
          {active === "attributes" && panels.attributes()}
          {active === "categories" && panels.categories()}
          {!quickStudioEnabled && draftActions}
        </form>
      )}
    </>
  );

  const commerceFallback = showCommerce && workspaceLayout &&
    !reachableStudioPath(findStudioComponent(workspaceLayout.nodes, componentIds.commerceChannels)) && (
      <Button size="sm" variant="outline" onClick={() => goToComponent(componentIds.commerceChannels, "sales-channels")}>
        {L("Verkaufskanäle öffnen", "Open sales channels")}
      </Button>
    );
  const body = (
    <>
      {studioBody}
      {loadingFullLayout ? (
        <Loading label={L("Artikellayout wird geladen …", "Loading article layout…")} />
      ) : retainNative ? (
        (showNative || visitedNativeArticleId === detail.id) &&
        <Activity mode={showNative ? "visible" : "hidden"}>{nativeBody}</Activity>
      ) : showNative && nativeBody}
    </>
  );

  if (full) {
    const section = active;
    const label = fullLayout ? studioNavigation.entryTitle ?? L("Artikeldetails", "Article details") :
      section === "master"
        ? L("Grunddaten und Kennungen", "Basic information and identifiers")
        : section === "identifiers"
          ? L("Kennungen", "Identifiers")
          : section === "units"
            ? L("Mengeneinheiten", "Units of measure")
            : section === "attributes"
              ? L("Attribute und Merkmale", "Attributes and characteristics")
              : section === "release"
                ? L("Freigaben", "Permissions")
                : section === "commercial"
                  ? L("Kaufmännische Angaben", "Commercial information")
                  : section === "internal"
                    ? L("Interne Informationen", "Internal information")
                    : section === "media"
                      ? L("Bilder und Medien", "Images and media")
                      : section === "documents"
                        ? L("Dokumente", "Documents")
                        : section === "content"
                      ? L("Beschreibungen und Texte", "Descriptions and text")
                      : tabs.find(({ id }) => id === section)?.label;
    const workspace = (
      <RecordWorkspace
        navigation={
          <>
            {(fullLayout || !fullStudioEnabled) && studioNavigation.rail}
            {showNative && <ArticleSections
              active={section}
              locale={locale}
              bundle={bundle}
              component={component}
              showSources={showSources} showCommerce={showCommerce}
              pricingSections={pricingSectionIds}
              onChange={(next, moveFocus) => {
                setTab({ articleId: detail.id, tab: next });
                if (moveFocus)
                  requestAnimationFrame(() => sectionHeading.current?.focus());
              }}
            />}
          </>
        }
      >
        <PageHead
          title={detail.name}
          headingProps={{ ref: heading, tabIndex: -1 }}
          description={
            <>
              {detail.sku} · <Badge tone={detail.master.lifecycle === "active" ? "success" : "neutral"}>{masterValueLabel(detail.master.lifecycle, locale)}</Badge>
            </>
          }
          actions={
            <>
              {navigation.action}
              {commerceFallback}
              {fullStudioEnabled && (
                <>
                  {editLayout}
                  {profileControls}
                  {!fullLayout && activeStudioLayout && !requiresNativeRepair && (!needsLegacyLink || reachableLink) && (
                    <Button type="button" variant="secondary" size="sm" disabled={priceDraftBusy} onClick={() => setNativeWorkspace(null)}>
                      {L("Artikellayout wiederherstellen", "Restore article layout")}
                    </Button>
                  )}
                </>
              )}
            </>
          }
        />
        {feedback}
        <Panel
          title={label}
          headingId={`${id}-section`}
          headingProps={{ ref: sectionHeading, tabIndex: -1 }}
        >
          {requiredFieldAction}
          {body}
        </Panel>
      </RecordWorkspace>
    );
    return <ArticlePricingWorkspace key={detail.id} article={detail}>{workspace}</ArticlePricingWorkspace>;
  }

  if (quickStudioEnabled) {
    const missingQuickPrice = quickLayout && (
      (pricingAccess?.sales === true && !reachableStudioPath(findStudioComponent(quickLayout.nodes, componentIds.pricingOverview))) ||
      (canReadPurchase && !reachableStudioPath(findStudioComponent(quickLayout.nodes, componentIds.supplierSources)))
    );
    const canRestoreLayout = !quickLayout && activeStudioLayout && !requiresNativeRepair &&
      !nativeOnlyQuickDraft && !sectionFromLink && !safetyOrderLineId;
    const showLayoutOptions = editLayout || studioLayout.data?.profile || missingQuickPrice ||
      quickLayout || canRestoreLayout;
    return (
      <div className={`${styles.stack} ${styles.compactQuick}`}>
        {feedback}
        <div className={workspaceStyles.detailActionRow} role="group" aria-label={L("Artikelaktionen", "Article actions")}>
          <Toolbar
            className={styles.embeddedToolbar}
            actions={
              <>
                {navigation?.action}
                {showLayoutOptions && (
                  <Disclosure
                    density="compact"
                    data-article-layout-options=""
                    title={L("Layoutoptionen", "Layout options")}
                  >
                    <Toolbar
                      className={styles.embeddedToolbar}
                      search={profileControls}
                      actions={
                        <>
                          {editLayout}
                          {missingQuickPrice && <Button type="button" size="sm" variant="outline" disabled={pricingDraftControls?.busy} onClick={() => {
                            setNativeWorkspace(detail.id);
                            setTab({ articleId: detail.id, tab: "pricing-overview" });
                          }}>{L("Standardpreise öffnen", "Open standard prices")}</Button>}
                          {quickLayout ? (
                            <Button type="button" variant="outline" size="sm" disabled={pricingDraftControls?.busy} onClick={() => setNativeWorkspace(detail.id)}>
                              {L("Standardbereiche öffnen", "Open standard sections")}
                            </Button>
                          ) : canRestoreLayout && (
                            <Button type="button" variant="outline" size="sm" disabled={pricingDraftControls?.busy} onClick={() => setNativeWorkspace(null)}>
                              {L("Zum Schnellbearbeitungslayout", "Return to quick edit layout")}
                            </Button>
                          )}
                        </>
                      }
                    />
                  </Disclosure>
                )}
              </>
            }
          />
          {write && <form onSubmit={(event) => void save(event, detail.id)} noValidate>{draftActions}</form>}
        </div>
        {requiredFieldAction}
        {commerceFallback}
        {studioBody}
        {studioLayout.loading && !activeStudioLayout ? (
          <Loading label={L("Schnellbearbeitungslayout wird geladen …", "Loading quick edit layout…")} />
        ) : (
          <Activity mode={quickLayout ? "hidden" : "visible"}>
            <RecordTabs
              tabs={visibleTabs}
              active={active}
              onChange={(next) => setTab({ articleId: detail.id, tab: next })}
              label={L("Artikelbereiche", "Article sections")}
            >
              {nativeBody}
            </RecordTabs>
          </Activity>
        )}
      </div>
    );
  }

  return (
    <>
      {feedback}
      <ResizableRecordPane
        title={
          <div className={styles.quickIdentity}>
            <h2 className={styles.title}>
              <span className={styles.titleName}>{detail.name}</span>{" "}
              <small className={styles.titleSku}>{detail.sku}</small>{" "}
              <Badge tone={detail.master.lifecycle === "active" ? "success" : "neutral"}>{masterValueLabel(detail.master.lifecycle, locale)}</Badge>
            </h2>
            {navigation?.action}
          </div>
        }
        label={L("Höhe der Schnelldetails ändern", "Resize quick details")}
      >
        <RecordTabs
          tabs={visibleTabs}
          active={active}
          onChange={(next) => setTab({ articleId: detail.id, tab: next })}
          label={L("Artikelbereiche", "Article sections")}
        >
          {body}
          </RecordTabs>
      </ResizableRecordPane>
    </>
  );
}
