"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { PageHead } from "@/platform/ui/collection";
import { Toolbar } from "@/platform/ui/layout-patterns";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { useModuleAccess } from "@/platform/ui/module-access";
import { useShell } from "@/platform/shell/shell-context";
import { ErpPageStar } from "@/platform/erp/workspace";
import { isStockOperation, stockOperationTargets } from "../../../../../packages/module-contracts/src/erp-navigation";
import { useArticleBookingTransition } from "./article-booking";
import { useInventoryAccess } from "./access";
import {
  articlePath,
  inventoryPath,
  unitCatalogPath,
  type ArticleDetail,
  type ArticleList,
  type UnitCatalog,
} from "./api";
import { useBundleDraft } from "./bundle-draft";
import { relationPath, useRelationDraft } from "./relation-draft";
import { ArticleDetails } from "./article-details";
import { safetyPath, useSafetyDraft } from "./safety-draft";
import { useInventoryArticleDraft } from "./article-drafts";
import {
  articleIdFromPath,
  articleVisit,
  ensureArticleReturn,
  readArticleList,
  rememberArticleList,
  inventoryHref,
} from "./article-navigation";
import {
  InventoryRequestError,
  restrictedInventoryError,
} from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import type { VariantChildDraftState } from "./variant-master-form";

export function InventoryArticleView() {
  const { project, identity, locale } = useWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const operation = useSearchParams().get("stockOperation");
  const inventory = inventoryHref(project.id);
  const entrance = pathname.replace(/\/$/, "") === `${inventory}/articles`;
  const articleId = articleIdFromPath(project.id, pathname);
  const scopeKey = `${project.workspaceId}:${project.id}:${identity.user.id}`;
  const visit = articleVisit(scopeKey);
  const operationSearch = isStockOperation(operation)
    ? `?${new URLSearchParams({ view: "stock", stockOperation: operation, erpView: stockOperationTargets[operation].id })}`
    : "";
  const previousList = visit?.articleId === articleId ? visit?.listSearch : undefined;
  const listHref = inventory + (operationSearch && new URLSearchParams(previousList).get("stockOperation") !== operation
    ? operationSearch
    : previousList ?? operationSearch);
  useEffect(() => {
    // The global project switcher opens the equivalent view without the old project's article ID.
    if (entrance) router.replace(listHref);
  }, [entrance, listHref, router]);
  if (entrance) return <Loading />;
  return (
    <ArticlePage
      key={`${scopeKey}:${articleId}`}
      {...{ articleId, projectId: project.id, listHref, scopeKey, locale }}
    />
  );
}

