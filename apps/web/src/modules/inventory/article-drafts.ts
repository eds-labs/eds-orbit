import { useSyncExternalStore } from "react";
import { api, ApiError } from "@/lib/api";
import {
  articlePath,
  patchArticle,
  type ArticleDetail,
  type ArticlePatch,
} from "./api";

export const articleEanInputPattern = "[0-9]{8}|[0-9]{12,14}";
const articleEan = new RegExp(`^(?:${articleEanInputPattern})$`);
export function isArticleEan(value: string) {
  const trimmed = value.trim();
  return !trimmed || articleEan.test(trimmed);
}

export type ArticleDraftField = "name" | "ean" | "categoryIds";
type Changes = Partial<{ name: string; ean: string; categoryIds: string[] }>;
export type ArticleDraftIssue =
  | { kind: "invalid-name"; field: "name" }
  | { kind: "invalid-ean"; field: "ean" }
  | { kind: "invalid-categories"; field: "categoryIds" }
  | { kind: "conflict"; latest: ArticleDetail | null }
  | { kind: "save-failed" };

type Draft = {
  base: ArticleDetail;
  changes: Changes;
  saving: boolean;
  issue: ArticleDraftIssue | null;
};

// Browser memory only. History navigation can remount a workspace, so a dirty
// record remains keyed by the authenticated user, workspace, project and article.
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}
function write(key: string, value: Draft | null) {
  if (value) drafts.set(key, value);
  else drafts.delete(key);
  if (drafts.size) window.addEventListener("beforeunload", warnBeforeUnload);
  else window.removeEventListener("beforeunload", warnBeforeUnload);
  for (const listener of listeners) listener();
}

function sameCategories(a: string[], b: string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}

function minimize(
  changes: Changes,
  base: ArticleDetail,
  normalize = false,
): Changes {
  const intended = { ...changes };
  if (
    intended.name !== undefined &&
    (normalize ? intended.name.trim() : intended.name) === base.name
  )
    delete intended.name;
  if (
    intended.ean !== undefined &&
    (normalize ? intended.ean.trim() : intended.ean) === (base.ean ?? "")
  )
    delete intended.ean;
  if (
    intended.categoryIds &&
    sameCategories(intended.categoryIds, base.categoryIds)
  )
    delete intended.categoryIds;
  return intended;
}

function rebaseChanges(
  changes: Changes,
  base: ArticleDetail,
  latest: ArticleDetail,
) {
  if (changes.categoryIds === undefined) return minimize(changes, latest, true);
  const initial = new Set(base.categoryIds);
  const intended = new Set(changes.categoryIds);
  const retained = latest.categoryIds.filter(
    (id) => !initial.has(id) || intended.has(id),
  );
  const added = changes.categoryIds.filter((id) => !initial.has(id));
  const categoryIds = [...new Set([...retained, ...added])];
  return minimize({ ...changes, categoryIds }, latest, true);
}

function asPatch(changes: Changes, version: number): ArticlePatch {
  return {
    version,
    ...(changes.name !== undefined ? { name: changes.name.trim() } : {}),
    ...(changes.ean !== undefined ? { ean: changes.ean.trim() || null } : {}),
    ...(changes.categoryIds !== undefined
      ? { categoryIds: changes.categoryIds }
      : {}),
  };
}

type DraftAdapter = {
  scopeKey: string;
  articleId?: string | null;
  save: (articleId: string, patch: ArticlePatch) => Promise<ArticleDetail>;
  load: (articleId: string) => Promise<ArticleDetail>;
  onSaved: (detail: ArticleDetail) => void;
};

