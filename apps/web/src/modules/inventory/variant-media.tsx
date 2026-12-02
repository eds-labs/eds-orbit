"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { put, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { InventoryRequestError } from "./inventory-request-error";
import {
  externalMediaLink,
  mediaAlt,
  mediaBytes,
  mediaError,
  mediaLabel,
  mediaPath,
  mediaRoleLabel,
  type MediaAssignment,
  type MediaCollection,
  type MediaVersion,
} from "./media-api";
import { MediaModal } from "./media-editor";
import { useInventoryQuery } from "./use-inventory-query";
import {
  variantGroupPath,
  type SellableVariant,
  type VariantAxis,
} from "./variant-api";
import styles from "./media-panel.module.css";

type OptionImage = {
  assignmentId: string;
  definitionId: string;
  optionId: string;
  sortOrder: number;
  preferredMain: boolean;
};

type OptionImages = {
  version: string;
  items: OptionImage[];
  axisPriority: string[];
};

type ResolvedMedia = {
  media: MediaAssignment;
  source: "child" | "option" | "group";
  definitionId: string | null;
  optionId: string | null;
  effectiveMain: boolean;
  exclusion?: "explicit" | "replaced";
  reviewRequired?: boolean;
};

export type EffectiveVariantMedia = {
  articleId: string;
  groupId: string | null;
  version: string;
  items: ResolvedMedia[];
  excludedItems: ResolvedMedia[];
  excludedAssignmentIds: string[];
  replaceGallery: boolean;
  noMain: boolean;
};

export const effectiveVariantMediaPath = (base: string, articleId: string) =>
  `${base}/articles/${encodeURIComponent(articleId)}/effective-media`;

function mappingKey(item: OptionImage) {
  return `${item.definitionId}:${item.optionId}:${item.assignmentId}`;
}

