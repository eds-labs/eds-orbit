"use client";

import { Alert, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type {
  SalesArticleCreation,
  SalesArticleCreationProps,
} from "@/platform/shell/types";
import { useInventoryAccess } from "./access";
import {
  inventoryPath,
  unitCatalogPath,
  type ArticleDetail,
  type UnitCatalog,
} from "./api";
import { CreateArticleDialog } from "./setup-dialogs";
import { useInventoryQuery } from "./use-inventory-query";

export function useSalesArticleCreationAccess() {
  const { write } = useInventoryAccess();
  const inventory = useShell().modules.find(({ id }) => id === "inventory");
  return Boolean(inventory && moduleUsable(inventory) && write);
}

type ArticleSelection = Pick<ArticleDetail, "id" | "sku" | "name" | "unit"> & {
  master: Pick<
    ArticleDetail["master"],
    "lifecycle" | "articleType" | "stockMode" | "eligibility"
  >;
  positions: ReadonlyArray<
    Pick<ArticleDetail["positions"][number], "id" | "location">
  >;
};

export function selectionForCreatedSalesArticle({
  id: articleId,
  sku,
  name,
  unit,
  master,
  positions,
}: ArticleSelection): SalesArticleCreation | null {
  if (master.lifecycle !== "active" || master.eligibility.sale !== null)
    return null;
  const article = { articleId, sku, name, unit };
  if (master.articleType === "service" && master.stockMode === "none")
    return article;
  if (master.stockMode !== "tracked" || positions.length !== 1) return null;
  if (master.articleType !== "stock" && master.articleType !== "packaging")
    return null;
  const { id: itemId, location } = positions[0]!;
  return { ...article, itemId, location };
}

/** Run the native maker and return only the created identity eligible for Sales selection. */
export function SalesArticleCreateDialog({
  projectId,
  locale,
  locations = [],
  onClose,
  onCreated,
}: SalesArticleCreationProps) {
  const { project } = useWorkspace();
  const canCreate = useSalesArticleCreationAccess() && project.id === projectId;
  const base = inventoryPath(projectId);
  const units = useInventoryQuery<UnitCatalog>(
    canCreate ? unitCatalogPath(base) : null,
  );
  if (!canCreate) {
    return (
      <Modal
        title={locale === "de" ? "Artikel anlegen" : "Create item"}
        onClose={onClose}
      >
        <Alert>
          {locale === "de"
            ? "Du kannst in diesem Projekt keine Artikel anlegen."
            : "You cannot create items in this project."}
        </Alert>
      </Modal>
    );
  }
  return (
    <CreateArticleDialog
      base={base}
      locale={locale}
      locations={locations}
      purpose="sales"
      unitCatalog={units}
      onClose={onClose}
      onCreated={(detail) => {
        const created = selectionForCreatedSalesArticle(detail);
        if (created) onCreated(created);
      }}
    />
  );
}
