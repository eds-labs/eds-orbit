import { useSyncExternalStore } from "react";
import { ApiError, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  InheritedRelationKind,
  RelationKind,
  RelationKindView,
  RelationView,
} from "../../../../../packages/schemas/src/inventory-relations.ts";

export const inheritedKinds = [
  "accessory",
  "cross_sell",
  "up_sell",
] satisfies InheritedRelationKind[];
export const relationKinds = [
  "accessory",
  "spare_part",
  "alternative",
  "cross_sell",
  "up_sell",
  "compatible",
] satisfies RelationKind[];

export function isInheritedKind(
  kind: RelationKindView,
): kind is InheritedRelationKind {
  return inheritedKinds.some((value) => value === kind);
}

export function relationPath(
  base: string,
  owner: "articles" | "variant-groups",
  id: string,
) {
  return `${base}/${owner}/${encodeURIComponent(id)}/relations`;
}

type RelationFields = Pick<RelationView, "own" | "replaceKinds" | "exclusions">;
type RelationDraftState = RelationFields &
  Pick<RelationView, "version" | "groupVersion"> & {
    kind: RelationKind;
    saving: boolean;
    error: string | null;
  };

const drafts = new Map<string, RelationDraftState>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish(key: string, draft: RelationDraftState | null) {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  for (const listener of listeners) listener();
}

export function relationConflict(locale: Locale) {
  return locale === "de"
    ? "Der Artikel, die Variantengruppe oder eine Beziehung wurde geändert. Prüfe den aktuellen Stand. Dein Entwurf ist erhalten."
    : "The article, variant group or one of its relationships changed. Review the current data. Your draft is still here.";
}

export function useRelationDraft({
  scopeKey,
  path,
  locale,
  write,
  onChanged,
}: {
  scopeKey: string;
  path: string | null;
  locale: Locale;
  write: boolean;
  onChanged: (previousVersion: number, version: number) => void;
}) {
  const key = path ? `${scopeKey}:${path}` : null;
  const local = useSyncExternalStore(
    subscribe,
    () => (key ? (drafts.get(key) ?? null) : null),
    () => null,
  );
  function update(
    view: RelationView,
    kind: RelationKind,
    patch: Partial<RelationFields>,
  ) {
    if (!key || !write) return;
    const existing = drafts.get(key);
    if (existing?.saving) return;
    publish(key, {
      ...(existing ?? {
        own: view.own,
        replaceKinds: view.replaceKinds,
        exclusions: view.exclusions,
        version: view.version,
        groupVersion: view.groupVersion,
      }),
      ...patch,
      kind,
      saving: false,
      error: existing?.error ?? null,
    });
  }
  function discard() {
    if (key && !drafts.get(key)?.saving) publish(key, null);
  }
  function advanceRevision(previousVersion: number, version: number) {
    if (!key) return;
    const draft = drafts.get(key);
    // Only a confirmed master-data write from this editor may advance its own sibling draft.
    if (
      draft &&
      !draft.saving &&
      !draft.error &&
      draft.version === previousVersion
    )
      publish(key, { ...draft, version });
  }
  async function save(): Promise<boolean> {
    if (!key || !path || !write) return false;
    const draft = drafts.get(key);
    if (!draft) return true;
    if (draft.saving) return false;
    publish(key, { ...draft, saving: true, error: null });
    try {
      const saved = await put<RelationView>(path, {
        version: draft.version,
        groupVersion: draft.groupVersion,
        entries: draft.own.map(({ kind, target, active, note }) => ({
          kind,
          targetId: target.id,
          active,
          note: note?.trim() || null,
        })),
        replaceKinds: draft.replaceKinds,
        exclusions: draft.exclusions,
      });
      publish(key, null);
      onChanged(draft.version, saved.version);
      return true;
    } catch (reason) {
      const conflict = reason instanceof ApiError && reason.status === 409;
      publish(key, {
        ...draft,
        saving: false,
        error: conflict
          ? relationConflict(locale)
          : locale === "de"
            ? "Die Beziehungen konnten nicht gespeichert werden. Prüfe Zielartikel und Hinweise."
            : "The relationships could not be saved. Check the target articles and notes.",
      });
      return false;
    }
  }
  return {
    local,
    dirty: local !== null,
    saving: local?.saving ?? false,
    update,
    discard,
    save,
    advanceRevision,
  };
}

export type RelationDraft = ReturnType<typeof useRelationDraft>;