export function VariantOptionImages({
  base,
  groupId,
  axes,
  locale,
  write,
  revision,
  language,
  variants,
}: {
  base: string;
  groupId: string;
  axes: readonly VariantAxis[];
  locale: Locale;
  write: boolean;
  revision: number;
  language: string;
  variants: readonly SellableVariant[];
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const path = variantGroupPath(base, groupId) + "/image-options";
  const loaded = useInventoryQuery<OptionImages>(path);
  const pictures = useInventoryQuery<MediaCollection>(
    mediaPath(base, "variant-groups", groupId),
  );
  const previous = useRef(revision);
  useEffect(() => {
    if (previous.current === revision) return;
    previous.current = revision;
    loaded.refresh();
    pictures.refresh();
  }, [revision, loaded.refresh, pictures.refresh]);
  const [draft, setDraft] = useState<OptionImages>();
  const [definitionId, setDefinition] = useState("");
  const [optionId, setOption] = useState("");
  const [assignmentId, setAssignment] = useState("");
  const [previewArticle, setPreviewArticle] = useState("");
  const gallery = useInventoryQuery<EffectiveVariantMedia>(
    previewArticle ? effectiveVariantMediaPath(base, previewArticle) : null,
  );
  const previousGalleryRevision = useRef(revision);
  useEffect(() => {
    if (revision === previousGalleryRevision.current) return;
    previousGalleryRevision.current = revision;
    if (previewArticle) gallery.refresh();
  }, [revision, previewArticle, gallery.refresh]);
  const mutation = useMutation();
  const current = draft ?? loaded.data;
  const images =
    pictures.data?.items.filter(({ kind }) => kind === "image") ?? [];
  const labels = new Map(
    images.map((image) => [
      image.id,
      mediaLabel(image, language, language, locale),
    ]),
  );
  const activeAxes = axes.filter(({ active }) => active);
  const options =
    activeAxes
      .find(({ id }) => id === definitionId)
      ?.options.filter(({ active }) => active) ?? [];
  const sameOption = (row: OptionImage) =>
    row.definitionId === definitionId && row.optionId === optionId;
  const candidate = {
    assignmentId,
    definitionId,
    optionId,
    preferredMain: false,
    sortOrder:
      Math.max(
        -1,
        ...(current?.items.filter(sameOption).map((row) => row.sortOrder) ??
          []),
      ) + 1,
  };
  const editable =
    write && !mutation.pending && Boolean(loaded.fresh && pictures.fresh);
  const canAdd =
    options.some(({ id }) => id === optionId) &&
    labels.has(assignmentId) &&
    !current?.items.some((item) => mappingKey(item) === mappingKey(candidate));

  function change(items: OptionImage[], axisPriority = current?.axisPriority) {
    if (!current || !axisPriority) return;
    const saved = new Map(
      loaded.data?.items.map((item) => [mappingKey(item), item]),
    );
    const retained =
      items.length === saved.size &&
      items.every((item) => {
        const row = saved.get(mappingKey(item));
        return (
          row?.sortOrder === item.sortOrder &&
          row.preferredMain === item.preferredMain
        );
      }) &&
      axisPriority.join(",") === (loaded.data?.axisPriority ?? []).join(",");
    setDraft(
      retained ? undefined : { version: current.version, items, axisPriority },
    );
  }

  function moveOptionImage(row: OptionImage, step: number) {
    if (!current) return;
    const peers = current.items
      .filter(
        (item) =>
          item.definitionId === row.definitionId &&
          item.optionId === row.optionId,
      )
      .sort((left, right) => left.sortOrder - right.sortOrder);
    const index = peers.findIndex(
      (item) => mappingKey(item) === mappingKey(row),
    );
    const other = peers[index + step];
    if (!other) return;
    change(
      current.items.map((item) =>
        mappingKey(item) === mappingKey(row)
          ? { ...item, sortOrder: other.sortOrder }
          : mappingKey(item) === mappingKey(other)
            ? { ...item, sortOrder: row.sortOrder }
            : item,
      ),
    );
  }

  function moveAxis(index: number, step: number) {
    if (!current) return;
    const reordered = [...current.axisPriority];
    if (index + step < 0 || index + step >= reordered.length) return;
    [reordered[index], reordered[index + step]] = [
      reordered[index + step]!,
      reordered[index]!,
    ];
    change(current.items, reordered);
  }

  async function save() {
    if (!draft || !editable) return;
    const result = await mutation.run(async () => {
      try {
        return await put<OptionImages>(path, draft);
      } catch (error) {
        throw new Error(mediaError(error, locale));
      }
    });
    if (result) {
      loaded.refresh(result);
      setDraft(undefined);
      if (previewArticle) gallery.refresh();
    }
  }

  return (
    <section className={styles.stack} aria-labelledby={id + "-title"}>
      <h3 id={id + "-title"}>
        {L("Bilder je Variantenoption", "Images by variant option")}
      </h3>
      {loaded.error && (
        <InventoryRequestError
          error={loaded.error}
          retry={loaded.refresh}
          locale={locale}
        />
      )}
      {pictures.error && (
        <InventoryRequestError
          error={pictures.error}
          retry={pictures.refresh}
          locale={locale}
        />
      )}
      {(loaded.loading || pictures.loading) && !current && (
        <Loading
          label={L(
            "Bildzuordnungen werden geladen …",
            "Loading image mappings…",
          )}
        />
      )}
      {current && (
        <>
          {current.items.length === 0 && (
            <p>
              {L(
                "Keine Bilder an Variantenoptionen gebunden.",
                "No images are mapped to variant options.",
              )}
            </p>
          )}
          {current.axisPriority.length > 1 && (
            <div className={styles.stack}>
              <h4>{L("Priorität der Bildachsen", "Image axis priority")}</h4>
              <ol>
                {current.axisPriority.map((id, index) => {
                  const title = axes.find((axis) => axis.id === id)?.name ?? id;
                  return (
                    <li key={id} className={styles.actions}>
                      {title}
                      {write &&
                        [-1, 1].map((step) => (
                          <Button
                            key={step}
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={
                              !editable ||
                              index + step < 0 ||
                              index + step >= current.axisPriority.length
                            }
                            aria-label={
                              step < 0
                                ? L(`${title} nach oben`, `Move ${title} up`)
                                : L(`${title} nach unten`, `Move ${title} down`)
                            }
                            onClick={() => moveAxis(index, step)}
                          >
                            {step < 0 ? "↑" : "↓"}
                          </Button>
                        ))}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          <ul className={styles.gallery}>
            {[...current.items]
              .sort(
                (a, b) =>
                  current.axisPriority.indexOf(a.definitionId) -
                    current.axisPriority.indexOf(b.definitionId) ||
                  a.optionId.localeCompare(b.optionId) ||
                  a.sortOrder - b.sortOrder,
              )
              .map((row) => {
                const axis = axes.find(({ id }) => id === row.definitionId);
                const name = axis?.options.find(
                  ({ id }) => id === row.optionId,
                )?.name;
                const image = labels.get(row.assignmentId);
                const media = images.find(({ id }) => id === row.assignmentId);
                const peers = current.items.filter(
                  (item) =>
                    item.definitionId === row.definitionId &&
                    item.optionId === row.optionId,
                );
                const position = peers.filter(
                  (item) => item.sortOrder < row.sortOrder,
                ).length;
                return (
                  <li className={styles.card} key={mappingKey(row)}>
                    {media && (
                      <div className={styles.mediaFrame}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={mediaBytes(
                            mediaPath(base, "variant-groups", groupId),
                            media.id,
                            media.currentVersion.id,
                            "thumbnail",
                          )}
                          alt={mediaAlt(media, language, language)}
                          loading="lazy"
                        />
                      </div>
                    )}
                    <strong>
                      {image ??
                        L("Bild nicht mehr verfügbar", "Image unavailable")}
                    </strong>
                    <span>
                      {axis?.name ??
                        L(
                          "Merkmal nicht verfügbar",
                          "Attribute unavailable",
                        )}{" "}
                      ·{" "}
                      {name ??
                        L("Option nicht verfügbar", "Option unavailable")}
                    </span>
                    {row.preferredMain && (
                      <Badge tone="success">
                        {L("Hauptbild der Option", "Option main image")}
                      </Badge>
                    )}
                    {write && (
                      <div className={styles.actions}>
                        {[-1, 1].map((step) => (
                          <Button
                            key={step}
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={
                              !editable ||
                              position + step < 0 ||
                              position + step >= peers.length
                            }
                            aria-label={
                              step < 0
                                ? L(`${image} nach oben`, `Move ${image} up`)
                                : L(`${image} nach unten`, `Move ${image} down`)
                            }
                            onClick={() => moveOptionImage(row, step)}
                          >
                            {step < 0 ? "↑" : "↓"}
                          </Button>
                        ))}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-pressed={row.preferredMain}
                          disabled={!editable}
                          onClick={() =>
                            change(
                              current.items.map((item) =>
                                item.definitionId === row.definitionId &&
                                item.optionId === row.optionId
                                  ? {
                                      ...item,
                                      preferredMain:
                                        mappingKey(item) === mappingKey(row) &&
                                        !row.preferredMain,
                                    }
                                  : item,
                              ),
                            )
                          }
                        >
                          {L("Hauptbild der Option", "Option main image")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={!editable}
                          onClick={() =>
                            change(
                              current.items.filter(
                                (item) => mappingKey(item) !== mappingKey(row),
                              ),
                            )
                          }
                        >
                          {L("Bildzuordnung entfernen", "Remove image mapping")}
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
          </ul>
          {write && (
            <>
              <div className={styles.fields}>
                <Field>
                  <FieldLabel htmlFor={id + "-axis"}>
                    {L("Variantenachse", "Variant axis")}
                  </FieldLabel>
                  <select
                    id={id + "-axis"}
                    className="input"
                    disabled={!editable}
                    value={definitionId}
                    onChange={(event) => {
                      setDefinition(event.currentTarget.value);
                      setOption("");
                    }}
                  >
                    <option value="">
                      {L("Achse auswählen", "Choose an axis")}
                    </option>
                    {activeAxes.map((axis) => (
                      <option key={axis.id} value={axis.id}>
                        {axis.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field>
                  <FieldLabel htmlFor={id + "-option"}>
                    {L("Variantenoption", "Variant option")}
                  </FieldLabel>
                  <select
                    id={id + "-option"}
                    className="input"
                    disabled={!editable || !definitionId}
                    value={optionId}
                    onChange={(event) => setOption(event.currentTarget.value)}
                  >
                    <option value="">
                      {L("Option auswählen", "Choose an option")}
                    </option>
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field>
                  <FieldLabel htmlFor={id + "-image"}>
                    {L("Gruppenbild", "Group image")}
                  </FieldLabel>
                  <select
                    id={id + "-image"}
                    className="input"
                    disabled={!editable}
                    value={assignmentId}
                    onChange={(event) =>
                      setAssignment(event.currentTarget.value)
                    }
                  >
                    <option value="">
                      {L("Bild auswählen", "Choose an image")}
                    </option>
                    {[...labels].map(([value, name]) => (
                      <option key={value} value={value}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className={styles.actions}>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!editable || !canAdd}
                  onClick={() => change([...current.items, candidate])}
                >
                  {L("Zuordnung hinzufügen", "Add mapping")}
                </Button>
                {draft && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!editable}
                      onClick={() => void save()}
                    >
                      {L("Bildzuordnungen speichern", "Save image mappings")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={mutation.pending}
                      onClick={() => {
                        setDraft(undefined);
                        mutation.clear();
                        loaded.refresh();
                        pictures.refresh();
                      }}
                    >
                      {L("Entwurf verwerfen", "Discard draft")}
                    </Button>
                  </>
                )}
              </div>
              {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
              {mutation.success && !draft && (
                <p role="status">
                  {L("Bildzuordnungen gespeichert.", "Image mappings saved.")}
                </p>
              )}
            </>
          )}
        </>
      )}
      {variants.length > 0 && (
        <section
          className={styles.stack}
          aria-label={L("Effektive Bildergalerie", "Effective image gallery")}
        >
          <Field>
            <FieldLabel htmlFor={id + "-gallery"}>
              {L(
                "Bildergalerie für Variante ansehen",
                "Preview image gallery for variant",
              )}
            </FieldLabel>
            <select
              id={id + "-gallery"}
              className="input"
              value={previewArticle}
              onChange={(event) => setPreviewArticle(event.currentTarget.value)}
            >
              <option value="">
                {L("Variante auswählen", "Choose a variant")}
              </option>
              {variants.map(({ articleId, label, sku }) => (
                <option key={articleId} value={articleId}>
                  {label} · {sku}
                </option>
              ))}
            </select>
          </Field>
          {draft && previewArticle && (
            <p className="field-hint">
              {L(
                "Die Vorschau zeigt die zuletzt gespeicherten Zuordnungen.",
                "The preview shows the latest saved mappings.",
              )}
            </p>
          )}
          {gallery.error && (
            <InventoryRequestError
              error={gallery.error}
              retry={gallery.refresh}
              locale={locale}
            />
          )}
          {previewArticle && gallery.loading && !gallery.data && <Loading />}
          {gallery.data &&
            gallery.data.articleId === previewArticle &&
            (gallery.data.items.some(({ media }) => media.kind === "image") ? (
              <ol className={styles.gallery}>
                {gallery.data.items
                  .filter(({ media }) => media.kind === "image")
                  .map(({ media, source, effectiveMain }) => (
                    <li className={styles.card} key={media.id}>
                      <div className={styles.mediaFrame}>
                        {/* Authenticated rendition scoped to the selected variant. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={mediaBytes(
                            effectiveVariantMediaPath(base, previewArticle),
                            media.id,
                            media.currentVersion.id,
                            "thumbnail",
                          )}
                          alt={mediaAlt(media, language, language)}
                          loading="lazy"
                        />
                      </div>
                      <strong>
                        {mediaLabel(media, language, language, locale)}
                      </strong>
                      <p>
                        {source === "child"
                          ? L("Eigene Zuordnung", "Own assignment")
                          : source === "option"
                            ? L("Variantenoption", "Variant option")
                            : L("Variantengruppe", "Variant group")}
                      </p>
                      {effectiveMain && (
                        <Badge tone="success">
                          {L("Effektives Hauptbild", "Effective main image")}
                        </Badge>
                      )}
                    </li>
                  ))}
              </ol>
            ) : (
              <p>
                {L(
                  "Für diese Variante sind keine Bilder wirksam.",
                  "This variant has no effective images.",
                )}
              </p>
            ))}
        </section>
      )}
    </section>
  );
}

function InheritedHistory({
  path,
  item,
  label,
  locale,
  close,
}: {
  path: string;
  item: MediaAssignment;
  label: string;
  locale: Locale;
  close: () => void;
}) {
  const de = locale === "de";
  const loaded = useInventoryQuery<{ items: MediaVersion[] }>(
    path + "/" + encodeURIComponent(item.id) + "/versions",
  );
  return (
    <MediaModal
      title={de ? "Geerbte Dokumentversionen" : "Inherited document versions"}
      close={close}
    >
      <div className={styles.stack}>
        <h3>{label}</h3>
        {loaded.loading && !loaded.data && <Loading />}
        {loaded.error && (
          <InventoryRequestError
            error={loaded.error}
            retry={loaded.refresh}
            locale={locale}
          />
        )}
        {loaded.data?.items.map((version) => (
          <section className={styles.card} key={version.id}>
            <strong>
              {version.label} · {version.file?.name}
            </strong>
            <p>
              {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
                new Date(version.createdAt),
              )}
            </p>
            {version.id === item.currentVersion.id && (
              <Badge tone="neutral">{de ? "Aktuell" : "Current"}</Badge>
            )}
            {version.file && (
              <Button asChild size="sm" variant="outline">
                <a href={mediaBytes(path, item.id, version.id, "download")}>
                  {de ? "Herunterladen" : "Download"}
                </a>
              </Button>
            )}
          </section>
        ))}
      </div>
    </MediaModal>
  );
}

export function InheritedVariantMedia({
  base,
  locale,
  language,
  defaultLanguage,
  view,
  write,
  loaded,
  onChanged,
}: {
  base: string;
  locale: Locale;
  language: string;
  defaultLanguage: string;
  view: "overview" | "media" | "documents" | "all";
  write: boolean;
  loaded: ReturnType<typeof useInventoryQuery<EffectiveVariantMedia>>;
  onChanged: () => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const result = loaded.data;
  const mutation = useMutation();
  const [preview, setPreview] = useState<MediaAssignment>();
  const [history, setHistory] = useState<MediaAssignment>();
  const [review, setReview] = useState<ResolvedMedia>();
  if (loaded.error)
    return (
      <InventoryRequestError
        error={loaded.error}
        retry={loaded.refresh}
        locale={locale}
      />
    );
  if (!result?.groupId) return null;
  const compact = view === "overview";
  const documents = view === "documents";
  const path = effectiveVariantMediaPath(base, result.articleId);
  const showing = (row: ResolvedMedia) =>
    compact || (row.media.kind === "document") === documents;
  const inherited = result.items.filter(
    (row) => row.source !== "child" && showing(row),
  );
  const excluded = result.excludedItems.filter(showing);
  const excludedImages = excluded.filter(({ media }) => media.kind === "image");
  const editable = write && Boolean(loaded.fresh) && !mutation.pending;

  async function update(
    excludedAssignmentIds: string[],
    modes?: { replaceGallery?: boolean; noMain?: boolean },
  ) {
    if (!result || !editable) return;
    const updated = await mutation.run(async () => {
      try {
        return await put<EffectiveVariantMedia>(path + "/exclusions", {
          version: result.version,
          excludedAssignmentIds,
          ...modes,
        });
      } catch (error) {
        throw new Error(mediaError(error, locale));
      }
    });
    if (updated) {
      loaded.refresh(updated);
      setReview(undefined);
      onChanged();
    }
  }

  function change(assignmentId: string, exclude: boolean) {
    const ids = result!.excludedAssignmentIds.filter(
      (id) => id !== assignmentId,
    );
    if (exclude) ids.push(assignmentId);
    return update(ids);
  }

  function render(row: ResolvedMedia, hidden: boolean) {
    const { media } = row;
    const label = mediaLabel(media, language, defaultLanguage, locale);
    const alt = mediaAlt(media, language, defaultLanguage);
    const external = externalMediaLink(media.currentVersion.externalUrl);
    const still =
      media.kind === "image"
        ? media.currentVersion.id
        : media.poster?.versionId;
    return (
      <li className={styles.card} key={media.id}>
        {!hidden && still && (
          <div className={styles.mediaFrame}>
            {/* Authenticated rendition scoped to the effective child assignment. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={mediaBytes(path, media.id, still, "thumbnail")}
              alt={alt}
              loading="lazy"
            />
          </div>
        )}
        <strong>{label}</strong>
        <p>
          {row.source === "option"
            ? L("Aus Variantenoption geerbt", "Inherited from variant option")
            : L("Aus Variantengruppe geerbt", "Inherited from variant group")}
        </p>
        {media.kind !== "image" && (
          <p>
            {mediaRoleLabel(media.role, locale)} · {media.currentVersion.label}
          </p>
        )}
        {hidden && row.exclusion === "replaced" && (
          <Badge tone="neutral">
            {L("Durch eigene Galerie ausgeblendet", "Hidden by own gallery")}
          </Badge>
        )}
        {hidden && row.reviewRequired && (
          <Badge tone="warning">
            {L("Sicherheitsrelevante Ausnahme", "Safety-related exclusion")}
          </Badge>
        )}
        {row.effectiveMain && (
          <Badge tone="success">{L("Hauptbild", "Main image")}</Badge>
        )}
        <div className={styles.actions}>
          {!hidden && still && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPreview(media)}
            >
              {L("Bildvorschau", "Image preview")}
            </Button>
          )}
          {!hidden && media.kind !== "image" && media.currentVersion.file && (
            <Button asChild size="sm" variant="outline">
              <a
                href={mediaBytes(
                  path,
                  media.id,
                  media.currentVersion.id,
                  "download",
                )}
              >
                {L("Herunterladen", "Download")}
              </a>
            </Button>
          )}
          {!hidden && external && (
            <Button asChild size="sm" variant="outline">
              <a href={external} target="_blank" rel="noopener noreferrer">
                {L("Video extern öffnen", "Open external video")}
              </a>
            </Button>
          )}
          {!hidden && documents && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setHistory(media)}
            >
              {L("Versionshistorie", "Version history")}
            </Button>
          )}
          {!compact && write && row.exclusion !== "replaced" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!editable}
              onClick={() => {
                if (
                  !hidden &&
                  ["safety_datasheet", "certificate", "conformity"].includes(
                    media.role,
                  )
                )
                  setReview(row);
                else void change(media.id, !hidden);
              }}
            >
              {hidden
                ? L("Wieder übernehmen", "Restore inheritance")
                : L("Geerbtes Medium ausblenden", "Hide inherited media")}
            </Button>
          )}
        </div>
      </li>
    );
  }

  if (
    !inherited.length &&
    (!excluded.length || compact) &&
    (documents || compact)
  )
    return null;
  const heading = documents
    ? L("Geerbte Dokumente", "Inherited documents")
    : compact
      ? L("Geerbte Medien", "Inherited media")
      : L("Geerbte Bilder und Videos", "Inherited images and videos");
  return (
    <section className={styles.stack} aria-label={heading}>
      <h3>{heading}</h3>
      {!compact && !documents && (
        <div className={styles.actions}>
          <label>
            <input
              type="checkbox"
              checked={result.replaceGallery}
              disabled={!editable}
              onChange={(event) =>
                void update(result.excludedAssignmentIds, {
                  replaceGallery: event.currentTarget.checked,
                })
              }
            />{" "}
            {L("Eigene Galerie verwenden", "Use own gallery")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={result.noMain}
              disabled={!editable}
              onChange={(event) =>
                void update(result.excludedAssignmentIds, {
                  noMain: event.currentTarget.checked,
                })
              }
            />{" "}
            {L("Bewusst kein Hauptbild", "Intentionally no main image")}
          </label>
          {write &&
            (result.replaceGallery ||
              result.noMain ||
              excludedImages.length > 0) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!editable}
                onClick={() =>
                  void update(
                    result.excludedAssignmentIds.filter(
                      (id) =>
                        !excludedImages.some((row) => row.media.id === id),
                    ),
                    { noMain: false, replaceGallery: false },
                  )
                }
              >
                {L(
                  "Bildvererbung wiederherstellen",
                  "Restore image inheritance",
                )}
              </Button>
            )}
        </div>
      )}
      {inherited.length > 0 && (
        <ol className={styles.gallery}>
          {(compact ? inherited.slice(0, 3) : inherited).map((row) =>
            render(row, false),
          )}
        </ol>
      )}
      {!compact && excluded.length > 0 && (
        <details>
          <summary>
            {documents
              ? L("Ausgeblendete Dokumente", "Hidden documents")
              : L("Ausgeblendete Medien", "Hidden media")}
          </summary>
          <ul className={styles.gallery}>
            {excluded.map((row) => render(row, true))}
          </ul>
        </details>
      )}
      {mutation.error && (
        <Alert kind="error">
          <div className={styles.actions}>
            <p>{mutation.error}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                mutation.clear();
                loaded.refresh();
              }}
            >
              {L("Neu laden", "Reload")}
            </Button>
          </div>
        </Alert>
      )}
      {preview && (
        <MediaModal
          title={mediaLabel(preview, language, defaultLanguage, locale)}
          close={() => setPreview(undefined)}
        >
          <div className={styles.preview}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={mediaBytes(
                path,
                preview.id,
                preview.kind === "image"
                  ? preview.currentVersion.id
                  : preview.poster!.versionId,
                "preview",
              )}
              alt={mediaAlt(preview, language, defaultLanguage)}
            />
          </div>
        </MediaModal>
      )}
      {history && (
        <InheritedHistory
          path={path}
          item={history}
          label={mediaLabel(history, language, defaultLanguage, locale)}
          locale={locale}
          close={() => setHistory(undefined)}
        />
      )}
      {review && (
        <MediaModal
          title={L("Dokumentausnahme prüfen", "Review document exclusion")}
          close={() => {
            if (!mutation.pending) setReview(undefined);
          }}
        >
          <div className={styles.stack}>
            <p>
              {L(
                "Dieses sicherheitsrelevante Dokument wird für diese Variante ausgeblendet. Die Version der Gruppe bleibt erhalten.",
                "This safety-related document will be hidden for this variant. The group version is retained.",
              )}
            </p>
            {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
            <Button
              type="button"
              disabled={!editable}
              onClick={() => void change(review.media.id, true)}
            >
              {L("Dokumentausnahme bestätigen", "Confirm document exclusion")}
            </Button>
          </div>
        </MediaModal>
      )}
    </section>
  );
}
