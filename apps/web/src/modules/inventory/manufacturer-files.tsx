import { useId, useState, type FormEvent } from "react";
import { Download, FileText } from "lucide-react";
import {
  Alert,
  Button,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api, ApiError, patch } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { directoryError, type DirectoryRecord } from "./manufacturer-api";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./manufacturer-workspace.module.css";

const logos = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const documents = ["application/pdf", "text/plain", ...logos];

function writeFile<T>(path: string, file: File) {
  return api<T>(path, {
    method: "POST",
    body: file,
    headers: {
      "Content-Type": "application/octet-stream",
      "x-file-type": file.type,
      "x-file-name": encodeURIComponent(file.name),
    },
  });
}

function uploadError(error: unknown, locale: Locale) {
  if (error instanceof ApiError) {
    if (error.status === 413)
      return locale === "de"
        ? "Die Datei überschreitet das Größenlimit."
        : "This file exceeds the upload limit.";
    if (error.status === 415 || error.code === "FILE_INVALID")
      return locale === "de"
        ? "Das Dateiformat wird nicht unterstützt."
        : "This file format is not supported.";
    if (error.code === "FILES_NOT_CONFIGURED")
      return locale === "de"
        ? "Die projektbezogene Dateiablage ist nicht verfügbar."
        : "Project file storage is unavailable.";
  }
  return directoryError(error, locale);
}

export function DirectoryLogo({
  record,
  path,
  decorative = false,
}: {
  record: Pick<DirectoryRecord, "logoFileId" | "name">;
  path: string;
  decorative?: boolean;
}) {
  if (!record.logoFileId) return null;
  return (
    // The authenticated Inventory route streams the file with no-store. Next's image optimizer must not proxy it.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={record.logoFileId}
      src={`/api${path}/logo`}
      className={styles.logo}
      alt={decorative ? "" : record.name}
      width={36}
      height={36}
      loading="lazy"
    />
  );
}

export function LogoEditor({
  record,
  path,
  write,
  disabled,
  locale,
  onChanged,
}: {
  record: DirectoryRecord;
  path: string;
  write: boolean;
  disabled: boolean;
  locale: Locale;
  onChanged: () => void;
}) {
  const de = locale === "de";
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [inputKey, resetInput] = useState(0);
  async function change(method: "POST" | "DELETE") {
    if (busy || disabled) return;
    if (method === "POST" && (!file || !logos.includes(file.type))) return;
    setBusy(true);
    setNotice(null);
    const url = `${path}/logo?version=${record.version}`;
    try {
      if (method === "POST" && file) await writeFile(url, file);
      if (method === "DELETE") await api(url, { method: "DELETE" });
      setFile(null);
      setRemoving(false);
      resetInput((key) => key + 1);
      onChanged();
    } catch (error) {
      setNotice(uploadError(error, locale));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.stack} aria-label="Logo">
      <DirectoryLogo record={record} path={path} />
      {write && (
        <>
          <div className={styles.field}>
            <FieldLabel htmlFor={id}>
              {de ? "Logo-Datei" : "Logo file"}
            </FieldLabel>
            <Input
              type="file"
              key={inputKey}
              id={id}
              accept={logos.join(",")}
              disabled={busy || disabled}
              onChange={(event) => {
                const chosen = event.currentTarget.files?.[0] ?? null;
                setFile(chosen);
                setNotice(
                  chosen && !logos.includes(chosen.type)
                    ? de
                      ? "Wähle ein PNG-, JPEG-, WebP- oder GIF-Bild."
                      : "Choose a PNG, JPEG, WebP or GIF image."
                    : null,
                );
              }}
            />
          </div>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              disabled={!file || !logos.includes(file.type) || busy || disabled}
              onClick={() => void change("POST")}
            >
              {de ? "Logo hochladen" : "Upload logo"}
            </Button>
            {record.logoFileId && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy || disabled}
                onClick={() => {
                  setNotice(null);
                  setRemoving(true);
                }}
              >
                {de ? "Logo entfernen" : "Remove logo"}
              </Button>
            )}
          </div>
        </>
      )}
      {notice && !removing && <Alert kind="error">{notice}</Alert>}
      {removing && (
        <Modal
          title={de ? "Logo entfernen" : "Remove logo"}
          onClose={() => {
            if (!busy) {
              setNotice(null);
              setRemoving(false);
            }
          }}
        >
          {notice && <Alert kind="error">{notice}</Alert>}
          <div className={styles.actions}>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void change("DELETE")}
            >
              {de ? "Entfernen" : "Remove"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setRemoving(false)}
            >
              {de ? "Abbrechen" : "Cancel"}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}

