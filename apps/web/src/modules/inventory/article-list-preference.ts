import { useEffect, useRef, useState } from "react";
import { api, put } from "@/lib/api";
import type { TableView } from "@/platform/ui/record-workspace";
import { articleColumns, type ArticleColumn } from "./api";

export const defaultArticleView: TableView<ArticleColumn> = {
  columns: [
    { id: "sku", visible: true, width: 140 },
    { id: "name", visible: true, width: 285 },
    { id: "onHand", visible: true, width: 110 },
    { id: "reserved", visible: true, width: 112 },
    { id: "available", visible: true, width: 115 },
    { id: "ean", visible: false, width: 160 },
    { id: "unit", visible: false, width: 100 },
    { id: "primaryCategoryName", visible: false, width: 175 },
    { id: "manufacturerName", visible: false, width: 175 },
    { id: "brandName", visible: false, width: 150 },
    { id: "manufacturerPartNumber", visible: false, width: 168 },
  ],
  sort: { id: "sku", direction: "asc" },
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function isColumn(value: unknown): value is ArticleColumn {
  return typeof value === "string" && articleColumns.some((id) => id === value);
}

function normalizeView(raw: unknown): TableView<ArticleColumn> {
  const { columns, sort } = record(raw);
  if (!Array.isArray(columns)) return defaultArticleView;
  const seen = new Set<ArticleColumn>();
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
  if (!current.some(({ visible }) => visible)) return defaultArticleView;
  const { id, direction } = record(sort);
  return {
    columns: [
      ...current,
      ...defaultArticleView.columns.filter(({ id }) => !seen.has(id)),
    ],
    sort:
      isColumn(id) && (direction === "asc" || direction === "desc")
        ? { id, direction }
        : defaultArticleView.sort,
  };
}

const writes = new Map<string, Promise<void>>();
const defaultPreference = JSON.stringify(defaultArticleView);

type Result = "loading" | "ready" | "saving" | "load-error" | "save-error";

export function useArticleListPreference(scopeKey: string, path: string) {
  const [view, setView] = useState(defaultArticleView);
  const [status, setStatus] = useState<Result>("loading");
  const revision = useRef(0);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const latest = useRef(defaultArticleView);
  useEffect(() => {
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
          latest.current = normalizeView(response.preference);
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
  }, [scopeKey, path, loadAttempt]);

  function update(next: TableView<ArticleColumn>) {
    latest.current = next;
    setView(next);
    setStatus("saving");
    const version = ++revision.current;
    const write = (writes.get(scopeKey) ?? Promise.resolve()).then(async () => {
      if (version !== revision.current) return;
      try {
        await put(path, {
          preference: JSON.stringify(next) === defaultPreference ? null : next,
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
