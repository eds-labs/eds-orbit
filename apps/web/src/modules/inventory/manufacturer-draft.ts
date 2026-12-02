import { useSyncExternalStore } from "react";
import { patch, ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  directoryError,
  type DirectoryChanges,
  type DirectoryRecord,
} from "./manufacturer-api";

type DraftState = {
  source: DirectoryRecord;
  changes: DirectoryChanges;
  saving: boolean;
  error: string | null;
  conflicted: boolean;
  ownerLabel?: string;
};
const drafts = new Map<string, DraftState>();
const observers = new Set<() => void>();

function subscribe(listener: () => void) {
  observers.add(listener);
  return () => {
    observers.delete(listener);
  };
}
function setDraft(key: string, value: DraftState | null) {
  if (value) drafts.set(key, value);
  else drafts.delete(key);
  for (const listener of observers) listener();
}

type DraftKey = keyof DirectoryChanges;
function sameValue(left: unknown, right: unknown) {
  return (
    left === right ||
    (Array.isArray(left) &&
      Array.isArray(right) &&
      JSON.stringify(left) === JSON.stringify(right))
  );
}
const optional = (value: string | null | undefined) => value?.trim() || null;

function normalized(changes: DirectoryChanges): DirectoryChanges {
  const clean = { ...changes };
  if (clean.displayName !== undefined)
    clean.displayName = optional(clean.displayName);
  if (clean.name !== undefined) clean.name = clean.name.trim();
  if (clean.website !== undefined) clean.website = optional(clean.website);
  if (clean.description !== undefined)
    clean.description = optional(clean.description);
  if (clean.addresses) {
    clean.addresses = clean.addresses.map((row) => ({
      ...row,
      street: row.street.trim(),
      houseNumber: optional(row.houseNumber),
      extra: optional(row.extra),
      postalCode: row.postalCode.trim(),
      city: row.city.trim(),
      region: optional(row.region),
      countryCode: row.countryCode.trim().toUpperCase(),
    }));
  }
  if (clean.contacts) {
    clean.contacts = clean.contacts.map((row) => ({
      ...row,
      name: optional(row.name),
      department: optional(row.department),
      jobTitle: optional(row.jobTitle),
      email: optional(row.email),
      phone: optional(row.phone),
    }));
  }
  return clean;
}

function validation(changes: DirectoryChanges, locale: Locale): string | null {
  const de = locale === "de";
  if (changes.name === "")
    return de ? "Gib einen Markennamen ein." : "Enter a brand name.";
  if (changes.website) {
    try {
      const url = new URL(changes.website);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        return de
          ? "Gib eine vollständige HTTP- oder HTTPS-Adresse ein."
          : "Enter a full HTTP or HTTPS address.";
    } catch {
      return de
        ? "Gib eine vollständige HTTP- oder HTTPS-Adresse ein."
        : "Enter a full HTTP or HTTPS address.";
    }
  }
  if (
    changes.addresses?.some(
      (row) =>
        !row.street ||
        !row.postalCode ||
        !row.city ||
        !/^[A-Z]{2}$/.test(row.countryCode),
    )
  )
    return de
      ? "Prüfe Straße, Postleitzahl, Ort und Ländercode jeder Adresse."
      : "Review the street, postal code, city and country code of each address.";
  if (changes.contacts?.some((row) => !row.name && !row.email && !row.phone))
    return de
      ? "Jeder Kontakt braucht einen Namen, eine E-Mail-Adresse oder eine Telefonnummer."
      : "Enter a name, email or phone number for each contact.";
  if (
    changes.contacts?.some(
      ({ email }) => email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
    )
  )
    return de
      ? "Prüfe die E-Mail-Adressen der Kontakte."
      : "Review the contact email addresses.";
  return null;
}

export function useDirectoryDraft({
  key,
  path,
  record,
  locale,
  onSaved,
}: {
  key: string;
  path: string | null;
  record: DirectoryRecord | null;
  locale: Locale;
  onSaved: (record: DirectoryRecord) => void;
}) {
  const draft = useSyncExternalStore(
    subscribe,
    () => drafts.get(key) ?? null,
    () => null,
  );

  function set<K extends DraftKey>(
    field: K,
    value: DirectoryChanges[K],
    ownerLabel?: string,
  ) {
    const current = drafts.get(key);
    if (!record || current?.saving) return;
    const source = current?.source ?? record;
    const changes = { ...current?.changes };
    const previous = (source as DirectoryChanges)[field];
    if (sameValue(value, previous)) delete changes[field];
    else changes[field] = value;
    setDraft(
      key,
      Object.keys(changes).length
        ? {
            source,
            changes,
            saving: false,
            error: current?.conflicted ? current.error : null,
            conflicted: current?.conflicted ?? false,
            ownerLabel:
              field === "ownerPartnerId" ? ownerLabel : current?.ownerLabel,
          }
        : null,
    );
  }

  function discard() {
    if (!drafts.get(key)?.saving) setDraft(key, null);
  }

  async function save(): Promise<boolean> {
    const current = drafts.get(key);
    if (!path || !current) return true;
    if (current.saving || current.conflicted) return false;
    const changes = normalized(current.changes);
    const invalid = validation(changes, locale);
    if (invalid) {
      setDraft(key, { ...current, error: invalid });
      return false;
    }
    setDraft(key, { ...current, saving: true, error: null });
    try {
      const saved = await patch<DirectoryRecord>(path, {
        ...changes,
        version: current.source.version,
      });
      onSaved(saved);
      setDraft(key, null);
      return true;
    } catch (error) {
      setDraft(key, {
        ...current,
        saving: false,
        error: directoryError(error, locale),
        conflicted:
          error instanceof ApiError && error.code === "VERSION_CONFLICT",
      });
      return false;
    }
  }

  const source = draft?.source ?? record;
  return {
    detail: source
      ? ({ ...source, ...draft?.changes } as DirectoryRecord)
      : null,
    error: draft?.error ?? null,
    conflicted: draft?.conflicted ?? false,
    ownerLabel: draft?.ownerLabel,
    dirty: draft !== null,
    saving: draft?.saving ?? false,
    willDeactivate: Boolean(source?.active && draft?.changes.active === false),
    set,
    save,
    discard,
  };
}

export type DirectoryDraft = ReturnType<typeof useDirectoryDraft>;