/** Controlled master-data state, shared across article sections and views. */
export function useArticleDraft(
  detail: ArticleDetail | null,
  adapter: DraftAdapter,
) {
  const articleId = detail?.id ?? adapter.articleId;
  const key = articleId ? `${adapter.scopeKey}:${articleId}` : null;
  const draft = useSyncExternalStore(
    subscribe,
    () => (key ? (drafts.get(key) ?? null) : null),
    () => null,
  );
  const current =
    draft?.base && (!detail || draft.base.version > detail.version)
      ? draft.base
      : detail;

  function update(changes: Changes) {
    if (!detail || !key) return;
    const existing = drafts.get(key);
    if (existing?.saving) return;
    const base = existing?.base ?? detail;
    const intended = minimize({ ...existing?.changes, ...changes }, base);
    write(
      key,
      Object.keys(intended).length
        ? {
            base,
            changes: intended,
            saving: false,
            issue: existing?.issue?.kind === "conflict" ? existing.issue : null,
          }
        : null,
    );
  }

  function discard() {
    if (key && !drafts.get(key)?.saving) write(key, null);
  }

  async function loadLatest() {
    if (!key || !articleId) return;
    const existing = drafts.get(key);
    if (!existing || existing.saving || existing.issue?.kind !== "conflict")
      return;
    write(key, { ...existing, saving: true });
    const latest = await adapter.load(articleId).catch(() => null);
    write(key, {
      ...existing,
      saving: false,
      issue: { kind: "conflict", latest },
    });
  }

  function rebase() {
    if (!key) return;
    const existing = drafts.get(key);
    if (
      !existing ||
      existing.saving ||
      existing.issue?.kind !== "conflict" ||
      !existing.issue.latest
    )
      return;
    const latest = existing.issue.latest;
    const changes = rebaseChanges(existing.changes, existing.base, latest);
    write(
      key,
      Object.keys(changes).length
        ? { base: latest, changes, saving: false, issue: null }
        : null,
    );
    // Keep detail and list data on the version the person has just reviewed.
    adapter.onSaved(latest);
  }

  async function save(): Promise<boolean> {
    if (!articleId || !key) return true;
    const existing = drafts.get(key);
    if (!existing) return true;
    if (existing.saving || existing.issue?.kind === "conflict") return false;
    const fail = (issue: ArticleDraftIssue) => {
      write(key, { ...existing, saving: false, issue });
      return false;
    };
    const changes = minimize(existing.changes, existing.base, true);
    if (!Object.keys(changes).length) {
      write(key, null);
      return true;
    }
    const patch = asPatch(changes, existing.base.version);
    if (patch.name !== undefined && (!patch.name || patch.name.length > 500))
      return fail({ kind: "invalid-name", field: "name" });
    if (patch.ean && !isArticleEan(patch.ean))
      return fail({ kind: "invalid-ean", field: "ean" });
    if (patch.categoryIds && patch.categoryIds.length > 500)
      return fail({ kind: "invalid-categories", field: "categoryIds" });

    write(key, { ...existing, saving: true, issue: null });
    let saved: ArticleDetail;
    try {
      saved = await adapter.save(articleId, patch);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "ARTICLE_VERSION_CONFLICT") {
          const latest = await adapter.load(articleId).catch(() => null);
          return fail({ kind: "conflict", latest });
        }
        if (error.code === "ARTICLE_EAN_INVALID")
          return fail({ kind: "invalid-ean", field: "ean" });
        if (
          error.code === "ARTICLE_CATEGORY_INVALID" ||
          error.code === "CATEGORY_NOT_FOUND"
        )
          return fail({ kind: "invalid-categories", field: "categoryIds" });
      }
      return fail({ kind: "save-failed" });
    }
    adapter.onSaved(saved);
    write(key, null);
    return true;
  }

  return {
    name: draft?.changes.name ?? current?.name ?? "",
    ean: draft?.changes.ean ?? current?.ean ?? "",
    categoryIds: draft?.changes.categoryIds ?? current?.categoryIds ?? [],
    dirty: draft !== null,
    saving: draft?.saving ?? false,
    issue: draft?.issue ?? null,
    changedFields: Object.keys(draft?.changes ?? {}) as ArticleDraftField[],
    setName: (name: string) => update({ name }),
    setEan: (ean: string) => update({ ean }),
    setCategories: (categoryIds: string[]) => update({ categoryIds }),
    discard,
    rebase,
    loadLatest,
    save,
  };
}

export type ArticleDraft = ReturnType<typeof useArticleDraft>;

/** Both Inventory surfaces resolve and save the draft through the same HTTP contract. */
export function useInventoryArticleDraft(
  detail: ArticleDetail | null,
  options: Pick<DraftAdapter, "scopeKey" | "articleId" | "onSaved"> & {
    base: string;
  },
) {
  const { base, ...adapter } = options;
  return useArticleDraft(detail, {
    ...adapter,
    save: (id, patch) => patchArticle(base, id, patch),
    load: (id) => api<ArticleDetail>(articlePath(base, id)),
  });
}
