import { useEffect, useRef, useState } from "react";
import { api, put } from "@/lib/api";
import type { TableView } from "@/platform/ui/record-workspace";
import type { ArticleColumn } from "./api";
import { contentSummaryFields } from "./content-draft";
import { bundleColumns } from "./bundle-api";
import { articleMasterColumns } from "./article-master-api";

export const defaultArticleView: TableView<ArticleColumn> = {
  columns: [
    { id: "sku", visible: true, width: 140 },
    { id: "name", visible: true, width: 285 },
    { id: "mainImage", visible: false, width: 115 },
    { id: "onHand", visible: true, width: 110 },
    { id: "reserved", visible: true, width: 112 },
    { id: "available", visible: true, width: 115 },
    { id: "ean", visible: false, width: 160 },
    { id: "unit", visible: false, width: 100 },
    { id: "primaryCategoryName", visible: false, width: 175 },
    { id: "manufacturerName", visible: false, width: 175 },
    { id: "brandName", visible: false, width: 150 },
    { id: "manufacturerPartNumber", visible: false, width: 168 },
    { id: "itemGroupNumber", visible: false, width: 170 },
    { id: "itemGroupName", visible: false, width: 190 },
    { id: "tags", visible: false, width: 220 },
    ...articleMasterColumns.map((id) => ({ id, visible: false, width: 170 })),
    ...bundleColumns.map((id) => ({ id, visible: false, width: 170 })),
    ...contentSummaryFields.map((id) => ({ id, visible: false, width: 185 })),
  ],
  sort: { id: "sku", direction: "asc" },
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeView<Id extends string>(
  raw: unknown,
  defaults: TableView<Id>,
): TableView<Id> {
  const isColumn = (value: unknown): value is Id =>
    typeof value === "string" &&
    defaults.columns.some(({ id }) => id === value);
  const { columns, sort } = record(raw);
  if (!Array.isArray(columns)) return defaults;
  const seen = new Set<Id>();
  const current = columns.flatMap((column: unknown) => {
    const { id, visible, width } = record(column);
    if (
      !isColumn(id) ||
      seen.has(id) ||
      typeof visible !== "boolean" ||
      typeof width !== "number" ||
      !Number.isInteger(width) ||
      width < 80 ||
      width > 600
    )
      return [];
    seen.add(id);
    return [{ id, visible, width }];
  });
  if (!current.some(({ visible }) => visible)) return defaults;
  const { id, direction } = record(sort);
  return {
    columns: [
      ...current,
      ...defaults.columns.filter(({ id }) => !seen.has(id)),
    ],
    sort:
      isColumn(id) && (direction === "asc" || direction === "desc")
        ? { id, direction }
        : defaults.sort,
  };
}

const writes = new Map<string, Promise<void>>();

type Result = "loading" | "ready" | "saving" | "load-error" | "save-error";

export function useArticleListPreference(scopeKey: string, path: string, enabled = true) {
  return useInventoryListPreference(scopeKey, path, defaultArticleView, enabled);
}

export function useInventoryListPreference<Id extends string>(
  scopeKey: string,
  path: string,
  defaults: TableView<Id>,
  enabled = true,
) {
  const [view, setView] = useState(defaults);
  const [status, setStatus] = useState<Result>("loading");
  const revision = useRef(0);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const latest = useRef(defaults);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const startedAt = revision.current;
    async function read() {
      try {
        await writes.get(scopeKey);
        if (abort.signal.aborted) return;
        const response = await api<{ preference: unknown }>(path, {
          signal: abort.signal,
        });
        if (!abort.signal.aborted && startedAt === revision.current) {
          latest.current = normalizeView(response.preference, defaults);
          setView(latest.current);
          setStatus("ready");
        }
      } catch {
        if (!abort.signal.aborted && startedAt === revision.current)
          setStatus("load-error");
      }
    }
    void read();
    return () => abort.abort();
  }, [scopeKey, path, loadAttempt, defaults, enabled]);

  function update(next: TableView<Id>) {
    latest.current = next;
    setView(next);
    setStatus("saving");
    const version = ++revision.current;
    const write = (writes.get(scopeKey) ?? Promise.resolve()).then(async () => {
      if (version !== revision.current) return;
      try {
        await put(path, {
          preference:
            JSON.stringify(next) === JSON.stringify(defaults) ? null : next,
        });
        if (version === revision.current) setStatus("ready");
      } catch {
        if (version === revision.current) setStatus("save-error");
      }
    });
    writes.set(scopeKey, write);
    void write.then(() => {
      if (writes.get(scopeKey) === write) writes.delete(scopeKey);
    });
  }
  function retry() {
    if (status === "save-error") update(latest.current);
    if (status === "load-error") {
      setStatus("loading");
      setLoadAttempt((attempt) => attempt + 1);
    }
  }
  return { view, status, update, retry };
}
