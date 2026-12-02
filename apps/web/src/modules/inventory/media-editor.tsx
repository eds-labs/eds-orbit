"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { patch, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { languageName } from "@/platform/project-settings/catalog";
import type { ContentLanguageConfig } from "../../../../../packages/schemas/src/inventory-content.ts";
import { uploadInventoryFile } from "./inventory-file-upload";
import { InventoryRequestError } from "./inventory-request-error";
import {
  assignmentPath,
  mediaError,
  mediaFileTypes,
  mediaRoleLabel,
  mediaRoles,
  mediaTypeLabel,
  type MediaAssignment,
  type MediaKind,
  type MediaLibraryEntry,
  type MediaMetadata,
  type MediaRole,
  type MediaVisibility,
} from "./media-api";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./media-panel.module.css";

type Localize = (de: string, en: string) => string;

export function MediaModal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  // Category media and the shared article editor can themselves be in forms.
  return createPortal(
    <Modal title={title} onClose={close} wide>
      {children}
    </Modal>,
    document.body,
  );
}

export type EditMedia =
  | { action: "upload" | "reuse" | "external"; kind: MediaKind }
  | { action: "edit" | "replace"; item: MediaAssignment };

type VersionFields = {
  label: string;
  language: string;
  issuedOn: string;
  validFrom: string;
  validUntil: string;
  issuer: string;
  changeNote: string;
};

function LanguageSelect({
  id,
  value,
  onChange,
  locale,
  options,
  empty,
}: {
  id: string;
  value: string;
  onChange: (locale: string) => void;
  locale: Locale;
  options: string[];
  empty?: string;
}) {
  return (
    <select
      id={id}
      className="input"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {empty && <option value="">{empty}</option>}
      {options.map((code) => (
        <option key={code} value={code}>
          {languageName(code, locale)} ({code})
        </option>
      ))}
    </select>
  );
}

function MetadataFields({
  id,
  rows,
  kind,
  locale,
  languages,
  onChange,
  L,
}: {
  id: string;
  rows: MediaMetadata[];
  kind: MediaKind;
  locale: Locale;
  languages: ContentLanguageConfig;
  onChange: (rows: MediaMetadata[]) => void;
  L: Localize;
}) {
  const [picked, setPicked] = useState(languages.defaultLanguage);
  const fields = rows.find(({ locale }) => locale === picked) ?? {
    locale: picked,
  };
  function edit(update: Partial<MediaMetadata>) {
    const next = { ...fields, ...update };
    const kept = rows.filter(({ locale }) => locale !== picked);
    if (next.title || next.alt || next.description || next.decorative)
      kept.push(next);
    onChange(kept);
  }
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id + "-metadata-language"}>
          {L("Sprache der Medieninformationen", "Media information language")}
        </FieldLabel>
        <LanguageSelect
          id={id + "-metadata-language"}
          value={picked}
          options={languages.languages}
          onChange={setPicked}
          locale={locale}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={id + "-title"}>{L("Titel", "Title")}</FieldLabel>
        <Input
          id={id + "-title"}
          maxLength={240}
          value={fields.title ?? ""}
          onChange={(event) =>
            edit({ title: event.currentTarget.value || undefined })
          }
        />
      </Field>
      {kind === "image" && (
        <>
          <Field>
            <FieldLabel htmlFor={id + "-alt"}>
              {L("Alt-Text", "Alt text")}
            </FieldLabel>
            <Input
              id={id + "-alt"}
              maxLength={500}
              value={fields.alt ?? ""}
              disabled={fields.decorative}
              onChange={(event) =>
                edit({ alt: event.currentTarget.value || undefined })
              }
            />
          </Field>
          <label className={styles.actions}>
            <input
              type="checkbox"
              checked={fields.decorative ?? false}
              onChange={(event) => {
                const decorative = event.currentTarget.checked;
                edit({ decorative, ...(decorative && { alt: undefined }) });
              }}
            />
            {L("Dekoratives Bild", "Decorative image")}
          </label>
        </>
      )}
      <Field>
        <FieldLabel htmlFor={id + "-description"}>
          {L("Beschreibung", "Description")}
        </FieldLabel>
        <Textarea
          id={id + "-description"}
          rows={3}
          maxLength={2000}
          value={fields.description ?? ""}
          onChange={(event) =>
            edit({ description: event.currentTarget.value || undefined })
          }
        />
      </Field>
    </>
  );
}

