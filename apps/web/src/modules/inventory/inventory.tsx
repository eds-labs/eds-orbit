"use client";

import { unitLabelForCode } from "./unit-label";
import { ErpPageStar, useErpExplicitOpen } from "@/platform/erp/workspace";
import { isStockOperation, stockOperationTargets } from "../../../../../packages/module-contracts/src/erp-navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, Plus } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { priceMoney, type ChannelPriceProfile, type PriceListing } from "@/platform/commerce/price-view";
import { CommerceAssignmentDialog, useCommerceCatalog } from "@/platform/commerce/article-channels";
import {
  Alert,
  Button,
  Empty,
  Field,
  FieldHint,
  FieldLabel,
  Input,
  Loading,
  Select,
  Status,
} from "@/components/ui/primitives";
import { api, ApiError, useMutation, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  trimInventoryCode,
  isInventoryCode,
  isInventoryManufacturerPartNumber,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import { contentLanguageOptions } from "@/platform/project-settings/project-configuration";
import { contentSummaryFields, contentSummaryLabel } from "./content-draft";
import { PageHead } from "@/platform/ui/collection";
import { Section, Toolbar } from "@/platform/ui/layout-patterns";
import { useShell } from "@/platform/shell/shell-context";
import {
  StudioTableCell,
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import { articleListTable } from "../../../../../packages/studio/src/table-references.ts";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import { studioViewHref } from "@/platform/studio/paths";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table.ts";
import { articleFilterRegions, articleTableDefaults } from "./article-table-layout";
import {
  ConfigurableTable,
  RecordWorkspace,
  type TableColumn,
  type TableView,
} from "@/platform/ui/record-workspace";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";
import { quickArticleStudioViewKey } from "../../../../../packages/studio/src/inventory-quick.ts";
import { useInventoryAccess } from "./access";
import { ArticleGroupFilters } from "./article-group-filters";
import { Disclosure } from "@/components/ui/disclosure";
import { DisclosureTabs } from "@/components/ui/disclosure-tabs";
import { articlePriceColumns, type ArticlePriceColumn } from "../../../../../packages/schemas/src/inventory-table-pricing.ts";
import {
  ArticlePriceCell,
  ArticlePriceComparisonControls,
  ArticlePriceContextControls,
  articlePriceContextIds,
  articleTablePriceContext,
  changeArticleTablePriceContext,
  compareArticlePagePrices,
  defaultPagePriceComparison,
  type PagePriceComparison,
} from "./article-table-pricing";
import {
  articleColumns,
  articleListPath,
  articlePath,
  articlePreferencePath,
  inventoryPath,
  lookupArticle,
  patchArticle,
  unitCatalogPath,
  type ArticleCategory,
  type ArticleColumn,
  type ArticleDetail,
  type ArticleList,
  type ArticleRow,
  type UnitCatalog,
} from "./api";
import { InventoryMediaFilter, MainArticleImage } from "./media-list";
import { BundleListFilters, bundleListColumns } from "./bundle-list";
import { useBundleDraft } from "./bundle-draft";
import { relationPath, useRelationDraft } from "./relation-draft";
import { locationLabel, stockPositionLocationLabel, warehousesPath, type WarehouseCatalog } from "./warehouse-api";
import { ArticleDetails } from "./article-details";
import { useArticleBookingTransition } from "./article-booking";
import type { VariantChildDraftState } from "./variant-master-form";
import { masterValueLabel } from "./article-master-api";
import { safetyPath, useSafetyDraft } from "./safety-draft";
import { ArticleMakerPicker } from "./article-maker-fields";
import { ArticleClassificationFilter } from "./classification-filter";
import { ArticleAttributeFilter } from "./article-attribute-filter";
import { ArticleMasterFilter, articleMasterListColumns } from "./article-master-list";
import { CategoryAttributesDialog } from "./category-attributes-dialog";
import { TagChips } from "./classification-chips";
import { useInventoryArticleDraft } from "./article-drafts";
import {
  articleHref,
  articleVisit,
  inventoryHref,
  clearArticleVisit,
  rememberArticleVisit,
  initialArticleList,
  readArticleList,
  rememberArticleList,
  type ListContext,
} from "./article-navigation";
import {
  InventoryRequestError,
  restrictedInventoryError,
} from "./inventory-request-error";
import {
  defaultArticleView,
  useArticleListPreference,
} from "./article-list-preference";
import { CategoryNavigation, type CategoryAction } from "./category-navigation";
import { CategoryAssignmentDialog } from "./category-assignment-dialog";
import { CategoryDialog, CreateArticleDialog } from "./setup-dialogs";
import { UnitCatalogDialog } from "./unit-catalog-dialog";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./inventory.module.css";

const additionalArticleColumns = [
  "customsSystem",
  "releasedAt",
  "successor",
  "imageCount",
  "documentCount",
  "hasExpiredDocuments",
  "missingAlt",
  "hasUnreleasedDocuments",
  "netWeightGrams",
  "shippingWeightGrams",
  "lengthMm",
  "widthMm",
  "heightMm",
  "volumeMm3",
] as const;
type ArticleDisplayColumn = ArticleColumn | (typeof additionalArticleColumns)[number] | ArticlePriceColumn | "channelPrice";

const articleColumnIds = new Set<string>(articleColumns);
const articleDisplayColumnIds = new Set<string>([...articleColumns, ...additionalArticleColumns, ...articlePriceColumns, "channelPrice"]);

function isArticleSort(id: string): id is ArticleColumn {
  return articleColumnIds.has(id);
}

function isArticleDisplayColumn(id: string): id is ArticleDisplayColumn {
  return articleDisplayColumnIds.has(id);
}

const articleFilterGroups = ["identity", "taxonomy", "attributes", "master", "bundle", "content", "media"] as const;
const pageSize = 25;
const categoryDragType = "application/x-orbit-inventory-article";
type AssignmentArticle = Pick<ArticleRow, "id" | "version">;
const noCategories: ArticleCategory[] = [];
const noLocations: string[] = [];

export function InventoryView() {
  const { project, identity, locale } = useWorkspace();
  const { write, settings } = useInventoryAccess();
  const scopeKey = `${project.workspaceId}:${project.id}:${identity.user.id}`;
  return (
    <ArticleWorkspace
      key={scopeKey}
      scopeKey={scopeKey}
      projectId={project.id}
      base={inventoryPath(project.id)}
      locale={locale}
      write={write}
      settings={settings}
    />
  );
}

function UnsplitArticleWorkspace({ master, detail }: { master: ReactNode; detail: ReactNode }) {
  return <>{master}{detail}</>;
}

function ArticleWorkspace({
  base,
  projectId,
  scopeKey,
  locale,
  write,
  settings,
}: {
  base: string;
  projectId: string;
  scopeKey: string;
  locale: Locale;
  write: boolean;
  settings: boolean;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const params = useSearchParams();
  const safetyOrderLineId = params.get("safetyOrderLineId");
  const stockOverview = params.get("view") === "stock";
  const operationParam = params.get("stockOperation");
  const stockOperation = stockOverview && isStockOperation(operationParam) ? operationParam : null;
  const categoryOverview = params.get("view") === "categories";
  const compactList = !stockOverview && !categoryOverview;
  const canonical = params.has("erpView");
  const explicitOpen = useErpExplicitOpen();
  const visit = articleVisit(scopeKey);
  const fromEditor = Boolean(
    !explicitOpen && visit && (!canonical || visit.listSearch === `?${params}`),
  );
  useEffect(() => {
    if (explicitOpen) clearArticleVisit(scopeKey);
  }, [explicitOpen, scopeKey]);
  const commerceCatalog = useCommerceCatalog();
  const commercePriceBase = `/projects/${encodeURIComponent(projectId)}/commerce/pricing`;
  const priceProfiles = useResource<{ items: ChannelPriceProfile[] }>(
    commerceCatalog.enabled && commerceCatalog.pricingEnabled ? `${commercePriceBase}/profiles` : null,
  );
  const [channelPriceProfileId, setChannelPriceProfileId] = useState("");
  const priceProfilesActive = priceProfiles.data?.items.filter(({ enabled }) => enabled) ?? [];
  const channelPriceProfile = priceProfilesActive.find(({ id }) => id === channelPriceProfileId);

  const [commerceAssignOpen, setCommerceAssignOpen] = useState(false);
  const { project, identity } = useWorkspace();
  const { features } = useShell();
  const quickEnabled = features?.studioQuickEdit === true;
  const WorkspacePanes = quickEnabled ? MasterDetailWorkspace : UnsplitArticleWorkspace;
  const quickScope = {
    workspaceId: project.workspaceId,
    projectId,
    userId: identity.user.id,
    viewKey: quickArticleStudioViewKey,
  };
  const studioEnabled = features?.studioTables === true;
  const studio = useStudioTable(projectId, articleListTable.id, studioEnabled);
  const studioActive = studioEnabled && Boolean(studio.layout && studio.definition);
  const studioLayout = studioActive ? studio.layout : undefined;
  const legacyView = useArticleListPreference(scopeKey, articlePreferencePath(base), !studioActive && studio.ready);
  const returnTo = inventoryHref(projectId) + (params.size ? `?${params}` : "");
  const contentLanguage = useId();
  const [context, setContext] = useState(() => {
    const remembered =
      canonical && !fromEditor ? initialArticleList : readArticleList(scopeKey);
    if (quickEnabled && fromEditor) return remembered;
    const manufacturerId = params.get("manufacturerId");
    const brandId = params.get("brandId");
    const itemGroupId = params.get("itemGroupId");
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    const tagIds = [
      ...new Set(
        (params.get("tagIds") ?? "")
          .split(",")
          .filter((id) => uuid.test(id))
          .map((id) => id.toLowerCase()),
      ),
    ].slice(0, 100);
    const warehouseId = params.get("warehouseId");
    const locationId = params.get("locationId");
    const requested = {
      warehouseId: warehouseId && uuid.test(warehouseId) ? warehouseId : undefined,
      locationId: locationId && uuid.test(locationId) ? locationId : undefined,
      itemGroupId:
        itemGroupId && uuid.test(itemGroupId)
          ? itemGroupId.toLowerCase()
          : undefined,
      tagIds: tagIds.length ? tagIds : undefined,
      manufacturerId:
        manufacturerId && uuid.test(manufacturerId)
          ? manufacturerId
          : undefined,
      brandId: brandId && uuid.test(brandId) ? brandId : undefined,
    };
    return requested.manufacturerId ||
      requested.brandId ||
      requested.itemGroupId ||
      requested.tagIds ||
      requested.warehouseId ||
      requested.locationId
      ? {
          ...remembered,
          ...requested,
          q: "",
          mpn: undefined,
          withoutItemGroup: false,
          withoutTags: false,
          category: "all",
          location: "",
          page: 1,
          selectedId: null,
        }
      : remembered;
  });
  const [mpnInput, setMpnInput] = useState(context.mpn ?? "");
  const [search, setSearch] = useState(context.q);
  const explicitSearch = useRef<string | null>(null);
  const searchEdited = useRef(false);
  const [notice, setNotice] = useState<
    "missing" | "created" | "category" | null
  >(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [unitCatalogOpen, setUnitCatalogOpen] = useState(false);
  const [attributeRevision, setAttributeRevision] = useState(0);
  const unitCatalog = useInventoryQuery<UnitCatalog>(unitCatalogPath(base));
  const [lookupTarget, setLookupTarget] = useState("");
  const [matched, setMatched] = useState<ArticleDetail | null>(null);
  const lookup = useMutation();
  const [categoryDialog, setCategoryDialog] = useState<{
    category: ArticleCategory | null;
    action?: CategoryAction;
  } | null>(null);
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [assignedCategory, setAssignedCategory] = useState<{
    name: string;
    already: boolean;
  } | null>(null);
  const assignment = useMutation();
  const draggedArticle = useRef<AssignmentArticle | null>(null);
  const selectedAtCreation = useRef<string | null>(null);
  const createdDetail = useRef<ArticleDetail | null>(null);
  const searchId = useId();
  const locationId = useId();
  const warehouseId = useId();
  const warehouseLocationId = useId();
  const taxonomyFilterId = useId();
  const listHeading = useRef<HTMLHeadingElement>(null);
  const listSection = useRef<HTMLElement>(null);
  const returning = useRef(fromEditor ? visit : undefined);
  const quickDetails = useRef<HTMLElement>(null);
  const firstTableDefaults = useRef(true);
  const [appliedTableDefaults, setAppliedTableDefaults] = useState("");
  const firstTableContext = useRef(
    fromEditor || ["manufacturerId", "brandId", "itemGroupId", "tagIds", "warehouseId", "locationId"].some((key) => params.has(key)),
  );
  const tableDefaults = useMemo(
    () => studioLayout ? articleTableDefaults(studioTableFilterValues(studioLayout)) : null,
    [studioLayout],
  );
  const articleTableQueryKey = studioLayout ? JSON.stringify([
    studio.preferences.activeId,
    studio.published,
    studio.profile,
    studioLayout.filters
      .filter(({ id }) => !articlePriceContextIds.some((key) => key === id))
      .map(({ id, value }) => [id, value]),
  ]) : "";
  const tableDefaultsPending = Boolean(studioLayout && appliedTableDefaults !== articleTableQueryKey);
  useEffect(() => {
    if (!studio.ready || !tableDefaultsPending || !tableDefaults) return;
    if (!firstTableDefaults.current || !firstTableContext.current) {
      const q = firstTableDefaults.current && searchEdited.current
        ? trimInventoryCode(search)
        : tableDefaults.q;
      explicitSearch.current = null;
      selectedAtCreation.current = null;
      setSearch(q);
      setMpnInput(tableDefaults.mpn ?? "");
      setContext((previous) => ({
        ...tableDefaults,
        location: previous.warehouseId || previous.locationId ? "" : tableDefaults.location,
        warehouseId: previous.warehouseId,
        locationId: previous.locationId,
        q,
        selectedId: previous.selectedId,
      }));
    }
    firstTableDefaults.current = false;
    setAppliedTableDefaults(articleTableQueryKey);
  }, [studio.ready, articleTableQueryKey, tableDefaults, tableDefaultsPending, search]);

  const studioColumnsById = useMemo(
    () => new Map(studio.columns.map((column) => [column.id, column])),
    [studio.columns],
  );
  const configuredById = useMemo(
    () => new Map(studioLayout?.columns.map((column) => [column.id, column])),
    [studioLayout],
  );
  const studioSortableIds = (studio.definition?.sorts ?? [])
    .map(({ id }) => id)
    .filter((id): id is ArticleColumn => isArticleSort(id) && configuredById.get(id)?.sortable !== false);
  const studioSort = studioLayout?.sorting[0];
  const effectiveSort =
    studioLayout
      ? studioSort && isArticleSort(studioSort.id) && studioSortableIds.includes(studioSort.id)
        ? { id: studioSort.id, direction: studioSort.direction }
        : defaultArticleView.sort
      : legacyView.view.sort;
  const effectiveColumns = studioLayout
    ? studio.columns.filter((column): column is typeof column & { id: ArticleDisplayColumn } =>
        isArticleDisplayColumn(column.id) && (column.id !== "channelPrice" || Boolean(channelPriceProfile)))
    : channelPriceProfile
      ? [...legacyView.view.columns, { id: "channelPrice" as const, visible: true, width: articleListTable.columns.find(({ id }) => id === "channelPrice")!.defaultWidth }] : legacyView.view.columns;
  const effectiveView: TableView<ArticleDisplayColumn> = {
    columns: effectiveColumns,
    sort: effectiveSort,
  };
  const preference = legacyView;
  const selectedId = context.selectedId;
  const contentLanguages = contentLanguageOptions(project, locale);
  const selectedContentLocale = contentLanguages.find(({ value }) => value === context.contentFilters?.contentLocale)?.value;
  const priceColumns = articlePriceColumns.filter((id) =>
    studioColumnsById.has(id) && studio.definition?.columns.some((column) => column.id === id),
  );
  const priceContext = articleTablePriceContext(studioLayout);
  const comparisonScope = JSON.stringify([studio.profile?.profileId, studio.profile?.profileRevision, studio.preferences.activeId]);
  const [comparisonState, setComparison] = useState<{ scope: string; value: PagePriceComparison }>();
  const comparison = comparisonState?.scope === comparisonScope
    ? comparisonState.value : defaultPagePriceComparison;
  const listPath =
    !studio.ready || tableDefaultsPending ||
    (!studioActive && preference.status === "loading")
      ? null
      : articleListPath(base, {
          q: context.q,
          category: context.category,
          descendants: context.descendants,
          location: context.location,
          warehouseId: context.warehouseId,
          locationId: context.locationId,
          manufacturerId: context.manufacturerId,
          brandId: context.brandId,
          mpn: context.mpn,
          itemGroupId: context.itemGroupId,
          tagIds: context.tagIds,
          withoutItemGroup: context.withoutItemGroup,
          withoutTags: context.withoutTags,
          attributeFilters: context.attributeFilters,
          masterFilters: context.masterFilters,
          bundleFilters: {
            ...context.bundleFilters,
            bundleMissingComponents: context.location ? context.bundleFilters?.bundleMissingComponents : undefined,
          },
          contentFilters: { ...context.contentFilters, contentLocale: selectedContentLocale },
          mediaFilters: context.mediaFilters,
          includeQuality: effectiveColumns.some(({ id, visible }) => visible && id === "attributeQuality"),
          pricingColumns: priceColumns,
          ...priceContext,
          page: context.page,
          pageSize,
          sort: effectiveSort.id,
          direction: effectiveSort.direction,
        });
  const list = useInventoryQuery<ArticleList>(listPath);
  const pageArticleIds = list.data?.items.map(({ id }) => id) ?? [];
  const channelPriceList = useResource<{ items: PriceListing[] }>(channelPriceProfile && pageArticleIds.length
    ? `${commercePriceBase}/listings?profileId=${channelPriceProfile.id}&limit=100&articleIds=${pageArticleIds.join(",")}`
    : null);
  const channelPrices = channelPriceList.data?.items ?? [];

  const detail = useInventoryQuery<ArticleDetail>(
    selectedId && !restrictedInventoryError(list.error)
      ? articlePath(base, selectedId)
      : null,
  );
  const article =
    (detail.data?.id === selectedId ? detail.data : null) ??
    (detail.loading && createdDetail.current?.id === selectedId
      ? createdDetail.current
      : null);
  const categories = list.last?.categories ?? noCategories;
  const locations = list.last?.locations ?? noLocations;
  const warehouseCatalog = useInventoryQuery<WarehouseCatalog>(
    stockOverview || context.warehouseId || context.locationId ||
      locations.some((location) => location.startsWith("bin:"))
      ? warehousesPath(base) : null,
  ).data;
  const legacyLocationLabel = (location: string) =>
    stockPositionLocationLabel({ location, locationId: location.startsWith("bin:") ? location.slice(4) : null }, warehouseCatalog);
  const lastResult = useRef<ArticleList | null>(null);

  function onChanged(confirmed?: ArticleDetail) {
    list.refresh();
    if (!confirmed || confirmed.id === selectedId) detail.refresh(confirmed);
  }
  const draft = useInventoryArticleDraft(article, {
    scopeKey,
    articleId: selectedId,
    base,
    onSaved: onChanged,
    onWritten: (previous, next) => {
      relationDraft.advanceRevision(previous, next);
      safetyDraft.advanceRevision(previous, next);
    },
  });
  const relationDraft = useRelationDraft({
    scopeKey,
    path: selectedId ? relationPath(base, "articles", selectedId) : null,
    locale,
    write: write && !detail.error && !list.error,
    onChanged: (previous, next) => {
      draft.advanceRelatedRevision(previous, next);
      safetyDraft.advanceRevision(previous, next);
      onChanged();
    },
  });
  const safetyDraft = useSafetyDraft({
    scopeKey, write: write && !detail.error && !list.error,
    path: selectedId ? safetyPath(base, selectedId) : null,
    onChanged: (previous, next) => {
      draft.advanceRelatedRevision(previous, next);
      relationDraft.advanceRevision(previous, next);
      onChanged();
    },
  });
  const bundleDraft = useBundleDraft({
    articleId: selectedId,
    bundle: article?.master.articleType === "bundle",
    scopeKey,
    base,
    location: context.location,
    locale,
    write: write && !detail.error && !list.error,
    onChanged,
  });
  const [privateVariant, setPrivateVariant] = useState<{ articleId: string; state: VariantChildDraftState } | null>(null);
  const [privateStock, setPrivateStock] = useState<{ articleId: string; state: VariantChildDraftState } | null>(null);
  const [privateReset, setPrivateReset] = useState(0);
  const [privatePrice, setPrivatePrice] = useState<{ articleId: string; state: VariantChildDraftState } | null>(null);
  const [privatePurchasePrice, setPrivatePurchasePrice] = useState<{ articleId: string; state: VariantChildDraftState } | null>(null);
  const onPriceState = useCallback((state: VariantChildDraftState) => {
    if (selectedId) setPrivatePrice({ articleId: selectedId, state });
  }, [selectedId]);
  const onPurchasePriceState = useCallback((state: VariantChildDraftState) => {
    if (selectedId) setPrivatePurchasePrice({ articleId: selectedId, state });
  }, [selectedId]);
  const onVariantState = useCallback((state: VariantChildDraftState) => {
    if (selectedId) setPrivateVariant({ articleId: selectedId, state });
  }, [selectedId]);
  const onStockState = useCallback((state: VariantChildDraftState) => {
    if (selectedId) setPrivateStock({ articleId: selectedId, state });
  }, [selectedId]);
  const booking = useArticleBookingTransition(scopeKey, quickEnabled ? selectedId : null);
  const variant = quickEnabled && privateVariant?.articleId === selectedId ? privateVariant?.state : undefined;
  const stock = quickEnabled && privateStock?.articleId === selectedId ? privateStock?.state : undefined;
  const price = privatePrice?.articleId === selectedId ? privatePrice?.state : undefined;
  const purchasePrice = privatePurchasePrice?.articleId === selectedId ? privatePurchasePrice?.state : undefined;
  const priceDirty = Boolean(price?.dirty || purchasePrice?.dirty);
  const priceSaving = Boolean(price?.saving || purchasePrice?.saving);
  const privateDirty = Boolean(variant?.dirty || stock?.dirty || booking.dirty || priceDirty);
  const privateSaving = Boolean(variant?.saving || stock?.saving || booking.saving || priceSaving);
  const dirty = draft.dirty || bundleDraft.dirty || relationDraft.dirty || safetyDraft.dirty || privateDirty;
  const saving = draft.saving || bundleDraft.saving || relationDraft.saving || safetyDraft.saving || privateSaving;
  const selectedArticlePath = article ? articleHref(projectId, article.id) : undefined;
  const articleSearch = new URLSearchParams({
    ...(safetyOrderLineId && { safetyOrderLineId }),
    ...(stockOperation && { stockOperation }),
  });
  const selectedArticleHref = selectedArticlePath && articleSearch.size
    ? `${selectedArticlePath}?${articleSearch}`
    : selectedArticlePath;
  const transition = useRecordTransition({
    dirty,
    saving,
    save: async () =>
      (!draft.dirty || await draft.save()) &&
      (!bundleDraft.dirty || await bundleDraft.save()) &&
      (!relationDraft.dirty || await relationDraft.save()) &&
      (!safetyDraft.dirty || await safetyDraft.save()),
    discard: () => {
      draft.discard();
      bundleDraft.discard();
      relationDraft.discard();
      safetyDraft.discard();
      if (privateDirty) {
        booking.discard();
        setPrivateVariant(null);
        setPrivateStock(null);
        setPrivatePrice(null);
        setPrivatePurchasePrice(null);
        setPrivateReset((current) => current + 1);
      }
    },
    saveBlockReason: privateDirty
      ? L("Speichere die Änderungen in ihrem Fachbereich oder verwirf den Entwurf.",
          "Save the changes in their own section or discard the draft.")
      : quickEnabled && (!write || restrictedInventoryError(detail.error) || restrictedInventoryError(list.error))
        ? L("Der Artikel kann derzeit nicht gespeichert werden.", "This article cannot currently be saved.")
        : undefined,
    preserveDraftOnPath: privateDirty || privateSaving ? undefined : selectedArticlePath,
    preserveDraftOnAuxiliaryPath: quickEnabled && article && !privateDirty && !privateSaving
      ? studioViewHref(projectId, quickArticleStudioViewKey)
      : undefined,
    locale,
  });

  useEffect(() => {
    rememberArticleList(scopeKey, context);
  }, [scopeKey, context]);

  useEffect(() => {
    const result = list.fresh;
    if (!result || lastResult.current === result) return;
    const maxPage = Math.max(1, Math.ceil(result.total / result.pageSize));
    if (context.page > maxPage) {
      lastResult.current = result;
      setContext((previous) => ({ ...previous, page: maxPage }));
      return;
    }
    if (dirty || saving) return;
    lastResult.current = result;
    if (!selectedId) return;
    if (result.items.some(({ id }) => id === selectedId)) {
      selectedAtCreation.current = null;
      return;
    }
    if (selectedAtCreation.current === selectedId) return;
    setContext((previous) => ({ ...previous, selectedId: null }));
    setNotice("missing");
    listHeading.current?.focus({ preventScroll: true });
  }, [list.fresh, context.page, selectedId, dirty, saving]);

  useEffect(() => {
    const visit = returning.current;
    const result = list.fresh;
    if (!visit || (!result && !list.error)) return;
    if (
      result &&
      context.page > Math.max(1, Math.ceil(result.total / result.pageSize))
    )
      return;
    const frame = requestAnimationFrame(() => {
      returning.current = undefined;
      clearArticleVisit(scopeKey);
      if (visit.scroll) window.scrollTo(visit.scroll.left, visit.scroll.top);
      const opener = listSection.current?.querySelector<HTMLButtonElement>(
        `button[data-record-row-id="${CSS.escape(visit.articleId)}"]`,
      );
      if (!opener) {
        setNotice("missing");
        listHeading.current?.focus();
        return;
      }
      opener.focus({ preventScroll: true });
      opener.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [context.page, list.error, list.fresh, scopeKey]);

  useEffect(() => {
    // Search as the user types while the detail pane is clean. A dirty draft
    // uses the explicit search action so the dialog never interrupts typing.
    const q = trimInventoryCode(search);
    if (
      q === context.q ||
      q === explicitSearch.current ||
      dirty ||
      saving ||
      createOpen
    )
      return;
    const timer = window.setTimeout(() => {
      selectedAtCreation.current = null;
      setNotice(null);
      setContext((previous) => ({ ...previous, q, page: 1 }));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, context.q, dirty, saving, createOpen]);

  function changeFilters(
    change: Partial<
      Pick<
        ListContext,
        | "q"
        | "category"
        | "descendants"
        | "location"
        | "warehouseId"
        | "locationId"
        | "page"
        | "manufacturerId"
        | "brandId"
        | "mpn"
        | "itemGroupId"
        | "tagIds"
        | "withoutItemGroup"
        | "withoutTags"
        | "attributeFilters"
        | "masterFilters"
        | "bundleFilters"
        | "contentFilters"
        | "mediaFilters"
      >
    >,
  ) {
    transition.run(() => {
      selectedAtCreation.current = null;
      setNotice(null);
      setContext((previous) => ({ ...previous, page: 1, ...change }));
    });
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = trimInventoryCode(search);
    if (q !== context.q) changeFilters({ q });
  }

  async function findExactCode() {
    const code = trimInventoryCode(search);
    if (!isInventoryCode(code) || lookup.pending) return;
    setLookupTarget(code);
    setMatched(null);
    const detail = await lookup.run(async () => {
      try {
        return await lookupArticle(base, code);
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === "INVENTORY_LOOKUP_AMBIGUOUS")
            throw new Error(
              L(
                "Die Kennung passt zu mehreren Artikeln. Wähle den Artikel in der Liste oder prüfe die Altdaten.",
                "The code matches multiple items. Select the item in the list or review its legacy identifiers.",
              ),
            );
          if (error.status === 404)
            throw new Error(
              L(
                "Für diese Kennung wurde kein Artikel gefunden.",
                "No item was found for this code.",
              ),
            );
        }
        throw error;
      }
    });
    if (detail) setMatched(detail);
  }

  function changeView(next: TableView<ArticleDisplayColumn>) {
    if (!isArticleSort(next.sort.id)) return;
    if (studioLayout) {
      if (!studioSortableIds.includes(next.sort.id)) return;
      transition.run(() => {
        selectedAtCreation.current = null;
        setNotice(null);
        setContext((previous) => ({ ...previous, page: 1 }));
        void studio.setSort([next.sort]).catch(() => undefined);
      });
      return;
    }
    const legacyNext: TableView<ArticleColumn> = {
      sort: { ...next.sort, id: next.sort.id },
      columns: next.columns.filter((column): column is typeof column & { id: ArticleColumn } =>
        isArticleSort(column.id)),
    };
    const sortChanged =
      next.sort.id !== preference.view.sort.id ||
      next.sort.direction !== preference.view.sort.direction;
    if (!sortChanged) {
      preference.update(legacyNext);
      return;
    }
    transition.run(() => {
      selectedAtCreation.current = null;
      setNotice(null);
      setContext((previous) => ({ ...previous, page: 1 }));
      preference.update(legacyNext);
    });
  }

  function selectArticle(row: ArticleRow) {
    if (row.id === selectedId) return;
    transition.run(() => {
      selectedAtCreation.current = null;
      createdDetail.current = null;
      setNotice(null);
      setContext((previous) => ({ ...previous, selectedId: row.id }));
    });
  }

  function selectCategory(category: string) {
    if (category !== context.category) changeFilters({ category });
  }

  async function assignCategory(target: AssignmentArticle, categoryId: string) {
    if (!write || assignment.pending) return;
    setAssignedCategory(null);
    const category = categories.find(({ id }) => id === categoryId);
    const result = await assignment.run(async () => {
      if (!category?.effectiveActive)
        throw new Error(
          L("Diese Kategorie ist inaktiv.", "This category is inactive."),
        );
      try {
        const current = await api<ArticleDetail>(articlePath(base, target.id));
        if (current.categoryIds.includes(categoryId))
          return { detail: current, name: category.name, already: true };
        if (current.version !== target.version)
          throw new ApiError("ARTICLE_VERSION_CONFLICT", 409);
        const updated = await patchArticle(base, current.id, {
          version: current.version,
          categoryIds: [...current.categoryIds, categoryId],
        });
        return { detail: updated, name: category.name, already: false };
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.code === "ARTICLE_VERSION_CONFLICT"
        ) {
          list.refresh();
          if (target.id === selectedId) detail.refresh();
          throw new Error(
            L(
              "Der Artikel wurde inzwischen geändert. Prüfe die aktualisierten Daten und versuche es erneut.",
              "The item changed in the meantime. Review the refreshed data and try again.",
            ),
          );
        }
        if (
          error instanceof ApiError &&
          error.code === "ARTICLE_CATEGORY_INACTIVE"
        ) {
          list.refresh();
          throw new Error(
            L("Diese Kategorie ist inaktiv.", "This category is inactive."),
          );
        }
        throw new Error(
          L(
            "Der Artikel konnte der Kategorie nicht zugeordnet werden.",
            "The item could not be assigned to the category.",
          ),
        );
      }
    });
    if (result) {
      onChanged(result.detail);
      setAssignedCategory({ name: result.name, already: result.already });
      setAssignmentOpen(false);
    }
  }

  function startCategoryDrag(
    row: ArticleRow,
    event: DragEvent<HTMLTableRowElement>,
  ) {
    draggedArticle.current = { id: row.id, version: row.version };
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(categoryDragType, row.id);
  }

  function dropOnCategory(categoryId: string, event: DragEvent<HTMLElement>) {
    const target = draggedArticle.current;
    draggedArticle.current = null;
    if (target && event.dataTransfer.getData(categoryDragType) === target.id)
      void assignCategory(target, categoryId);
  }

  function onCreated(created: ArticleDetail) {
    setCreateOpen(false);
    selectedAtCreation.current = created.id;
    createdDetail.current = created;
    explicitSearch.current = null;
    setSearch(created.sku);
    setMpnInput("");
    setContext((current) => ({
      ...current,
      q: created.sku,
      page: 1,
      location: "",
      warehouseId: undefined,
      locationId: undefined,
      manufacturerId: undefined,
      brandId: undefined,
      mpn: undefined,
      itemGroupId: undefined,
      tagIds: undefined,
      withoutItemGroup: false,
      withoutTags: false,
      attributeFilters: undefined,
      masterFilters: undefined,
      bundleFilters: undefined,
      contentFilters: undefined,
      mediaFilters: undefined,
      category: "all",
      selectedId: created.id,
    }));
    setNotice("created");
    list.refresh();
  }

  const format = new Intl.NumberFormat(locale);
  const nativeColumns: TableColumn<ArticleRow, ArticleDisplayColumn>[] = [
    {
      id: "mainImage", label: L("Hauptbild", "Main image"),
      render: (row) => <MainArticleImage base={base} row={row} />,
    },
    { id: "sku", label: L("Artikelnummer", "SKU"), render: (row) => row.sku },
    {
      id: "name",
      label: L("Bezeichnung", "Name"),
      render: (row) => row.name,
      primary: true,
    },
    {
      id: "onHand",
      label: L("Bestand", "On hand"),
      render: (row) => row.master.articleType === "bundle" ? "—" : format.format(row.onHand),
      align: "end",
    },
    {
      id: "reserved",
      label: L("Reserviert", "Reserved"),
      render: (row) => row.master.articleType === "bundle" ? "—" : format.format(row.reserved),
      align: "end",
    },
    {
      id: "available",
      label: L("Verfügbar", "Available"),
      render: (row) => row.master.articleType === "bundle" ? "—" : format.format(row.available),
      align: "end",
    },
    ...([
      ["physicalOnHand", L("Physischer Bestand", "Physical stock")],
      ["inspectionOnHand", L("Prüfbestand", "Inspection stock")],
      ["blocked", L("Gesperrt", "Blocked")],
      ["publishable", L("Veröffentlichbar (lokal)", "Publishable (local)")],
    ] as const).map(([id, label]) => ({
      id,
      label,
      render: (row: ArticleRow) => row.master.articleType === "bundle" || row[id] === undefined
        ? "—"
        : format.format(row[id]),
      align: "end" as const,
    })),
    { id: "ean", label: "EAN/GTIN", render: (row) => row.ean ?? "—" },
    {
      id: "unit",
      label: L("Einheit", "Unit"),
      render: (row) => unitLabelForCode(row.unit, locale, unitCatalog.data?.items),
    },
    {
      id: "primaryCategoryName",
      label: L("Hauptkategorie", "Primary category"),
      render: (row) => row.primaryCategoryName ?? "—",
    },
    {
      id: "manufacturerName",
      label: L("Hersteller", "Manufacturer"),
      render: (row) => row.manufacturerName ?? "—",
    },
    {
      id: "brandName",
      label: L("Marke", "Brand"),
      render: (row) => row.brandName ?? "—",
    },
    {
      id: "manufacturerPartNumber",
      label: L("Herstellerartikelnummer", "Manufacturer part number"),
      render: (row) => row.manufacturerPartNumber ?? "—",
    },
    {
      id: "itemGroupNumber",
      label: L("Warengruppennummer", "Item group number"),
      render: (row) => row.itemGroup?.groupNumber ?? "—",
    },
    {
      id: "itemGroupName",
      label: L("Warengruppe", "Item group"),
      render: (row) =>
        row.itemGroup
          ? row.itemGroup.name +
            (!row.itemGroup.active ? L(" · Inaktiv", " · Inactive") : "")
          : "—",
    },
    {
      id: "tags",
      label: L("Tags", "Tags"),
      render: (row) => <TagChips tags={row.tags ?? []} locale={locale} />,
    },
    ...(channelPriceProfile ? [{
      id: "channelPrice" as const,
      label: L("Kanalpreis", "Channel price"),
      render: (row: ArticleRow) => {
        if (channelPriceList.loading) return "…";
        if (channelPriceList.error) return L("Nicht verfügbar", "Unavailable");
        const values = channelPrices.filter(({ articleId }) => articleId === row.id)
          .flatMap(({ prices }) => prices.flatMap(({ quote }) => quote?.status === "resolved"
            ? [priceMoney(quote.unitNet, quote.currency, locale)] : []));
        return [...new Set(values)].join(" · ") || "—";
      },
    }] : []),
    ...articleMasterListColumns(locale),
    ...bundleListColumns(locale),
    ...contentSummaryFields.map((id) => ({
      id,
      label: contentSummaryLabel(id, locale),
      render: (row: ArticleRow) => row.contentSummary === undefined
        ? "—"
        : row.contentSummary[id] ? L("Ja", "Yes") : L("Nein", "No"),
    })),
  ];
  const optionalValues = {
    customsSystem: (row: ArticleRow) => row.master.customsSystem,
    releasedAt: (row: ArticleRow) => row.master.releasedAt,
    successor: (row: ArticleRow) => row.master.successor
      ? `${row.master.successor.sku} · ${row.master.successor.name}`
      : null,
    imageCount: (row: ArticleRow) => row.mediaSummary?.imageCount,
    documentCount: (row: ArticleRow) => row.mediaSummary?.documentCount,
    hasExpiredDocuments: (row: ArticleRow) => row.mediaSummary?.hasExpiredDocuments,
    missingAlt: (row: ArticleRow) => row.mediaSummary?.missingAlt,
    hasUnreleasedDocuments: (row: ArticleRow) => row.mediaSummary?.hasUnreleasedDocuments,
    netWeightGrams: (row: ArticleRow) => row.logistics?.netWeightGrams,
    shippingWeightGrams: (row: ArticleRow) => row.logistics?.shippingWeightGrams,
    lengthMm: (row: ArticleRow) => row.logistics?.lengthMm,
    widthMm: (row: ArticleRow) => row.logistics?.widthMm,
    heightMm: (row: ArticleRow) => row.logistics?.heightMm,
    volumeMm3: (row: ArticleRow) => row.logistics?.volumeMm3,
  } satisfies Record<(typeof additionalArticleColumns)[number], (row: ArticleRow) => unknown>;
  const listedColumns = studioLayout ? nativeColumns.map((column) => {
    const id = column.id;
    const config = studioColumnsById.get(id);
    const label = config?.label ?? column.label;
    const metadata = studio.definition?.columns.find((entry) => entry.id === id);
    if (id === "mainImage" && (config?.format === "small" || config?.format === "medium")) {
      const size = config.format;
      return { ...column, label, render: (row: ArticleRow) => <MainArticleImage base={base} row={row} size={size} /> };
    }
    if ((id === "releaseDate" || id === "discontinueDate") && metadata &&
        (config?.format === "short" || config?.format === "long")) {
      return { ...column, label, render: (row: ArticleRow) => <StudioTableCell column={metadata} config={config} value={row.master[id]} locale={locale} /> };
    }
    return label !== column.label ? { ...column, label } : column;
  }) : nativeColumns;
  const columns = studioLayout ? [
    ...listedColumns,
    ...additionalArticleColumns.flatMap((id): TableColumn<ArticleRow, ArticleDisplayColumn>[] => {
      const column = studio.definition?.columns.find((entry) => entry.id === id);
      if (!column) return [];
      const config = studioColumnsById.get(id);
      return [{
        id,
        label: config?.label ?? column.label[locale],
        render: (row) => <StudioTableCell column={column} config={config} value={optionalValues[id](row)} locale={locale} />,
      }];
    }),
    ...articlePriceColumns.flatMap((id): TableColumn<ArticleRow, ArticleDisplayColumn>[] => {
      const column = studio.definition?.columns.find((entry) => entry.id === id);
      if (!column) return [];
      return [{
        id,
        label: studioColumnsById.get(id)?.label ?? column.label[locale],
        render: (row) => <ArticlePriceCell id={id} prices={row.prices} pricing={list.data?.pricing} locale={locale} />,
      }];
    }),
  ] : listedColumns;
  const pageItems = list.data?.items ?? [];
  const visibleItems = compareArticlePagePrices(pageItems, priceColumns, comparison);
  const localPriceOrder = comparison.column && comparison.order && priceColumns.includes(comparison.column)
    ? { id: comparison.column, direction: comparison.order }
    : undefined;
  const resultsLoading =
    list.loading ||
    !studio.ready ||
    tableDefaultsPending ||
    (!studioActive && preference.status === "loading");
  const total = list.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const pageFrom = total ? (context.page - 1) * pageSize + 1 : 0;
  const pageTo = Math.min(total, context.page * pageSize);
  const unavailable = restrictedInventoryError(list.error);
  const canAssign =
    write && !unavailable && !restrictedInventoryError(detail.error);
  const canDrag =
    canAssign && !dirty && !saving && !assignment.pending;
  const categoryNavigation = (
    <CategoryNavigation
      categories={categories}
      counts={list.data?.counts}
      selected={context.category}
      descendants={context.descendants}
      locale={locale}
      write={write && !unavailable}
      onSelect={selectCategory}
      onDescendants={(descendants) => {
        if (
          context.category === "all" ||
          context.category === "uncategorized"
        ) {
          setContext((previous) => ({ ...previous, descendants }));
        } else changeFilters({ descendants });
      }}
      onCreate={() => setCategoryDialog({ category: null })}
      onEdit={(category) => setCategoryDialog({ category })}
      onCategoryAction={(action, category) =>
        setCategoryDialog({ category, action })
      }
      categoryDragType={canDrag ? categoryDragType : undefined}
      onCategoryDrop={canDrag ? dropOnCategory : undefined}
    />
  );

  function renderArticleFilters(group: (typeof articleFilterGroups)[number], shown: boolean | undefined) {
    switch (group) {
      case "identity":
        return (
            <Disclosure
              open={shown}
              title={L("Hersteller, Marke und HAN filtern", "Filter by manufacturer, brand and MPN")}
            >
              <div className={styles.filters}>
                <ArticleGroupFilters filters={studioLayout?.filters} groupClassName={styles.filters} locale={locale}>
                <ArticleMakerPicker key="manufacturerId"
                  base={base}
                  locale={locale}
                  catalog="manufacturers"
                  id={`${taxonomyFilterId}-manufacturer`}
                  inactive
                  label={L("Nach Hersteller filtern", "Filter by manufacturer")}
                  value={context.manufacturerId ?? null}
                  onChange={(choice) =>
                    changeFilters({ manufacturerId: choice?.id })
                  }
                />
                <ArticleMakerPicker key="brandId"
                  base={base}
                  locale={locale}
                  catalog="brands"
                  id={`${taxonomyFilterId}-brand`}
                  inactive
                  label={L("Nach Marke filtern", "Filter by brand")}
                  value={context.brandId ?? null}
                  onChange={(choice) => changeFilters({ brandId: choice?.id })}
                />
                <form key="mpn"
                  className={styles.searchForm}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const value = mpnInput.trim();
                    if (!value || isInventoryManufacturerPartNumber(value))
                      changeFilters({ mpn: value || undefined });
                  }}
                >
                  <Field className={styles.searchField}>
                    <FieldLabel htmlFor={`${taxonomyFilterId}-mpn`}>
                      {L("Exakte HAN/MPN", "Exact manufacturer part number")}
                    </FieldLabel>
                    <Input
                      id={`${taxonomyFilterId}-mpn`}
                      value={mpnInput}
                      maxLength={160}
                      onChange={(event) =>
                        setMpnInput(event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Button
                    type="submit"
                    variant="secondary"
                    disabled={
                      Boolean(mpnInput.trim()) &&
                      !isInventoryManufacturerPartNumber(mpnInput)
                    }
                  >
                    {L("HAN filtern", "Filter by MPN")}
                  </Button>
                </form>
                </ArticleGroupFilters>
              </div>
            </Disclosure>
        );
      case "taxonomy":
        return (
            <ArticleClassificationFilter initiallyOpen={shown} studioFilters={studioLayout?.filters}
              base={base}
              locale={locale}
              value={context}
              onChange={changeFilters}
            />
        );
      case "attributes":
        return (
            <ArticleAttributeFilter initiallyOpen={shown} base={base} locale={locale}
              value={context.attributeFilters ?? []}
              onChange={(attributeFilters) => changeFilters({ attributeFilters })}
            />
        );
      case "master":
        return (
            <ArticleMasterFilter initiallyOpen={shown} studioFilters={studioLayout?.filters} base={base} locale={locale} value={context.masterFilters ?? {}}
              onChange={(masterFilters) => changeFilters({ masterFilters })} />
        );
      case "bundle":
        return (
            <BundleListFilters initiallyOpen={shown} studioFilters={studioLayout?.filters} locale={locale} value={context.bundleFilters ?? {}} location={context.location}
              onChange={(bundleFilters) => changeFilters({ bundleFilters })} />
        );
      case "content":
        return (
            <Disclosure open={shown} title={L("Artikeltexte filtern", "Filter article text")}>
              <div className={styles.filters}>
                <ArticleGroupFilters filters={studioLayout?.filters} groupClassName={styles.filters} locale={locale}>
                <Field key="contentLocale">
                  <FieldLabel htmlFor={contentLanguage}>{L("Sprache der Textprüfung", "Language for text checks")}</FieldLabel>
                  <Select id={contentLanguage}
                    value={selectedContentLocale ?? project.language}
                    onChange={(event) => changeFilters({
                      contentFilters: { ...context.contentFilters, contentLocale: event.currentTarget.value === project.language ? undefined : event.currentTarget.value },
                    })}>
                    {contentLanguages.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                </Field>
                {contentSummaryFields.map((field) => {
                  const value = context.contentFilters?.[field];
                  return (
                    <Field key={field}>
                      <FieldLabel htmlFor={`${contentLanguage}-${field}`}>{contentSummaryLabel(field, locale)}</FieldLabel>
                      <Select id={`${contentLanguage}-${field}`}
                        value={value === undefined ? "" : String(value)}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          changeFilters({ contentFilters: { ...context.contentFilters, [field]: value === "" ? undefined : value === "true" } });
                        }}>
                        <option value="">{L("Alle", "All")}</option>
                        <option value="true">{L("Ja", "Yes")}</option>
                        <option value="false">{L("Nein", "No")}</option>
                      </Select>
                    </Field>
                  );
                })}
                </ArticleGroupFilters>
              </div>
            </Disclosure>
        );
      case "media":
        return (
            <InventoryMediaFilter initiallyOpen={shown} studioFilters={studioLayout?.filters} locale={locale} value={context.mediaFilters ?? {}} languages={contentLanguages}
              selectedLanguage={selectedContentLocale ?? project.language}
              onLanguage={(code) => changeFilters({
                contentFilters: { ...context.contentFilters, contentLocale: code === project.language ? undefined : code },
              })}
              onChange={(mediaFilters) => changeFilters({ mediaFilters })} />
        );
    }
  }
  const filterRegions = studioLayout && studio.definition
    ? articleFilterRegions(articleFilterGroups, studio.definition.filters, studioLayout.filters)
    : articleFilterGroups.map((group) => ({ group, shown: undefined }));
  const primaryFilters = quickEnabled ? filterRegions.filter(({ shown }) => shown === true) : filterRegions;
  const additionalFilters = quickEnabled ? filterRegions.filter(({ shown }) => shown !== true) : [];
  function filterRegion({ group, shown }: (typeof filterRegions)[number]) {
    return (
      <div key={`${group}:${shown ?? ""}`} data-studio-filter-region={studioActive ? group : undefined}>
        {renderArticleFilters(group, shown)}
      </div>
    );
  }

  const searchControls = (
    <StudioNativeFilters
      filters={studioLayout?.filters}
      groupClassName={styles.filters}
      locale={locale}
    >
      <form key="q" role="search" className={styles.searchForm} onSubmit={submitSearch}>
        <Field className={styles.searchField}>
          <FieldLabel htmlFor={searchId}>
            {L("Artikel suchen", "Search articles")}
          </FieldLabel>
          <Input
            id={searchId}
            type="search"
            density={compactList ? "compact" : "default"}
            aria-describedby={`${searchId}-hint`}
            value={search}
            onChange={(event) => {
              const value = event.currentTarget.value;
              searchEdited.current = true;
              explicitSearch.current = dirty || saving ? trimInventoryCode(value) : null;
              setSearch(value);
            }}
            maxLength={500}
          />
          <FieldHint id={`${searchId}-hint`} className="sr-only">
            {L(
              "Nach Artikelnummer, Bezeichnung, EAN/GTIN, Kennungen, Hersteller, Marke, HAN oder Suchbegriffen suchen.",
              "Search by SKU, name, EAN/GTIN, identifiers, manufacturer, brand, MPN or search terms.",
            )}
          </FieldHint>
        </Field>
        <div className={styles.searchActions}>
          <Button
            type="button"
            variant="ghost"
            size={compactList ? "sm" : "default"}
            loading={lookup.pending}
            disabled={!isInventoryCode(trimInventoryCode(search))}
            onClick={() => void findExactCode()}
          >
            {lookup.pending
              ? L("Kennung wird gesucht …", "Looking up code…")
              : L("Kennung exakt suchen", "Find exact code")}
          </Button>
          <Button type="submit" variant="secondary" size={compactList ? "sm" : "default"}>
            {L("Suchen", "Search")}
          </Button>
        </div>
      </form>
      {warehouseCatalog && warehouseCatalog.warehouses.length > 0 && (
        <div className={styles.locationField}>
          <Field>
            <FieldLabel htmlFor={warehouseId}>{L("Lager", "Warehouse")}</FieldLabel>
            <Select
              id={warehouseId}
              density={compactList ? "compact" : "default"}
              value={context.warehouseId ?? ""}
              onChange={(event) =>
                changeFilters({ warehouseId: event.currentTarget.value || undefined, locationId: undefined, location: "" })
              }
            >
              <option value="">{L("Alle Lager", "All warehouses")}</option>
              {context.warehouseId && !warehouseCatalog.warehouses.some(({ id }) => id === context.warehouseId) && (
                <option value={context.warehouseId}>{L("Lager nicht verfügbar", "Warehouse unavailable")}</option>
              )}
              {warehouseCatalog.warehouses.map(({ id, code, name }) => (
                <option key={id} value={id}>{code} · {name}</option>
              ))}
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor={warehouseLocationId}>{L("Lagerplatz", "Warehouse location")}</FieldLabel>
            <Select
              id={warehouseLocationId}
              density={compactList ? "compact" : "default"}
              value={context.locationId ?? ""}
              onChange={(event) =>
                changeFilters({ locationId: event.currentTarget.value || undefined, location: "" })
              }
            >
              <option value="">{L("Alle Lagerplätze", "All warehouse locations")}</option>
              {context.locationId && !warehouseCatalog.locations.some(({ id }) => id === context.locationId) && (
                <option value={context.locationId}>{L("Lagerplatz nicht verfügbar", "Location unavailable")}</option>
              )}
              {warehouseCatalog.locations
                .filter(({ warehouseId }) => !context.warehouseId || context.warehouseId === warehouseId)
                .map((entry) => (
                  <option key={entry.id} value={entry.id}>{locationLabel(entry, warehouseCatalog)}</option>
                ))}
            </Select>
          </Field>
        </div>
      )}
      {(!stockOverview || !warehouseCatalog?.warehouses.length || context.location) && (
        <Field key="location" className={styles.locationField}>
          <FieldLabel htmlFor={locationId}>{L("Lagerort", "Stock location")}</FieldLabel>
          <Select
            id={locationId}
            density={compactList ? "compact" : "default"}
            value={context.location}
            onChange={(event) =>
              changeFilters({ location: event.currentTarget.value, warehouseId: undefined, locationId: undefined })
            }
          >
            <option value="">{L("Alle Lagerorte", "All locations")}</option>
            {context.location && !locations.includes(context.location) && (
              <option value={context.location}>{legacyLocationLabel(context.location)}</option>
            )}
            {locations.map((location) => (
              <option key={location} value={location}>{legacyLocationLabel(location)}</option>
            ))}
          </Select>
        </Field>
      )}
    </StudioNativeFilters>
  );

  const assignmentControl = canAssign && article && categories.some(({ effectiveActive }) => effectiveActive) && (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={styles.assignmentButton}
      disabled={assignment.pending}
      onClick={() =>
        transition.run(() => {
          assignment.clear();
          setAssignedCategory(null);
          setAssignmentOpen(true);
        })
      }
    >
      {L("Kategorie zuordnen", "Assign to category")}
    </Button>
  );

  return (
    <RecordWorkspace navigation={categoryNavigation}>
      <div className={styles.main} data-density={compactList ? "compact" : undefined}>
        <PageHead
          headingProps={{ tabIndex: -1, ref: listHeading }}
          title={
            stockOperation
              ? stockOperationTargets[stockOperation].label[locale]
              : stockOverview
              ? L("Bestandsübersicht", "Stock overview")
              : categoryOverview
                ? L("Kategorien", "Categories")
                : canonical
                  ? L("Artikel", "Articles")
                  : L("Warenwirtschaft", "Inventory")
          }
          description={stockOperation
            ? L("Wähle einen Artikel, um die Lagerpositionen zu bearbeiten.", "Select an article to work with its stock positions.")
            : compactList ? undefined : L("Artikel, Lagerbestände und Bestandsbuchungen", "Articles, stock and stock bookings")}
          actions={
            <>
              <ErpPageStar />
              {commerceCatalog.enabled && commerceCatalog.manage && write && !unavailable && !stockOperation && !stockOverview && !categoryOverview &&
                <Button type="button" size="sm" variant="outline" disabled={!visibleItems.length}
                  onClick={() => setCommerceAssignOpen(true)}>
                  {L("Kanäle zuordnen", "Assign sales channels")}
                </Button>}

              {write && !unavailable && !stockOperation && (
                <>
                  {!categoryOverview && (
                    <Button
                      type="button"
                      variant="secondary"
                      size={compactList ? "sm" : "default"}
                      onClick={() => setUnitCatalogOpen(true)}
                    >
                      {L("Einheiten verwalten", "Manage units")}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="primary"
                    size={compactList ? "sm" : "default"}
                    onClick={() => transition.run(() => setCreateOpen(true))}
                  >
                    <Plus aria-hidden="true" />
                    {L("Artikel anlegen", "Create item")}
                  </Button>
                </>
              )}
            </>
          }
        />
        <WorkspacePanes
          scope={quickScope}
          density={compactList ? "compact" : "default"}
          locale={locale}
          masterLabel={L("Artikelergebnisse", "Article results")}
          detailLabel={L("Artikelschnelldetails", "Article quick details")}
          detailActive={Boolean(selectedId)}
          detailRef={quickDetails}
          detailAttention={draft.issue}
          detailTitle={article && (
            <div className={styles.detailIdentity}>
              <h2>{article.name}</h2>
              <span>{article.sku}</span>
              <Status
                value={article.master.lifecycle === "active" ? "active" : "unknown"}
                label={masterValueLabel(article.master.lifecycle, locale)}
              />
              {(dirty || saving) && (
                <Status
                  value={saving ? "pending" : "draft"}
                  label={saving ? L("Wird gespeichert …", "Saving…") : L("Ungespeicherte Änderungen", "Unsaved changes")}
                />
              )}
            </div>
          )}
          master={
        <Section
          ref={listSection}
          className={styles.results}
          aria-label={L("Artikelübersicht", "Article list")}
        >
          <Toolbar
            className={styles.listToolbar}
            label={L("Artikelsuche und Filter", "Article search and filters")}
            search={<>{searchControls}{!unavailable && primaryFilters.map(filterRegion)}</>}
            filters={priceProfilesActive.length > 0 && <Select
              aria-label={L("Preisprofil anzeigen", "Show channel price profile")} value={channelPriceProfileId}
              onChange={(event) => setChannelPriceProfileId(event.target.value)}>
              <option value="">{L("Kanalpreis anzeigen", "Show channel price")}</option>
              {priceProfilesActive.map((profile) => <option key={profile.id} value={profile.id}>
                {profile.channel.name} · {profile.audience} · {profile.currency}
              </option>)}
            </Select>}

          />
          {list.data?.mpnAmbiguous && (
            <Alert kind="warning">
              {L(
                "Diese Herstellerartikelnummer passt zu mehreren Artikeln. Schränke nach Hersteller oder Marke ein oder wähle den Artikel in der Liste.",
                "This manufacturer part number matches multiple items. Narrow by manufacturer or brand, or choose the item in the list.",
              )}
            </Alert>
          )}
          {lookupTarget &&
            lookupTarget === trimInventoryCode(search) &&
            (lookup.error || matched) &&
            (lookup.error ? (
              <Alert kind="error">{lookup.error}</Alert>
            ) : (
              matched && (
                <Alert kind="info">
                  <Toolbar
                    className={styles.listToolbar}
                    search={<span>{matched.sku} · {matched.name}</span>}
                    actions={
                      <Button asChild size="sm" variant="secondary">
                        <Link
                          href={articleHref(projectId, matched.id)}
                          onNavigate={() =>
                            rememberArticleVisit(scopeKey, matched.id)
                          }
                        >
                          {L("Gefundenen Artikel öffnen", "Open matched item")}
                        </Link>
                      </Button>
                    }
                  />
                </Alert>
              )
            ))}
          {notice && (
            <Alert kind={notice === "missing" ? "info" : "success"}>
              {notice === "missing"
                ? L(
                    "Der ausgewählte Artikel liegt außerhalb dieser Ergebnisse.",
                    "The selected article is outside these results.",
                  )
                : notice === "created"
                  ? L("Der Artikel wurde angelegt.", "The item was created.")
                  : L(
                      "Die Kategorie wurde gespeichert.",
                      "The category was saved.",
                    )}
            </Alert>
          )}
          {!assignmentOpen && assignment.error && (
            <Alert kind="error">{assignment.error}</Alert>
          )}
          {assignedCategory && (
            <Alert kind="success">
              {assignedCategory.already
                ? L(
                    `Der Artikel ist „${assignedCategory.name}“ bereits zugeordnet.`,
                    `The item is already assigned to “${assignedCategory.name}”.`,
                  )
                : L(
                    `Der Artikel wurde „${assignedCategory.name}“ zugeordnet.`,
                    `The item was assigned to “${assignedCategory.name}”.`,
                  )}
            </Alert>
          )}
          {!studioActive && (preference.status === "load-error" ||
            preference.status === "save-error") && (
            <Alert kind="warning">
              <p>
                {preference.status === "load-error"
                  ? L(
                      "Spalteneinstellungen konnten nicht geladen werden. Die Standardansicht ist aktiv.",
                      "Column preferences could not be loaded. The default view is active.",
                    )
                  : L(
                      "Spalteneinstellungen konnten nicht gespeichert werden.",
                      "Column preferences could not be saved.",
                    )}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={preference.retry}
              >
                {L("Erneut versuchen", "Try again")}
              </Button>
            </Alert>
          )}
          {!studioActive && preference.status === "saving" && (
            <span className={styles.help} role="status">
              {L(
                "Spalteneinstellungen werden gespeichert …",
                "Saving column preferences…",
              )}
            </span>
          )}
          {list.error && (
            <InventoryRequestError
              error={list.error}
              retry={list.refresh}
              locale={locale}
            />
          )}
          <ConfigurableTable<ArticleRow, ArticleDisplayColumn>
            label={L("Artikel", "Articles")}
            rows={visibleItems}
            columns={columns}
            view={effectiveView}
            defaults={defaultArticleView}
            presentation={studioLayout ? {
              id: articleListTable.id,
              className: studioTableClassName(studioLayout),
              sortColumns: studioSortableIds,
              pageSort: localPriceOrder,
              columnStyle: (id) => studioColumnStyle(studio.columns, id),
              pin: (id) => studioColumnsById.get(id)?.pin,
              format: (id) => studioColumnsById.get(id)?.format,
              align: (id) => {
                const align = studioColumnsById.get(id)?.align;
                return align === "right" ? "end" : align === "left" ? "start" : align;
              },
            } : undefined}
            onViewChange={changeView}
            rowId={(row) => row.id}
            rowLabel={(row) => `${row.sku} · ${row.name}`}
            selectedId={selectedId}
            onSelect={selectArticle}
            rowDrag={
              canDrag
                ? {
                    start: startCategoryDrag,
                    end: () => {
                      draggedArticle.current = null;
                    },
                  }
                : undefined
            }
            loading={resultsLoading}
            empty={
              resultsLoading ? (
                <Loading label={L("Artikel werden geladen …", "Loading articles…")} />
              ) : !list.error ? (
                <Empty title={L("Keine Artikel gefunden", "No articles found")} />
              ) : undefined
            }
            locale={locale}
            scrollKey={scopeKey}
            density={compactList ? "compact" : "default"}
            renderSettings={(tableSettings) => (
              <DisclosureTabs
                label={L("Optionen für die Artikelliste", "Article list options")}
                actions={compactList && assignmentControl}
                items={[
                  ...(!unavailable && additionalFilters.length > 0 ? [{
                    id: "filters",
                    label: L("Weitere Filter", "More filters"),
                    content: (
                      <div className={styles.additionalFilterGroups}>
                        {additionalFilters.map(filterRegion)}
                      </div>
                    ),
                  }] : []),
                  ...(studioLayout && priceColumns.length > 0 ? [{
                    id: "price-context",
                    label: L("Preisbezug", "Price context"),
                    status: list.data?.pricing ? `${list.data.pricing.on} · ${list.data.pricing.currency}` : undefined,
                    content: (
                      <ArticlePriceContextControls
                        key={JSON.stringify([studio.profile?.profileId, studio.preferences.activeId, priceContext])}
                        projectId={projectId}
                        context={priceContext}
                        pricing={list.data?.pricing}
                        columns={priceColumns}
                        locale={locale}
                        busy={studio.pending || !studio.canSavePreferences}
                        readOnly={studio.profile?.policy.tableFilters === false}
                        onApply={(next) => {
                          transition.run(() => {
                            void studio.saveLayout(changeArticleTablePriceContext(studioLayout, next)).catch(() => undefined);
                          });
                        }}
                      />
                    ),
                  }] : []),
                  ...(list.data?.pricing && priceColumns.length > 0 ? [{
                    id: "price-comparison",
                    label: L("Preisvergleich", "Price comparison"),
                    content: (
                      <ArticlePriceComparisonControls
                        columns={priceColumns.flatMap((id) => {
                          const column = columns.find((column) => column.id === id);
                          return column ? [{ id, label: column.label }] : [];
                        })}
                        comparison={comparison}
                        onChange={(value) => setComparison({ scope: comparisonScope, value })}
                        rowsShown={visibleItems.length}
                        pageRows={pageItems.length}
                        locale={locale}
                      />
                    ),
                  }] : []),
                  ...(tableSettings || studioActive || features?.studioProfiles ? [{
                    id: "table",
                    label: L("Spalten und Sortierung", "Columns and sorting"),
                    content: (
                      <>
                        {tableSettings}
                        {(studioActive || features?.studioProfiles) && (
                          <Toolbar
                            className={styles.listToolbar}
                            search={studioActive && (
                              <StudioTableTools model={studio} returnTo={returnTo} locale={locale}
                                guardViewChange={quickEnabled ? transition.run : undefined} />
                            )}
                            actions={features?.studioProfiles && <StudioProfilePicker projectId={projectId} locale={locale} />}
                          />
                        )}
                      </>
                    ),
                  }] : []),
                ]}
              />
            )}
          />
          {(list.data || (!compactList && assignmentControl)) && (
            <Toolbar
              className={styles.pagination}
              label={L("Artikelseiten", "Article pages")}
              search={list.data &&
                <span className={styles.pageCount} role="status">
                  {format.format(pageFrom)}–{format.format(pageTo)}{" "}
                  {L("von", "of")} {format.format(total)}
                </span>
              }
              actions={(pageCount > 1 || (!compactList && assignmentControl)) && (
                <>
                  {pageCount > 1 && <>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={list.loading || context.page <= 1}
                    onClick={() => changeFilters({ page: context.page - 1 })}
                  >
                    {L("Zurück", "Previous")}
                  </Button>
                  <span>
                    {L("Seite", "Page")} {format.format(context.page)} /{" "}
                    {format.format(pageCount)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={list.loading || context.page >= pageCount}
                    onClick={() => changeFilters({ page: context.page + 1 })}
                  >
                    {L("Weiter", "Next")}
                  </Button>
                  </>}
                  {!compactList && assignmentControl}
                </>
              )}
            />
          )}
          {article && (
            <Button
              className={styles.mobileDetailsLink}
              type="button"
              variant="outline"
              onClick={() => {
                quickDetails.current?.focus({ preventScroll: true });
                quickDetails.current?.scrollIntoView({ block: "start" });
              }}
            >
              {L("Zu den Schnelldetails", "Go to quick details")}
            </Button>
          )}
        </Section>
          }
          detail={<>
        {selectedId && detail.loading && !article && (
          <Loading
            label={L(
              "Artikeldetails werden geladen …",
              "Loading article details…",
            )}
          />
        )}
        {detail.error && (
          <InventoryRequestError
            error={detail.error}
            retry={detail.refresh}
            locale={locale}
          />
        )}
        <div
          ref={quickEnabled ? undefined : (element) => { quickDetails.current = element; }}
          tabIndex={article && !quickEnabled ? -1 : undefined}
          className={styles.detailTarget}
          aria-label={
            article && !quickEnabled
              ? L("Artikelschnelldetails", "Article quick details")
              : undefined
          }
          role={article && !quickEnabled ? "region" : undefined}
        >
          <ArticleDetails
            attributeRevision={attributeRevision}
            detail={article}
            stockOverview={stockOverview}
            draft={draft}
            bundleDraft={bundleDraft}
            relationDraft={relationDraft}
            safetyDraft={safetyDraft}
            safetyOrderLineId={safetyOrderLineId}
            safetyProfileWrite={settings}
            relationLocale={selectedContentLocale}
            projectId={projectId}
            categories={categories}
            locations={locations}
            unitCatalog={unitCatalog}
            location={context.location}
            stockScope={context}
            base={base}
            write={
              write && !unavailable && !restrictedInventoryError(detail.error)
            }
            locale={locale}
            scopeKey={scopeKey}
            onChanged={onChanged}
            onShowCategory={selectCategory}
            privateDraftControls={quickEnabled ? {
              reset: privateReset,
              dirty: Boolean(variant?.dirty || stock?.dirty || booking.dirty || variant?.saving || stock?.saving || booking.saving),
              onVariantState,
              onStockState,
            } : undefined}
            pricingDraftControls={{
              reset: privateReset, busy: priceDirty || priceSaving,
              onState: onPriceState, onPurchaseState: onPurchasePriceState,
            }}
            navigation={
              article && selectedArticleHref
                ? {
                    kind: "quick",
                    workspace: quickEnabled ? {
                      scope: quickScope,
                      returnTo,
                      rememberArticle: () => rememberArticleVisit(scopeKey, article.id),
                    } : undefined,
                    action: (
                      <Button asChild size="sm" variant="outline">
                        <Link
                          href={selectedArticleHref}
                          onNavigate={() =>
                            rememberArticleVisit(scopeKey, article.id)
                          }
                        >
                          {L("Artikeldetails öffnen", "Open article details")}
                          <ArrowUpRight aria-hidden="true" size={16} />
                        </Link>
                      </Button>
                    ),
                  }
                : undefined
            }
          />
        </div>
        {!selectedId && !unavailable && (
          <Empty
            title={L("Kein Artikel ausgewählt", "No item selected")}
            description={L(
              "Wähle einen Artikel für Details und Bearbeitung aus.",
              "Select an item to view or edit its details.",
            )}
          />
        )}
          </>}
        />
      </div>
      {commerceAssignOpen && <CommerceAssignmentDialog
        articles={visibleItems.map(({ id, sku, name }) => ({ id, name: `${sku} · ${name}` }))}
        onClose={() => setCommerceAssignOpen(false)}
        onSaved={() => { setCommerceAssignOpen(false); detail.refresh(); list.refresh(); }}
      />}
      {transition.dialog}
      {write && !unavailable && createOpen && (
        <CreateArticleDialog
          base={base}
          locale={locale}
          locations={locations}
          unitCatalog={unitCatalog}
          onClose={() => setCreateOpen(false)}
          onCreated={onCreated}
        />
      )}
      {write && !unavailable && unitCatalogOpen && (
        <UnitCatalogDialog
          base={base}
          locale={locale}
          resource={unitCatalog}
          onClose={() => setUnitCatalogOpen(false)}
        />
      )}
      {canAssign && assignmentOpen && article && (
        <CategoryAssignmentDialog
          locale={locale}
          article={article}
          categories={categories}
          pending={assignment.pending}
          error={assignment.error}
          onClose={() => {
            if (assignment.pending) return;
            assignment.clear();
            setAssignmentOpen(false);
          }}
          returnFocus={listHeading}
          onAssign={(categoryId) => void assignCategory(article, categoryId)}
        />
      )}
      {write && !unavailable && categoryDialog?.action === "attributes" && categoryDialog.category && (
        <CategoryAttributesDialog base={base} projectId={projectId} locale={locale}
          category={categoryDialog.category} write={settings} returnFocus={listHeading}
          onClose={() => setCategoryDialog(null)}
          onSaved={() => {
            setCategoryDialog(null);
            setNotice("category");
            setAttributeRevision((revision) => revision + 1);
            list.refresh();
            detail.refresh();
          }}
        />
      )}
      {write && !unavailable && categoryDialog && categoryDialog.action !== "attributes" && (
        <CategoryDialog
          base={base}
          locale={locale}
          categories={categories}
          category={categoryDialog.category}
          action={categoryDialog.action}
          returnFocus={listHeading}
          initialParent={
            categories.some(({ id }) => id === context.category)
              ? context.category
              : ""
          }
          onClose={() => setCategoryDialog(null)}
          onSaved={() => {
            setCategoryDialog(null);
            setNotice("category");
            setAttributeRevision((revision) => revision + 1);
            list.refresh();
          }}
        />
      )}
    </RecordWorkspace>
  );
}