function ArticlePage({
  articleId,
  projectId,
  listHref,
  scopeKey,
  locale,
}: {
  articleId: string | null;
  projectId: string;
  listHref: string;
  scopeKey: string;
  locale: "en" | "de";
}) {
  const { settings, write } = useInventoryAccess();
  const quickEnabled = useShell().features?.studioQuickEdit === true;
  const canReadOrders = useModuleAccess("purchasing").write;
  const params = useSearchParams();
  const safetyOrderLineId = params.get("safetyOrderLineId");
  const stockOperation = isStockOperation(params.get("stockOperation"));
  const router = useRouter();
  const base = inventoryPath(projectId);
  const detail = useInventoryQuery<ArticleDetail>(
    articleId ? articlePath(base, articleId) : null,
  );
  // The list contract supplies all category and location options even at page size one.
  const metadata = useInventoryQuery<
    Pick<ArticleList, "locations" | "categories">
  >(detail.data ? `${base}/articles?pageSize=1` : null);
  const unitCatalog = useInventoryQuery<UnitCatalog>(
    detail.data ? unitCatalogPath(base) : null,
  );
  const draft = useInventoryArticleDraft(detail.data, {
    scopeKey,
    articleId,
    base,
    onSaved: detail.refresh,
    onWritten: (previous, next) => {
      relationDraft.advanceRevision(previous, next);
      safetyDraft.advanceRevision(previous, next);
    },
  });
  const relationDraft = useRelationDraft({
    scopeKey,
    path: articleId ? relationPath(base, "articles", articleId) : null,
    locale,
    write: write && !detail.error,
    onChanged: (previous, next) => {
      draft.advanceRelatedRevision(previous, next);
      safetyDraft.advanceRevision(previous, next);
      detail.refresh();
    },
  });
  const safetyDraft = useSafetyDraft({
    scopeKey, write: write && !detail.error,
    path: articleId ? safetyPath(base, articleId) : null,
    onChanged: (previous, next) => {
      draft.advanceRelatedRevision(previous, next);
      relationDraft.advanceRevision(previous, next);
      detail.refresh();
    },
  });
  const bundleDraft = useBundleDraft({
    articleId,
    bundle: detail.data?.master.articleType === "bundle",
    scopeKey,
    base,
    location: readArticleList(scopeKey).location,
    locale,
    write: write && !detail.error,
    onChanged: detail.refresh,
  });
  const sharesDraft =
    articleId !== null && readArticleList(scopeKey).selectedId === articleId;
  useEffect(() => {
    if (sharesDraft) ensureArticleReturn(scopeKey, articleId);
  }, [articleId, scopeKey, sharesDraft]);
  const [variantDraft, setVariantDraft] = useState<VariantChildDraftState>({
    dirty: false,
    saving: false,
  });
  const [nativeVariantDraft, setNativeVariantDraft] = useState<VariantChildDraftState>();
  const [nativeStockDraft, setNativeStockDraft] = useState<VariantChildDraftState>();
  const [studioStockDraft, setStudioStockDraft] = useState<VariantChildDraftState>();
  const [salesPriceDraft, setSalesPriceDraft] = useState<VariantChildDraftState>();
  const [purchasePriceDraft, setPurchasePriceDraft] = useState<VariantChildDraftState>();
  const [privateReset, setPrivateReset] = useState(0);
  const booking = useArticleBookingTransition(scopeKey, quickEnabled ? articleId : null);
  const independentDrafts = [variantDraft, nativeVariantDraft, nativeStockDraft, studioStockDraft, salesPriceDraft, purchasePriceDraft];
  const privateDirty = independentDrafts.some((state) => state?.dirty) || booking.dirty;
  const privateSaving = independentDrafts.some((state) => state?.saving) || booking.saving;
  const transition = useRecordTransition({
    dirty: draft.dirty || bundleDraft.dirty || relationDraft.dirty || safetyDraft.dirty || privateDirty,
    saving: draft.saving || bundleDraft.saving || relationDraft.saving || safetyDraft.saving || privateSaving,
    saveBlockReason: variantDraft.dirty || nativeVariantDraft?.dirty
      ? locale === "de"
        ? "Speichere die Variantenvererbung in ihrem Abschnitt oder verwirf den Entwurf."
        : "Save the inheritance settings in the Variants section or discard the draft."
      : privateDirty
        ? locale === "de"
          ? "Speichere die Änderungen in ihrem Fachbereich oder verwirf den Entwurf."
          : "Save the changes in their own section or discard the draft."
        : quickEnabled && (!write || restrictedInventoryError(detail.error) || restrictedInventoryError(metadata.error))
        ? locale === "de" ? "Der Artikel kann derzeit nicht gespeichert werden." : "This article cannot currently be saved."
        : undefined,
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
        if (quickEnabled) booking.discard();
        setVariantDraft({ dirty: false, saving: false });
        setNativeVariantDraft(undefined);
        setNativeStockDraft(undefined);
        setStudioStockDraft(undefined);
        setSalesPriceDraft(undefined);
        setPurchasePriceDraft(undefined);
        setPrivateReset((current) => current + 1);
      }
    },
    preserveDraftOnHref: sharesDraft && !privateDirty && !privateSaving ? listHref : undefined,
    locale,
  });
  const de = locale === "de";
  const back = (
    <Button asChild size="sm" variant="outline">
      <Link href={listHref}>
        <ArrowLeft size={16} aria-hidden="true" />
        {de ? "Zur Artikelübersicht" : "Back to article list"}
      </Link>
    </Button>
  );
  const error = detail.error ?? metadata.error;
  const retry = detail.error ? detail.refresh : metadata.refresh;
  const denied =
    restrictedInventoryError(detail.error) ||
    restrictedInventoryError(metadata.error);
  return (
    <>
      {!articleId || denied ? (
        <PageHead
          title={de ? "Artikel nicht verfügbar" : "Article unavailable"}
          actions={back}
        />
      ) : detail.data && metadata.data ? (
        <>
          {error && (
            <InventoryRequestError
              error={error}
              locale={locale}
              retry={retry}
            />
          )}
          <ArticleDetails
            detail={detail.data}
            draft={draft}
            bundleDraft={bundleDraft}
            relationDraft={relationDraft}
            safetyDraft={safetyDraft}
            safetyOrderLineId={safetyOrderLineId}
            safetyProfileWrite={settings}
            relationLocale={detail.data?.contentLanguages?.defaultLanguage}
            projectId={projectId}
            categories={metadata.data.categories}
            locations={metadata.data.locations}
            unitCatalog={unitCatalog}
            location=""
            base={base}
            scopeKey={scopeKey}
            write={write && !error}
            locale={locale}
            onChanged={detail.refresh}
            onStudioVariantState={setVariantDraft}
            pricingDraftControls={{
              reset: privateReset,
              busy: Boolean(salesPriceDraft?.dirty || salesPriceDraft?.saving || purchasePriceDraft?.dirty || purchasePriceDraft?.saving),
              onState: setSalesPriceDraft, onPurchaseState: setPurchasePriceDraft,
            }}
            privateDraftControls={quickEnabled ? {
              reset: privateReset,
              dirty: privateDirty || privateSaving,
              onVariantState: setNativeVariantDraft,
              onStockState: setNativeStockDraft,
              onStudioStockState: setStudioStockDraft,
            } : undefined}
            onShowCategory={(categoryId) =>
              transition.run(() => {
                rememberArticleList(scopeKey, {
                  ...readArticleList(scopeKey),
                  category: categoryId,
                  page: 1,
                  selectedId: articleId,
                });
                router.push(listHref);
              })
            }
            navigation={{
              kind: "full",
              action: (
                <>
                  {back}
                  {stockOperation && <ErpPageStar />}
                  {canReadOrders && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/p/${encodeURIComponent(projectId)}/purchasing/orders?${new URLSearchParams({ articleId })}`}>
                        {de ? "Bestellungen zu diesem Artikel" : "Article purchase orders"}
                      </Link>
                    </Button>
                  )}
                </>
              ),
            }}
          />
        </>
      ) : (
        <div className="work-stack">
          <Toolbar actions={back} />
          {error ? (
            <InventoryRequestError
              error={error}
              locale={locale}
              retry={retry}
            />
          ) : (
            <Loading
              label={
                de
                  ? "Artikeldetails werden geladen …"
                  : "Loading article details…"
              }
            />
          )}
        </div>
      )}
      {transition.dialog}
    </>
  );
}