function BinaryFields({
  id,
  value,
  onChange,
  languages,
  locale,
  kind,
  L,
}: {
  id: string;
  value: VersionFields;
  onChange: (patch: Partial<VersionFields>) => void;
  languages: ContentLanguageConfig;
  locale: Locale;
  kind: MediaKind;
  L: Localize;
}) {
  return (
    <>
      <div className={styles.fields}>
        <Field>
          <FieldLabel htmlFor={id + "-label"}>
            {L("Versionsbezeichnung", "Version label")}
          </FieldLabel>
          <Input
            id={id + "-label"}
            maxLength={80}
            value={value.label}
            onChange={(event) => onChange({ label: event.currentTarget.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "-language"}>
            {L("Dateisprache", "File language")}
          </FieldLabel>
          <LanguageSelect
            id={id + "-language"}
            value={value.language}
            onChange={(language) => onChange({ language })}
            locale={locale}
            options={languages.languages}
            empty={L("Sprachneutral", "Language-neutral")}
          />
        </Field>
        {kind === "document" && (
          <>
            <Field>
              <FieldLabel htmlFor={id + "-issued"}>
                {L("Ausstellungsdatum", "Issue date")}
              </FieldLabel>
              <Input
                type="date"
                id={id + "-issued"}
                value={value.issuedOn}
                onChange={(event) =>
                  onChange({ issuedOn: event.currentTarget.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-issuer"}>
                {L("Aussteller oder Quelle", "Issuer or source")}
              </FieldLabel>
              <Input
                id={id + "-issuer"}
                maxLength={240}
                value={value.issuer}
                onChange={(event) =>
                  onChange({ issuer: event.currentTarget.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-from"}>
                {L("Gültig ab", "Valid from")}
              </FieldLabel>
              <Input
                type="date"
                id={id + "-from"}
                value={value.validFrom}
                onChange={(event) =>
                  onChange({ validFrom: event.currentTarget.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-until"}>
                {L("Gültig bis", "Valid until")}
              </FieldLabel>
              <Input
                type="date"
                id={id + "-until"}
                min={value.validFrom || undefined}
                value={value.validUntil}
                onChange={(event) =>
                  onChange({ validUntil: event.currentTarget.value })
                }
              />
            </Field>
          </>
        )}
      </div>
      <Field>
        <FieldLabel htmlFor={id + "-change-note"}>
          {L("Änderungsvermerk", "Revision note")}
        </FieldLabel>
        <Textarea
          id={id + "-change-note"}
          rows={2}
          maxLength={2000}
          value={value.changeNote}
          onChange={(event) =>
            onChange({ changeNote: event.currentTarget.value })
          }
        />
      </Field>
    </>
  );
}

function versionQuery(fields: VersionFields) {
  const { label, ...rest } = fields;
  const query = new URLSearchParams();
  if (label.trim()) query.set("versionLabel", label.trim());
  for (const [key, value] of Object.entries(rest)) {
    if (value.trim()) query.set(key, value.trim());
  }
  return query;
}

export function MediaEditor({
  edit,
  path,
  locale,
  languages,
  posterChoices,
  onClose,
  onChanged,
}: {
  edit: EditMedia;
  path: string;
  locale: Locale;
  languages: ContentLanguageConfig;
  posterChoices: { id: string; label: string }[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const item = "item" in edit ? edit.item : null;
  const kind = "kind" in edit ? edit.kind : edit.item.kind;
  const selectsPoster = edit.action === "edit" && kind === "video";
  const library = useInventoryQuery<{ items: MediaLibraryEntry[] }>(
    edit.action === "reuse" || selectsPoster ? path + "/library" : null,
  );
  const [role, setRole] = useState<MediaRole>(
    item?.role ?? mediaRoles[kind][0],
  );
  const [metadata, setMetadata] = useState<MediaMetadata[]>(
    item?.metadata ?? [],
  );
  const [visibility, setVisibility] = useState<MediaVisibility>(
    item?.visibility ?? "internal",
  );
  const originalPoster = item?.poster?.assetId ?? "";
  const [posterAssetId, setPoster] = useState(originalPoster);
  const knownPosters = new Map(
    posterChoices.map(({ id, label }) => [id, label]),
  );
  for (const candidate of library.data?.items ?? []) {
    if (candidate.kind === "image")
      knownPosters.set(
        candidate.id,
        candidate.currentVersion.title ??
          candidate.currentVersion.file?.name ??
          L("Bild", "Image"),
      );
  }
  if (originalPoster && !knownPosters.has(originalPoster))
    knownPosters.set(
      originalPoster,
      L("Aktuelles Vorschaubild", "Current poster"),
    );
  const [files, setFiles] = useState<File[]>([]);
  const [reused, setReused] = useState("");
  const [external, setExternal] = useState("");
  const [title, setTitle] = useState("");
  const [binary, setBinary] = useState<VersionFields>(() => ({
    label: "",
    language: item?.currentVersion.language ?? "",
    issuedOn: "",
    validFrom: "",
    validUntil: "",
    issuer: "",
    changeNote: "",
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [uploaded, setUploaded] = useState(0);
  const modeTitle = {
    upload: L("Dateien hochladen", "Upload files"),
    reuse: L("Vorhandene Datei zuordnen", "Attach existing file"),
    external: L("Externes Video hinzufügen", "Add external video"),
    edit: L("Medieninformationen bearbeiten", "Edit media information"),
    replace: L("Dateiversion hinzufügen", "Add file version"),
  }[edit.action];
  const usesFile = edit.action === "upload" || edit.action === "replace";
  const canSave =
    !busy &&
    (usesFile
      ? files.length > 0
      : edit.action === "reuse"
        ? Boolean(reused)
        : edit.action === "external"
          ? Boolean(external.trim())
          : true);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!canSave) return;
    if (
      binary.validFrom &&
      binary.validUntil &&
      binary.validUntil < binary.validFrom
    ) {
      setError(
        L(
          "Das Gültigkeitsende muss auf oder nach dem Beginn liegen.",
          "Validity must end on or after the start date.",
        ),
      );
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      if (item && edit.action === "edit") {
        await patch(assignmentPath(path, item.id), {
          version: item.version,
          role,
          visibility,
          metadata,
          ...(selectsPoster &&
            posterAssetId !== originalPoster && {
              posterAssetId: posterAssetId || null,
            }),
        });
      } else if (edit.action === "external") {
        await post(path, { externalUrl: external.trim(), role, metadata });
      } else if (edit.action === "reuse") {
        await post(path, { assetId: reused, role, metadata });
      } else if (item && edit.action === "replace") {
        const file = files[0];
        if (!file) return;
        const query = versionQuery(binary);
        query.set("version", String(item.version));
        await uploadInventoryFile(
          `${assignmentPath(path, item.id)}/versions?${query}`,
          file,
        );
      } else {
        const query = versionQuery(binary);
        query.set("kind", kind);
        query.set("role", role);
        if (title.trim()) query.set("title", title.trim());
        for (const [index, file] of files.entries()) {
          await uploadInventoryFile(`${path}/upload?${query}`, file);
          setFiles(files.slice(index + 1));
          setUploaded((count) => count + 1);
        }
      }
      onChanged();
      onClose();
    } catch (reason) {
      setError(mediaError(reason, locale));
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <MediaModal
      title={modeTitle}
      close={() => {
        if (!busy) onClose();
      }}
    >
      <form className={styles.stack} onSubmit={(event) => void save(event)}>
        <fieldset className={styles.stack} disabled={busy}>
          <legend className="sr-only">{mediaTypeLabel(kind, locale)}</legend>
          {edit.action !== "replace" && (
            <Field>
              <FieldLabel htmlFor={id + "-role"}>
                {L("Verwendung", "Media role")}
              </FieldLabel>
              <select
                id={id + "-role"}
                className="input"
                value={role}
                onChange={(event) =>
                  setRole(event.currentTarget.value as MediaRole)
                }
              >
                {mediaRoles[kind].map((choice) => (
                  <option key={choice} value={choice}>
                    {mediaRoleLabel(choice, locale)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {edit.action === "replace" && (
            <p className="field-hint">
              {L(
                "Die neue Version wird zur aktuellen Fassung für alle Zuordnungen dieses Mediums.",
                "The new revision becomes current for every assignment to this media record.",
              )}
            </p>
          )}
          {usesFile && (
            <>
              <Field>
                <FieldLabel htmlFor={id + "-file"}>
                  {L("Datei auswählen", "Choose file")}
                </FieldLabel>
                <Input
                  id={id + "-file"}
                  type="file"
                  accept={mediaFileTypes[kind]}
                  multiple={edit.action === "upload" && kind === "image"}
                  onChange={(event) =>
                    setFiles(Array.from(event.currentTarget.files ?? []))
                  }
                />
                {uploaded > 0 && (
                  <p role="status">
                    {L(
                      `${uploaded} hochgeladen · ${files.length} ausstehend`,
                      `${uploaded} uploaded · ${files.length} remaining`,
                    )}
                  </p>
                )}
              </Field>
              {edit.action === "upload" && kind !== "image" && (
                <Field>
                  <FieldLabel htmlFor={id + "-title"}>
                    {L("Titel", "Title")}
                  </FieldLabel>
                  <Input
                    id={id + "-title"}
                    maxLength={240}
                    value={title}
                    onChange={(event) => setTitle(event.currentTarget.value)}
                  />
                </Field>
              )}
              <BinaryFields
                {...{ id, languages, locale, kind, L }}
                value={binary}
                onChange={(change) =>
                  setBinary((value) => ({ ...value, ...change }))
                }
              />
            </>
          )}
          {edit.action === "external" && (
            <Field>
              <FieldLabel htmlFor={id + "-url"}>
                {L("HTTPS-Adresse des Videos", "Video HTTPS URL")}
              </FieldLabel>
              <Input
                id={id + "-url"}
                type="url"
                required
                maxLength={500}
                value={external}
                placeholder="https://…"
                onChange={(event) => setExternal(event.currentTarget.value)}
              />
            </Field>
          )}
          {edit.action === "reuse" && (
            <>
              {library.loading && (
                <Loading
                  label={L(
                    "Projektbibliothek wird geladen …",
                    "Loading project library…",
                  )}
                />
              )}
              {library.error && (
                <InventoryRequestError
                  error={library.error}
                  retry={library.refresh}
                  locale={locale}
                />
              )}
              {library.data && (
                <Field>
                  <FieldLabel htmlFor={id + "-library"}>
                    {L(
                      "Berechtigte Dateien im Projekt",
                      "Available project files",
                    )}
                  </FieldLabel>
                  <select
                    id={id + "-library"}
                    className="input"
                    value={reused}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setReused(value);
                      const selected = library.data?.items.find(
                        ({ id }) => id === value,
                      );
                      if (selected) setRole(selected.role);
                    }}
                    required
                  >
                    <option value="">{L("Datei wählen", "Select file")}</option>
                    {library.data.items
                      .filter((item) => item.kind === kind)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.currentVersion.file?.name ??
                            mediaRoleLabel(item.role, locale)}{" "}
                          · {item.currentVersion.label}
                        </option>
                      ))}
                  </select>
                </Field>
              )}
            </>
          )}
          {selectsPoster && (
            <Field>
              <FieldLabel htmlFor={id + "-poster"}>
                {L("Video-Vorschaubild", "Video poster")}
              </FieldLabel>
              <select
                id={id + "-poster"}
                className="input"
                value={posterAssetId}
                onChange={(event) => setPoster(event.currentTarget.value)}
              >
                <option value="">{L("Ohne Vorschaubild", "No poster")}</option>
                {[...knownPosters].map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              {library.error && (
                <InventoryRequestError
                  error={library.error}
                  retry={library.refresh}
                  locale={locale}
                />
              )}
            </Field>
          )}
          {edit.action === "edit" && (
            <Field>
              <FieldLabel htmlFor={id + "-visibility"}>
                {L("Sichtbarkeit", "Visibility")}
              </FieldLabel>
              <select
                id={id + "-visibility"}
                className="input"
                value={visibility}
                onChange={(event) =>
                  setVisibility(event.currentTarget.value as MediaVisibility)
                }
              >
                <option value="internal">{L("Intern", "Internal")}</option>
                <option value="external">
                  {L("Extern vorgesehen", "Intended for external use")}
                </option>
              </select>
            </Field>
          )}
          {(edit.action === "edit" ||
            edit.action === "external" ||
            edit.action === "reuse") && (
            <MetadataFields
              {...{ id, kind, locale, languages, L }}
              rows={metadata}
              onChange={setMetadata}
            />
          )}
        </fieldset>
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={!canSave}>
            {busy ? L("Wird gespeichert …", "Saving…") : L("Speichern", "Save")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </MediaModal>
  );
}
