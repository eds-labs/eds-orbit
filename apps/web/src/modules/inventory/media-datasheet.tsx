"use client";

import { useEffect, useId, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { ApiError, post, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { languageName } from "@/platform/project-settings/catalog";
import type { ContentLanguageConfig } from "../../../../../packages/schemas/src/inventory-content.ts";
import { InventoryRequestError } from "./inventory-request-error";
import { mediaBytes, mediaError, type MediaAssignment } from "./media-api";
import { MediaModal } from "./media-editor";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./media-panel.module.css";

type Localize = (de: string, en: string) => string;

type Snapshot = {
  language: string;
  template: string;
  generatedAt: string;
  articleVersion: number;
  documentVersion: number;
  product: {
    name: string;
    sku: string;
    unit: string;
    manufacturer?: string | null;
    brand?: string | null;
    manufacturerPartNumber?: string | null;
    gtin?: string | null;
    shortDescription?: string | null;
    technicalDescription?: string | null;
  };
  companyName?: string | null;
  mainImage: SnapshotImage | null;
  companyLogo: SnapshotImage | null;
  groups: { name: string; rows: { label: string; value: string }[] }[];
  documents: { title: string; role: string; versionLabel: string }[];
};

type SnapshotImage = {
  assignmentId: string;
  versionId: string;
  alt: string | null;
};

type Sources = {
  attributeOptions: {
    id: string;
    group: string;
    label: string;
    value: string;
  }[];
  logoOptions: { id: string; label: string }[];
  snapshot: Snapshot;
};

type Preview = { snapshot: Snapshot; pdfBase64: string; previewHash: string };

type Plan = {
  language: string;
  template: "standard-v1";
  attributeIds: string[];
  companyLogoAssignmentId?: string;
  assignmentId?: string;
  version?: number;
};

function datasheetError(error: unknown, locale: Locale, L: Localize) {
  if (error instanceof ApiError) {
    if (
      error.code === "DATASHEET_PREVIEW_STALE" ||
      error.code === "DATASHEET_PREVIEW_EXPIRED"
    )
      return L(
        "Die Produktdaten haben sich geändert. Erstelle eine neue Vorschau.",
        "The product data changed. Create a new preview.",
      );
    if (
      error.code === "DATASHEET_GLYPH_UNSUPPORTED" ||
      error.code === "DATASHEET_LANGUAGE_UNSUPPORTED"
    )
      return L(
        "Diese Vorlage kann Zeichen in den ausgewählten Texten nicht zuverlässig darstellen.",
        "This template cannot reliably render characters in the selected text.",
      );
  }
  if (
    error instanceof ApiError &&
    ["DATASHEET_ATTRIBUTE_UNAVAILABLE", "DATASHEET_LOGO_UNAVAILABLE"].includes(
      error.code,
    )
  )
    return L(
      "Die gewählte Datenquelle ist nicht mehr verfügbar. Prüfe die Auswahl erneut.",
      "A selected data source is unavailable. Review the selection again.",
    );
  if (error instanceof ApiError && error.code === "DATASHEET_SIZE_LIMIT")
    return L(
      "Das Datenblatt überschreitet das Größenlimit der Vorlage.",
      "The datasheet exceeds the template's size limit.",
    );
  return mediaError(error, locale);
}

function SnapshotView({
  snapshot,
  mediaRoot,
  L,
}: {
  snapshot: Snapshot;
  mediaRoot: string;
  L: Localize;
}) {
  const product = snapshot.product;
  return (
    <div className={styles.source}>
      <dl className={styles.keyValue}>
        {[
          [L("Unternehmen", "Company"), snapshot.companyName],
          [L("Artikel", "Article"), product.name],
          [L("Artikelnummer", "SKU"), product.sku],
          [L("Mengeneinheit", "Unit of measure"), product.unit],
          [L("Hersteller", "Manufacturer"), product.manufacturer],
          [L("Marke", "Brand"), product.brand],
          [
            L("Herstellerartikelnummer", "Manufacturer part number"),
            product.manufacturerPartNumber,
          ],
          ["GTIN", product.gtin],
          [
            L("Kurzbeschreibung", "Short description"),
            product.shortDescription,
          ],
          [
            L("Technische Beschreibung", "Technical description"),
            product.technicalDescription,
          ],
        ].map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      {[
        {
          image: snapshot.mainImage,
          label: L("Freigegebenes Hauptbild", "Released main image"),
        },
        {
          image: snapshot.companyLogo,
          label: L("Freigegebenes Unternehmenslogo", "Released company logo"),
        },
      ].map(
        ({ image, label }) =>
          image && (
            <figure key={label} className={styles.snapshotImage}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={mediaBytes(
                  mediaRoot,
                  image.assignmentId,
                  image.versionId,
                  "thumbnail",
                )}
                alt={image.alt ?? ""}
              />
              <figcaption>{label}</figcaption>
            </figure>
          ),
      )}
      {snapshot.groups.length > 0 && (
        <dl className={styles.keyValue}>
          {snapshot.groups.map(({ name, rows }) => (
            <div key={name}>
              <dt>{name}</dt>
              {rows.map(({ label, value }) => (
                <dd key={label}>
                  {label} · {value}
                </dd>
              ))}
            </div>
          ))}
        </dl>
      )}
      {snapshot.documents.length > 0 && (
        <div>
          <h4>{L("Freigegebene Dokumente", "Released documents")}</h4>
          <ul>
            {snapshot.documents.map((document, index) => (
              <li key={index}>
                {document.title} · {document.versionLabel}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function DatasheetDialog({
  path,
  locale,
  languages,
  documents,
  onClose,
  onSaved,
}: {
  path: string;
  locale: Locale;
  languages: ContentLanguageConfig;
  documents: readonly MediaAssignment[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const id = useId();
  const mediaRoot = path.replace(/\/datasheets$/u, "/media");
  const [language, setLanguage] = useState(languages.defaultLanguage);
  const [attributeIds, setAttributes] = useState<string[]>([]);
  const [companyLogoAssignmentId, setLogo] = useState("");
  const [assignmentId, setAssignment] = useState("");
  const [review, setReview] = useState<{
    snapshot: Snapshot;
    previewHash: string;
    url: string;
    plan: Plan;
  }>();
  const mutation = useMutation();
  const sources = useInventoryQuery<Sources>(
    `${path}/sources?${new URLSearchParams({ language })}`,
  );
  useEffect(() => {
    const url = review?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [review?.url]);
  const existing = documents.filter(
    (item) =>
      item.role === "datasheet" &&
      item.currentVersion.generated &&
      item.currentVersion.language === language,
  );
  const revision = existing.find(({ id }) => id === assignmentId);

  async function prepare() {
    if (!sources.fresh) return;
    const plan: Plan = {
      language,
      template: "standard-v1",
      attributeIds: attributeIds.filter((selected) =>
        sources.fresh?.attributeOptions.some(({ id }) => id === selected),
      ),
      ...(companyLogoAssignmentId && { companyLogoAssignmentId }),
      ...(revision && { assignmentId: revision.id, version: revision.version }),
    };
    const generated = await mutation.run(async () => {
      try {
        return await post<Preview>(path + "/preview", plan);
      } catch (error) {
        throw new Error(datasheetError(error, locale, L));
      }
    });
    if (!generated) return;
    const bytes = Uint8Array.from(atob(generated.pdfBase64), (char) =>
      char.charCodeAt(0),
    );
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/pdf" }),
    );
    setReview({
      plan,
      url,
      snapshot: generated.snapshot,
      previewHash: generated.previewHash,
    });
  }

  async function save() {
    if (!review) return;
    const saved = await mutation.run(async () => {
      try {
        return await post<MediaAssignment>(path, {
          ...review.plan,
          generatedAt: review.snapshot.generatedAt,
          previewHash: review.previewHash,
        });
      } catch (error) {
        throw new Error(datasheetError(error, locale, L));
      }
    });
    if (saved) {
      onSaved();
      onClose();
    }
  }

  return (
    <MediaModal
      title={L("Datenblatt erstellen", "Create datasheet")}
      close={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <div className={styles.stack}>
        {review ? (
          <>
            <h3>{L("Datenblatt-Vorschau", "Datasheet preview")}</h3>
            <p>
              {L("Artikelrevision", "Article revision")}{" "}
              {review.snapshot.articleVersion} ·{" "}
              {L("Dokumentversion", "Document version")}{" "}
              {review.snapshot.documentVersion}
            </p>
            <SnapshotView
              snapshot={review.snapshot}
              mediaRoot={mediaRoot}
              L={L}
            />
            <div className={styles.actions}>
              <Button asChild size="sm" variant="outline">
                <a href={review.url} target="_blank" rel="noopener noreferrer">
                  {L("PDF-Vorschau öffnen", "Open PDF preview")}
                </a>
              </Button>
              <Button
                type="button"
                onClick={() => void save()}
                disabled={mutation.pending}
              >
                {L("Als Dateiversion speichern", "Save as file version")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={mutation.pending}
                onClick={() => {
                  setReview(undefined);
                  mutation.clear();
                }}
              >
                {L("Auswahl ändern", "Change selection")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className={styles.fields}>
              <Field>
                <FieldLabel htmlFor={id + "-language"}>
                  {L("Datenblattsprache", "Datasheet language")}
                </FieldLabel>
                <select
                  id={id + "-language"}
                  className="input"
                  disabled={mutation.pending}
                  value={language}
                  onChange={(event) => {
                    setLanguage(event.currentTarget.value);
                    setAttributes([]);
                    setLogo("");
                    setAssignment("");
                  }}
                >
                  {languages.languages.map((code) => (
                    <option key={code} value={code}>
                      {languageName(code, locale)} ({code})
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor={id + "-template"}>
                  {L("Vorlage", "Template")}
                </FieldLabel>
                <select
                  id={id + "-template"}
                  className="input"
                  defaultValue="standard-v1"
                >
                  <option value="standard-v1">
                    {L("Standard-Datenblatt", "Standard datasheet")}
                  </option>
                </select>
              </Field>
              {existing.length > 0 && (
                <Field>
                  <FieldLabel htmlFor={id + "-assignment"}>
                    {L("Datenblatt-Dokument", "Datasheet document")}
                  </FieldLabel>
                  <select
                    id={id + "-assignment"}
                    className="input"
                    value={assignmentId}
                    onChange={(event) =>
                      setAssignment(event.currentTarget.value)
                    }
                  >
                    <option value="">
                      {L("Neues Dokument beginnen", "Start a new document")}
                    </option>
                    {existing.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.currentVersion.title ??
                          item.currentVersion.file?.name}{" "}
                        · {item.currentVersion.label}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
            {sources.loading && !sources.data && (
              <Loading
                label={L(
                  "Produktdaten werden geladen …",
                  "Loading product data…",
                )}
              />
            )}
            {sources.error && (
              <InventoryRequestError
                error={sources.error}
                retry={sources.refresh}
                locale={locale}
              />
            )}
            {sources.fresh && (
              <>
                <h3>
                  {L("Einbezogene Produktdaten", "Product data to include")}
                </h3>
                <SnapshotView
                  snapshot={sources.fresh.snapshot}
                  mediaRoot={mediaRoot}
                  L={L}
                />
                {sources.fresh.attributeOptions.length > 0 && (
                  <fieldset
                    className={styles.stack}
                    disabled={mutation.pending}
                  >
                    <legend>
                      {L(
                        "Technische Merkmale auswählen",
                        "Select technical attributes",
                      )}
                    </legend>
                    {sources.fresh.attributeOptions.map(
                      ({ id, group, label, value }) => (
                        <label key={id} className={styles.actions}>
                          <input
                            type="checkbox"
                            checked={attributeIds.includes(id)}
                            onChange={(event) =>
                              setAttributes(
                                event.currentTarget.checked
                                  ? [...attributeIds, id]
                                  : attributeIds.filter((item) => item !== id),
                              )
                            }
                          />
                          {group} · {label} · {value}
                        </label>
                      ),
                    )}
                  </fieldset>
                )}
                {sources.fresh.logoOptions.length > 0 && (
                  <Field>
                    <FieldLabel htmlFor={id + "-logo"}>
                      {L(
                        "Freigegebenes Unternehmenslogo",
                        "Released company logo",
                      )}
                    </FieldLabel>
                    <select
                      id={id + "-logo"}
                      className="input"
                      disabled={mutation.pending}
                      value={companyLogoAssignmentId}
                      onChange={(event) => setLogo(event.currentTarget.value)}
                    >
                      <option value="">{L("Ohne Logo", "Without logo")}</option>
                      {sources.fresh.logoOptions.map(({ id, label }) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </>
            )}
            <div className={styles.actions}>
              <Button
                type="button"
                disabled={!sources.fresh || mutation.pending}
                onClick={() => void prepare()}
              >
                {L("Vorschau erstellen", "Create preview")}
              </Button>
            </div>
          </>
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      </div>
    </MediaModal>
  );
}

export function DatasheetAction({
  base,
  articleId,
  locale,
  languages,
  documents,
  onSaved,
}: {
  base: string;
  articleId: string;
  locale: Locale;
  languages: ContentLanguageConfig;
  documents: readonly MediaAssignment[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        {locale === "de" ? "Datenblatt erstellen" : "Create datasheet"}
      </Button>
      {open && (
        <DatasheetDialog
          path={`${base}/articles/${encodeURIComponent(articleId)}/datasheets`}
          {...{ locale, languages, documents, onSaved }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