type DocumentKind = "catalog" | "technical" | "warranty" | "other";
type DocumentFields = {
  kind: DocumentKind;
  label: string;
  validFrom: string | null;
  validUntil: string | null;
};
type ManufacturerDocument = DocumentFields & {
  id: string;
  version: number;
  file: { name: string | null; mime: string; size: number };
};
const documentKinds: DocumentKind[] = [
  "catalog",
  "technical",
  "warranty",
  "other",
];
const kindLabels = {
  catalog: { de: "Katalog", en: "Catalog" },
  technical: { de: "Technische Unterlagen", en: "Technical documentation" },
  warranty: { de: "Garantie", en: "Warranty" },
  other: { de: "Sonstiges", en: "Other" },
} satisfies Record<DocumentKind, Record<Locale, string>>;

function DocumentForm({
  path,
  version,
  item,
  warranty,
  locale,
  onClose,
  onChanged,
}: {
  path: string;
  version: number;
  item: ManufacturerDocument | null;
  warranty: boolean;
  locale: Locale;
  onClose: () => void;
  onChanged: (recordChanged: boolean) => void;
}) {
  const de = locale === "de";
  const id = useId();
  const [input, setInput] = useState<DocumentFields>(
    item
      ? {
          kind: item.kind,
          label: item.label,
          validFrom: item.validFrom,
          validUntil: item.validUntil,
        }
      : {
          kind: warranty ? "warranty" : "catalog",
          label: "",
          validFrom: null,
          validUntil: null,
        },
  );
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !input.label.trim()) return;
    if (
      input.validFrom &&
      input.validUntil &&
      input.validUntil < input.validFrom
    ) {
      setError(
        de
          ? "Das Gültigkeitsende muss auf oder nach dem Beginn liegen."
          : "Validity must end on or after the start date.",
      );
      return;
    }
    if (!item && (!file || !documents.includes(file.type))) {
      setError(
        de
          ? "Wähle eine PDF-, Text- oder Bilddatei."
          : "Choose a PDF, text or image file.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const fields = { ...input, label: input.label.trim() };
      if (item)
        await patch(`${path}/${encodeURIComponent(item.id)}`, {
          ...fields,
          version: item.version,
        });
      else if (file) {
        const query = new URLSearchParams({
          version: String(version),
          kind: input.kind,
          label: fields.label,
        });
        if (input.validFrom) query.set("validFrom", input.validFrom);
        if (input.validUntil) query.set("validUntil", input.validUntil);
        await writeFile(`${path}?${query}`, file);
      }
      onChanged(!item);
    } catch (reason) {
      setError(uploadError(reason, locale));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={
        item
          ? de
            ? "Dokument bearbeiten"
            : "Edit document"
          : de
            ? "Dokument hochladen"
            : "Upload document"
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className={styles.stack} onSubmit={(event) => void submit(event)}>
        <div className={styles.field}>
          <FieldLabel htmlFor={`${id}-label`}>
            {de ? "Bezeichnung" : "Label"}
          </FieldLabel>
          <Input
            id={`${id}-label`}
            maxLength={160}
            required
            value={input.label}
            onChange={(event) =>
              setInput({ ...input, label: event.currentTarget.value })
            }
          />
        </div>
        <div className={styles.field}>
          <FieldLabel htmlFor={`${id}-kind`}>
            {de ? "Dokumenttyp" : "Document type"}
          </FieldLabel>
          <select
            className="input"
            id={`${id}-kind`}
            value={input.kind}
            onChange={(event) =>
              setInput({
                ...input,
                kind: event.currentTarget.value as DocumentKind,
              })
            }
          >
            {documentKinds.map((kind) => (
              <option key={kind} value={kind}>
                {kindLabels[kind][locale]}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.formGrid}>
          <div className={styles.field}>
            <FieldLabel htmlFor={`${id}-from`}>
              {de ? "Gültig ab" : "Valid from"}
            </FieldLabel>
            <Input
              id={`${id}-from`}
              type="date"
              value={input.validFrom ?? ""}
              onChange={(event) =>
                setInput({
                  ...input,
                  validFrom: event.currentTarget.value || null,
                })
              }
            />
          </div>
          <div className={styles.field}>
            <FieldLabel htmlFor={`${id}-until`}>
              {de ? "Gültig bis" : "Valid until"}
            </FieldLabel>
            <Input
              id={`${id}-until`}
              type="date"
              value={input.validUntil ?? ""}
              onChange={(event) =>
                setInput({
                  ...input,
                  validUntil: event.currentTarget.value || null,
                })
              }
            />
          </div>
        </div>
        {!item && (
          <div className={styles.field}>
            <FieldLabel htmlFor={`${id}-file`}>
              {de ? "Datei" : "File"}
            </FieldLabel>
            <Input
              id={`${id}-file`}
              type="file"
              required
              accept={documents.join(",")}
              onChange={(event) =>
                setFile(event.currentTarget.files?.[0] ?? null)
              }
            />
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={busy}>
            {item ? (de ? "Speichern" : "Save") : de ? "Hochladen" : "Upload"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={onClose}
          >
            {de ? "Abbrechen" : "Cancel"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ManufacturerDocuments({
  ownerPath,
  version,
  write,
  disabled,
  warranty = false,
  locale,
  onChanged,
}: {
  ownerPath: string;
  version: number;
  write: boolean;
  disabled: boolean;
  warranty?: boolean;
  locale: Locale;
  onChanged: () => void;
}) {
  const de = locale === "de";
  const path = `${ownerPath}/documents`;
  const result = useInventoryQuery<{
    items: ManufacturerDocument[];
    filesAvailable: boolean;
  }>(path);
  const [editing, setEditing] = useState<ManufacturerDocument | "new" | null>(
    null,
  );
  const [removing, setRemoving] = useState<ManufacturerDocument | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const items = (result.data?.items ?? []).filter(
    ({ kind }) => !warranty || kind === "warranty",
  );

  async function unlink() {
    if (!removing || busy || disabled) return;
    setBusy(true);
    setRemoveError(null);
    try {
      await api(
        `${path}/${encodeURIComponent(removing.id)}?version=${removing.version}`,
        { method: "DELETE" },
      );
      result.refresh();
      setRemoving(null);
    } catch (error) {
      setRemoveError(uploadError(error, locale));
    } finally {
      setBusy(false);
    }
  }

  if (result.error)
    return (
      <InventoryRequestError
        error={result.error}
        retry={result.refresh}
        locale={locale}
      />
    );
  if (!result.data)
    return (
      <Loading
        label={de ? "Dokumente werden geladen …" : "Loading documents…"}
      />
    );
  if (!result.data.filesAvailable)
    return (
      <Alert kind="info">
        {de
          ? "Die projektbezogene Dateiablage ist nicht verfügbar."
          : "Project file storage is unavailable."}
      </Alert>
    );

  return (
    <section
      className={styles.stack}
      aria-label={
        warranty
          ? de
            ? "Garantieunterlagen"
            : "Warranty documents"
          : de
            ? "Dokumente"
            : "Documents"
      }
    >
      {write && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => setEditing("new")}
          >
            {de ? "Dokument hochladen" : "Upload document"}
          </Button>
        </div>
      )}
      {items.length > 0 ? (
        <ul className={styles.relationList}>
          {items.map((item) => (
            <li key={item.id}>
              <div className={styles.fileLabel}>
                <FileText size={17} aria-hidden="true" />
                <div>
                  <strong>{item.label}</strong>
                  <p>
                    {kindLabels[item.kind][locale]}
                    {item.file.name ? ` · ${item.file.name}` : ""}
                  </p>
                  {(item.validFrom || item.validUntil) && (
                    <p>
                      {item.validFrom ?? "—"} – {item.validUntil ?? "—"}
                    </p>
                  )}
                </div>
              </div>
              <div className={styles.actions}>
                <Button asChild size="sm" variant="outline">
                  <a
                    href={`/api${path}/${encodeURIComponent(item.id)}/content`}
                    download
                  >
                    <Download size={15} aria-hidden="true" />{" "}
                    {de ? "Herunterladen" : "Download"}
                  </a>
                </Button>
                {write && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => setEditing(item)}
                    >
                      {de ? "Bearbeiten" : "Edit"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => {
                        setRemoveError(null);
                        setRemoving(item);
                      }}
                    >
                      {de ? "Verknüpfung lösen" : "Detach"}
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {warranty
            ? de
              ? "Keine Garantieunterlagen hinterlegt."
              : "No warranty documents."
            : de
              ? "Keine Dokumente hinterlegt."
              : "No documents."}
        </p>
      )}
      {editing && (
        <DocumentForm
          path={path}
          version={version}
          item={editing === "new" ? null : editing}
          warranty={warranty}
          locale={locale}
          onClose={() => setEditing(null)}
          onChanged={(recordChanged) => {
            setEditing(null);
            result.refresh();
            if (recordChanged) onChanged();
          }}
        />
      )}
      {removing && (
        <Modal
          title={de ? "Dokumentverknüpfung lösen" : "Detach document"}
          description={removing.label}
          onClose={() => {
            if (!busy) setRemoving(null);
          }}
        >
          {removeError && <Alert kind="error">{removeError}</Alert>}
          <div className={styles.actions}>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void unlink()}
            >
              {de ? "Lösen" : "Detach"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setRemoving(null)}
            >
              {de ? "Abbrechen" : "Cancel"}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
