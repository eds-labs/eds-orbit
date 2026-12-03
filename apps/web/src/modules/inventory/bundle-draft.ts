import { useState, useSyncExternalStore } from "react";
import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  activateBundle,
  bundleMessage,
  bundleViewPath,
  saveBundle,
  type BomInput,
  type BomVersion,
  type BomView,
} from "./bundle-api";
import { useInventoryQuery } from "./use-inventory-query";

export type ComponentEdit = BomInput["components"][number] & {
  sku: string;
  name: string;
  baseUnitCode: string;
};

type BundleFields = {
  description: string;
  validUntil: string;
  components: ComponentEdit[];
};
type Draft = BundleFields & {
  revision?: number;
  saving: boolean;
  error: string | null;
};

const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(key: string, value: Draft | null) {
  if (value) drafts.set(key, value);
  else drafts.delete(key);
  for (const listener of listeners) listener();
}

function versionFields(
  version: BomVersion | undefined,
  keepIds: boolean,
): BundleFields {
  return {
    description: version?.description ?? "",
    validUntil: version?.validUntil?.slice(0, 10) ?? "",
    components:
      version?.components.map((row) => ({
        ...(keepIds ? { id: row.id } : {}),
        articleId: row.articleId,
        sku: row.sku,
        name: row.name,
        quantity: row.quantity,
        unitCode: row.unitCode,
        baseUnitCode: row.baseUnitCode,
        note: row.note,
      })) ?? [],
  };
}

export function useBundleDraft({
  articleId,
  bundle,
  scopeKey,
  base,
  location,
  locale,
  write,
  onChanged,
}: {
  articleId: string | null;
  bundle: boolean;
  scopeKey: string;
  base: string;
  location: string;
  locale: Locale;
  write: boolean;
  onChanged: () => void;
}) {
  const key = articleId ? scopeKey + ":" + articleId : null;
  const [locationOverride, setLocationOverride] = useState<{
    key: string | null;
    context: string;
    value: string;
  }>();
  const currentLocation =
    locationOverride?.key === key && locationOverride.context === location
      ? locationOverride.value
      : location;
  const query = useInventoryQuery<BomView>(
    articleId && bundle
      ? bundleViewPath(base, articleId, currentLocation)
      : null,
  );
  const local = useSyncExternalStore(
    subscribe,
    () => (key ? (drafts.get(key) ?? null) : null),
    () => null,
  );
  const bom = query.data;
  const currentDraft = bom?.versions.find(
    ({ id }) => id === bom.draftVersionId,
  );
  const active = bom?.versions.find(({ id }) => id === bom.activeVersionId);
  const historical = bom?.versions.find(
    ({ status }) => status === "historical",
  );
  const fields =
    local ??
    versionFields(currentDraft ?? active ?? historical, !!currentDraft);
  const [activation, setActivation] = useState<{
    key: string;
    pending: boolean;
    issue: string | null;
  }>();
  const activating = activation?.key === key && activation.pending;
  const activationError = activation?.key === key ? activation.issue : null;
  const stale =
    !!local && !!query.fresh && local.revision !== currentDraft?.revision;

  function update(patch: Partial<BundleFields>) {
    if (!key || !write || activating) return;
    const existing = drafts.get(key);
    if (existing?.saving) return;
    const next = {
      ...(existing ?? fields),
      ...patch,
      revision: existing ? existing.revision : currentDraft?.revision,
      saving: false,
      error: null,
    };
    publish(key, next);
  }

  function discard() {
    if (key && !drafts.get(key)?.saving) publish(key, null);
  }

  async function save(): Promise<boolean> {
    if (!key || !articleId || !write || activating) return false;
    const draft = drafts.get(key);
    if (!draft) return true;
    if (draft.saving || stale) return false;
    publish(key, { ...draft, saving: true, error: null });
    try {
      await saveBundle(base, articleId, {
        version: draft.revision,
        description: draft.description.trim() || null,
        validUntil: draft.validUntil || null,
        components: draft.components.map(
          ({ id, articleId, quantity, unitCode, note }) => ({
            id,
            articleId,
            quantity: quantity.trim().replace(",", "."),
            unitCode,
            note: note?.trim() || null,
          }),
        ),
      });
      publish(key, null);
      query.refresh();
      onChanged();
      return true;
    } catch (error) {
      publish(key, {
        ...draft,
        saving: false,
        error: bundleMessage(
          error instanceof ApiError ? error.code : "",
          locale,
        ),
      });
      return false;
    }
  }

  async function activate() {
    if (
      !key ||
      !articleId ||
      !query.fresh ||
      !currentDraft ||
      local ||
      !write ||
      activating
    )
      return false;
    setActivation({ key, pending: true, issue: null });
    try {
      await activateBundle(base, articleId, currentDraft.revision);
      setActivation({ key, pending: false, issue: null });
      query.refresh();
      onChanged();
      return true;
    } catch (error) {
      setActivation({
        key,
        pending: false,
        issue: bundleMessage(
          error instanceof ApiError ? error.code : "",
          locale,
        ),
      });
      query.refresh();
      return false;
    }
  }

  return {
    query,
    fields,
    active,
    currentDraft,
    dirty: !!local,
    saving: !!local?.saving || activating,
    error: stale
      ? bundleMessage("INVENTORY_BOM_REVISION_CONFLICT", locale)
      : (local?.error ?? activationError),
    stale,
    update,
    discard,
    save,
    activate,
    setLocation: (value: string) =>
      setLocationOverride({ key, context: location, value }),
  };
}

export type BundleDraft = ReturnType<typeof useBundleDraft>;
