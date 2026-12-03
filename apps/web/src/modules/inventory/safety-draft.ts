import { useSyncExternalStore } from "react";
import type { z } from "zod";
import { ApiError, post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  safetyDeclarationEdit,
  safetySettingsEdit,
  safetyWarningEdit,
  type SafetySettings,
  type SafetyArticle,
} from "../../../../../packages/schemas/src/inventory-safety.ts";

export function safetyPath(base: string, articleId: string) {
  return `${base}/articles/${encodeURIComponent(articleId)}/safety`;
}

export type SafetyPane =
  | "identity"
  | "responsible"
  | "warnings"
  | "declarations"
  | "registrations"
  | "batteries"
  | "transport"
  | "energy"
  | "restrictions"
  | "recalls"
  | "check";

export type WarningEdit = Omit<z.output<typeof safetyWarningEdit>, "version">;
export type DeclarationEdit = Omit<
  z.input<typeof safetyDeclarationEdit>,
  "version"
>;
type Edit = (
  | {
      kind: "settings";
      value: SafetySettings;
      pane: "identity" | "responsible" | "warnings" | "declarations";
      contact?: SafetyArticle["resolvedResponsible"];
    }
  | { kind: "warning"; value: WarningEdit }
  | {
      kind: "declaration";
      value: DeclarationEdit;
      labels?: Record<string, string>;
    }
  | { kind: "archive"; id: string }
  | {
      kind: "external";
      pane: SafetyPane;
      path: string;
      method: "PUT" | "POST";
      revision: "article" | "number" | "independent";
      value: unknown;
      body: (version: number) => object | null;
    }
) & { key: string };
type DraftState = {
  version: number;
  edits: Edit[];
  saving: boolean;
  error: "conflict" | "invalid" | "restricted" | "failed" | null;
  failedEdit?: Edit["key"];
};
const drafts = new Map<string, DraftState>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish(key: string, value: DraftState | null) {
  if (value) drafts.set(key, value);
  else drafts.delete(key);
  for (const listener of listeners) listener();
}

export function safetyDraftError(error: DraftState["error"], locale: Locale) {
  const de = locale === "de";
  switch (error) {
    case "conflict":
      return de
        ? "Der Artikel wurde inzwischen geändert. Dein Entwurf ist erhalten. Prüfe den aktuellen Artikelstand, bevor du erneut bearbeitest."
        : "The article changed in the meantime. Your draft is still here. Review the current article before editing again.";
    case "invalid":
      return de
        ? "Prüfe die Pflichtangaben und den Geltungsbereich der markierten Änderung."
        : "Check the required fields and coverage of the indicated change.";
    case "restricted":
      return de
        ? "Für diese Änderung fehlen die Artikel-, Kontakt- oder Dateirechte."
        : "This change requires access to the article, contact, or file.";
    case "failed":
      return de
        ? "Die Änderung konnte nicht gespeichert werden. Versuche es erneut."
        : "The change could not be saved. Try again.";
    default:
      return null;
  }
}

function payload(edit: Edit, version: number) {
  if (edit.kind === "archive") return { version };
  if (edit.kind === "external") return edit.body(version);
  const schema =
    edit.kind === "settings"
      ? safetySettingsEdit
      : edit.kind === "warning"
        ? safetyWarningEdit
        : safetyDeclarationEdit;
  const parsed = schema.safeParse({ ...edit.value, version });
  return parsed.success ? parsed.data : null;
}

export function useSafetyDraft({
  scopeKey,
  path,
  write,
  onChanged,
}: {
  scopeKey: string;
  path: string | null;
  write: boolean;
  onChanged: (previous: number, version: number) => void;
}) {
  const key = path ? `${scopeKey}:${path}` : null;
  const local = useSyncExternalStore(
    subscribe,
    () => (key ? (drafts.get(key) ?? null) : null),
    () => null,
  );
  function update(version: number, edit: Edit) {
    if (!key || !write) return;
    const existing = drafts.get(key);
    if (existing?.saving) return;
    const edits = existing?.edits ?? [];
    const replace = edits.findIndex((previous) => previous.key === edit.key);
    publish(key, {
      version: existing?.version ?? version,
      edits:
        replace < 0
          ? [...edits, edit]
          : edits.map((previous, index) =>
              index === replace ? edit : previous,
            ),
      saving: false,
      error: existing?.error === "conflict" ? "conflict" : null,
      failedEdit:
        existing?.error === "conflict" ? existing.failedEdit : undefined,
    });
  }
  function undo(editKey: string) {
    if (!key || !write) return;
    const existing = drafts.get(key);
    if (!existing || existing.saving) return;
    const edits = existing.edits.filter((edit) => edit.key !== editKey);
    publish(key, edits.length ? { ...existing, edits } : null);
  }
  function discard() {
    if (key && !drafts.get(key)?.saving) publish(key, null);
  }
  function advanceRevision(previous: number, version: number) {
    if (!key) return;
    const existing = drafts.get(key);
    if (existing?.version === previous && !existing.saving && !existing.error)
      publish(key, { ...existing, version });
  }
  async function save(
    onConfirmed?: (view: SafetyArticle) => void,
  ): Promise<boolean> {
    if (!key || !path || !write) return false;
    const existing = drafts.get(key);
    if (!existing) return true;
    if (existing.saving || existing.error === "conflict") return false;
    const invalid = existing.edits.find(
      (edit) => payload(edit, existing.version) === null,
    );
    if (invalid) {
      publish(key, { ...existing, error: "invalid", failedEdit: invalid.key });
      return false;
    }
    let version = existing.version;
    let pending = existing.edits;
    publish(key, {
      ...existing,
      saving: true,
      error: null,
      failedEdit: undefined,
    });
    try {
      // Each request is atomic. Remove confirmed edits immediately so a later
      // failure or retry cannot create a second warning revision or declaration.
      for (const edit of existing.edits) {
        const previous = version;
        const body = payload(edit, previous);
        if (edit.kind === "external") {
          const request = edit.method === "PUT" ? put : post;
          if (edit.revision === "article") {
            const result = await request<SafetyArticle>(edit.path, body);
            version = result.version;
            onConfirmed?.(result);
          } else if (edit.revision === "number") {
            const result = await request<{ version: number }>(edit.path, body);
            version = result.version;
          } else {
            await request<unknown>(edit.path, body);
          }
          if (version !== previous) onChanged(previous, version);
        } else {
          const destination =
            edit.kind === "warning"
              ? `${path}/warnings`
              : edit.kind === "declaration"
                ? `${path}/declarations`
                : edit.kind === "archive"
                  ? `${path}/declarations/${encodeURIComponent(edit.id)}/archive`
                  : path;
          const result = await (
            edit.kind === "settings" ? put : post
          )<SafetyArticle>(destination, body);
          version = result.version;
          onConfirmed?.(result);
          onChanged(previous, version);
        }
        pending = pending.slice(1);
      }
      publish(key, null);
      return true;
    } catch (reason) {
      const status = reason instanceof ApiError ? reason.status : undefined;
      const error =
        status === 409 || status === 412
          ? "conflict"
          : status === 401 || status === 403 || status === 404
            ? "restricted"
            : status === 400 || status === 422
              ? "invalid"
              : "failed";
      publish(key, {
        ...existing,
        version,
        edits: pending,
        saving: false,
        error,
        failedEdit: pending[0]?.key,
      });
      return false;
    }
  }
  return {
    local,
    dirty: local !== null,
    saving: local?.saving ?? false,
    update,
    undo,
    discard,
    save,
    advanceRevision,
  };
}

export type SafetyDraft = ReturnType<typeof useSafetyDraft>;
