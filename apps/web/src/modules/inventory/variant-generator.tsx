import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  inventoryLookupKey,
  isInventoryCode,
  isValidGtin,
  trimInventoryCode,
} from "../../../../../packages/module-contracts/src/inventory-identities.ts";
import { articleHref } from "./article-navigation";
import { mediaBytes, mediaPath } from "./media-api";
import {
  applyVariants,
  maxVariantCombinations,
  previewVariants,
  type VariantGroupDetail,
  type VariantPreview,
  type VariantResult,
} from "./variant-api";
import { variantErrorText } from "./variant-feedback";
import styles from "./variants.module.css";

type CandidateDraft = { selected: boolean; sku: string; ean: string };
const emptyDraft: CandidateDraft = { selected: false, sku: "", ean: "" };

export function VariantGenerator({
  base,
  projectId,
  detail,
  locale,
  onReload,
  onApplied,
}: {
  base: string;
  projectId: string;
  detail: VariantGroupDetail;
  locale: Locale;
  onReload: () => void;
  onApplied: () => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const titleId = useId();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const [activate, setActivate] = useState(false);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [preview, setPreview] = useState<VariantPreview | null>(null);
  const [drafts, setDrafts] = useState<Record<string, CandidateDraft>>({});
  const [pending, setPending] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VariantResult | null>(null);
  const { group, axes } = detail;
  const selections = axes.map((axis) => ({
    definitionId: axis.id,
    optionIds: axis.active
      ? axis.options
          .filter(
            (option) => option.active && picked[axis.id]?.includes(option.id),
          )
          .map(({ id }) => id)
      : [],
  }));
  const count = selections.reduce(
    (product, { optionIds }) => product * optionIds.length,
    1,
  );
  const selected = (preview?.candidates ?? []).flatMap((candidate) => {
    const draft = drafts[candidate.key];
    return draft?.selected && candidate.existingArticleId === null
      ? [{ candidate, draft }]
      : [];
  });
  const previewCurrent = preview !== null && preview.version === group.version;
  const skuKeys = selected.map(({ draft }) => inventoryLookupKey(draft.sku));
  const distinct = new Set(skuKeys).size === skuKeys.length;
  const invalidSkus = selected.some(
    ({ draft }) => !isInventoryCode(trimInventoryCode(draft.sku)),
  );
  const invalidGtins = selected.some(
    ({ draft }) => draft.ean.trim() !== "" && !isValidGtin(draft.ean.trim()),
  );
  const hasOptionChoices = axes.every(
    (axis) => axis.active && axis.options.some((option) => option.active),
  );
  const createdCount = result?.variants.filter(({ created }) => created).length;
  const alreadyPresent =
    result?.variants.length === 1
      ? L("Vorhandene Variante bestätigt.", "Existing variant confirmed.")
      : L("Vorhandene Varianten bestätigt.", "Existing variants confirmed.");

  function changeOption(axisId: string, optionId: string, checked: boolean) {
    setPicked((current) => {
      const currentOptions = current[axisId] ?? [];
      return {
        ...current,
        [axisId]: checked
          ? [...currentOptions, optionId]
          : currentOptions.filter((option) => option !== optionId),
      };
    });
    setPreview(null);
    setError(null);
    setResult(null);
  }

  function changeCandidate(key: string, patch: Partial<CandidateDraft>) {
    setDrafts((current) => ({
      ...current,
      [key]: { ...(current[key] ?? emptyDraft), ...patch },
    }));
    setError(null);
  }

  async function loadPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || count === 0 || count > maxVariantCombinations) return;
    setPending("preview");
    setError(null);
    setResult(null);
    try {
      setPreview(await previewVariants(base, group.id, locale, selections));
      requestAnimationFrame(() => previewHeading.current?.focus());
    } catch (reason) {
      setError(variantErrorText(reason, locale));
    } finally {
      setPending(null);
    }
  }

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !previewCurrent ||
      !selected.length ||
      invalidSkus ||
      invalidGtins ||
      !distinct ||
      pending
    )
      return;
    setPending("apply");
    setError(null);
    try {
      const saved = await applyVariants(
        base,
        group.id,
        locale,
        preview.version,
        selected.map(({ candidate, draft }) => ({
          optionIds: candidate.optionIds,
          sku: trimInventoryCode(draft.sku),
          ean: draft.ean.trim() || null,
        })),
        activate,
      );
      setResult(saved);
      setPreview(null);
      setDrafts({});
      setActivate(false);
      onApplied();
    } catch (reason) {
      setError(variantErrorText(reason, locale));
    } finally {
      setPending(null);
    }
  }

  return (
    <section
      className={`panel ${styles.section} ${styles.stack}`}
      aria-labelledby={titleId}
    >
      <h2 id={titleId}>{L("Varianten erzeugen", "Generate variants")}</h2>
      {!hasOptionChoices && (
        <Alert kind="warning">
          {L(
            "Für jedes Gruppenmerkmal muss mindestens eine aktive Option vorhanden sein.",
            "Every group attribute needs at least one active option.",
          )}
        </Alert>
      )}
      <form
        className={styles.stack}
        onSubmit={(event) => void loadPreview(event)}
      >
        <div className={styles.fields}>
          {axes.map((axis) => (
            <fieldset
              key={axis.id}
              className={styles.choices}
              disabled={pending !== null || !axis.active}
            >
              <legend>{axis.name}</legend>
              {axis.options
                .filter(({ active }) => active)
                .map((option) => (
                  <label key={option.id} className={styles.check}>
                    <input
                      type="checkbox"
                      checked={Boolean(picked[axis.id]?.includes(option.id))}
                      onChange={(event) =>
                        changeOption(
                          axis.id,
                          option.id,
                          event.currentTarget.checked,
                        )
                      }
                    />
                    {option.name}
                  </label>
                ))}
            </fieldset>
          ))}
        </div>
        {count > maxVariantCombinations ? (
          <Alert kind="warning">
            {L(
              "Wähle höchstens 100 Kombinationen je Vorschau.",
              "Choose at most 100 combinations per preview.",
            )}
          </Alert>
        ) : (
          count > 0 && (
            <p role="status">
              {L(
                `${count} Kombinationen ausgewählt`,
                `${count} combinations selected`,
              )}
            </p>
          )
        )}
        <div className={styles.actions}>
          <Button
            type="submit"
            disabled={
              !count || count > maxVariantCombinations || pending !== null
            }
          >
            {pending === "preview"
              ? L("Vorschau wird geladen …", "Loading preview…")
              : L("Kombinationen prüfen", "Preview combinations")}
          </Button>
        </div>
      </form>
      {preview && (
        <form className={styles.stack} onSubmit={(event) => void apply(event)}>
          <h3
            ref={previewHeading}
            tabIndex={-1}
            className={styles.focusHeading}
          >
            {L("Vorschau der Varianten", "Variant preview")}
          </h3>
          {!previewCurrent && (
            <Alert kind="warning">
              {L(
                "Die Gruppe wurde geändert. Prüfe die Kombinationen erneut.",
                "The group changed. Preview the combinations again.",
              )}
            </Alert>
          )}
          {preview.defaults && (
            <section
              className={styles.stack}
              aria-label={L(
                "Geerbte Gruppenvorgaben",
                "Inherited group defaults",
              )}
            >
              <h4>
                {L("Geerbte Gruppenvorgaben", "Inherited group defaults")}
              </h4>
              <ul className={styles.previewDetails}>
                {preview.defaults.hasMaster && (
                  <li>{L("Gemeinsame Stammdaten", "Shared master data")}</li>
                )}
                <li>
                  {L(
                    `${preview.defaults.categoryCount} ${preview.defaults.categoryCount === 1 ? "Kategorie" : "Kategorien"}`,
                    `${preview.defaults.categoryCount} ${preview.defaults.categoryCount === 1 ? "category" : "categories"}`,
                  )}
                </li>
                <li>
                  {L(
                    `${preview.defaults.tagCount} ${preview.defaults.tagCount === 1 ? "Tag" : "Tags"}`,
                    `${preview.defaults.tagCount} ${preview.defaults.tagCount === 1 ? "tag" : "tags"}`,
                  )}
                </li>
                <li>
                  {L(
                    `${preview.defaults.attributeCount} ${preview.defaults.attributeCount === 1 ? "technisches Merkmal" : "technische Merkmale"}`,
                    `${preview.defaults.attributeCount} ${preview.defaults.attributeCount === 1 ? "technical attribute" : "technical attributes"}`,
                  )}
                </li>
                <li>
                  {L(
                    `Texte in ${preview.defaults.textLocaleCount} Sprachen`,
                    `Texts in ${preview.defaults.textLocaleCount} locales`,
                  )}
                </li>
                <li>
                  {L(
                    `${preview.defaults.documentCount} ${preview.defaults.documentCount === 1 ? "Dokument" : "Dokumente"}`,
                    `${preview.defaults.documentCount} ${preview.defaults.documentCount === 1 ? "document" : "documents"}`,
                  )}
                </li>
              </ul>
              <p>
                {L(
                  "SKU ist für jede Variante erforderlich. GTIN und weitere Identifikatoren sind individuell.",
                  "A SKU is required for every variant. GTIN and other identifiers belong to the individual variant.",
                )}
              </p>
              {preview.defaults.missingRequiredDefinitionIds.length > 0 && (
                <Alert kind="warning">
                  {L(
                    `Fehlende Pflichtmerkmale: ${preview.defaults.missingRequiredDefinitionIds.length}`,
                    `Missing required attributes: ${preview.defaults.missingRequiredDefinitionIds.length}`,
                  )}
                </Alert>
              )}
            </section>
          )}
          <ul className={styles.list}>
            {preview.candidates.map((candidate) => {
              const draft = drafts[candidate.key] ?? emptyDraft;
              const images = candidate.inheritedImages ?? [];
              const imageCount = candidate.inheritedImageCount ?? images.length;
              const galleryLabel = L(
                `${imageCount} ${imageCount === 1 ? "geerbtes Bild" : "geerbte Bilder"}`,
                `${imageCount} ${imageCount === 1 ? "inherited image" : "inherited images"}`,
              );
              return (
                <li className={styles.row} key={candidate.key}>
                  {candidate.existingArticleId ? (
                    <div className={styles.identity}>
                      <Link
                        className={styles.link}
                        href={articleHref(
                          projectId,
                          candidate.existingArticleId,
                        )}
                      >
                        {candidate.label}
                      </Link>
                      <span className={styles.meta}>
                        {L("Bereits vorhanden", "Already exists")}
                      </span>
                    </div>
                  ) : (
                    <>
                      <label className={styles.check}>
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          disabled={pending !== null || !previewCurrent}
                          onChange={(event) =>
                            changeCandidate(candidate.key, {
                              selected: event.currentTarget.checked,
                            })
                          }
                        />
                        {L(
                          `${candidate.label} anlegen`,
                          `Create ${candidate.label}`,
                        )}
                      </label>
                      {images.length > 0 ? (
                        <details>
                          <summary>{galleryLabel}</summary>
                          <ol className={styles.previewGallery}>
                            {images.map((image) => (
                              <li key={image.assignmentId}>
                                {/* Group-scoped derivative of the exact preview version. */}
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={mediaBytes(
                                    mediaPath(base, "variant-groups", group.id),
                                    image.assignmentId,
                                    image.versionId,
                                    "thumbnail",
                                  )}
                                  alt=""
                                  width={72}
                                  height={48}
                                  loading="lazy"
                                />
                                <div>
                                  <strong>{image.title}</strong>
                                  <p className={styles.meta}>
                                    {image.source === "option"
                                      ? L("Variantenoption", "Variant option")
                                      : L("Variantengruppe", "Variant group")}
                                    {image.effectiveMain &&
                                      ` · ${L("Hauptbild", "Main image")}`}
                                  </p>
                                </div>
                              </li>
                            ))}
                          </ol>
                        </details>
                      ) : (
                        candidate.inheritedImageCount !== undefined && (
                          <p className={styles.meta}>{galleryLabel}</p>
                        )
                      )}
                      {draft.selected && (
                        <div className={styles.fields}>
                          <Field>
                            <FieldLabel
                              htmlFor={titleId + "-sku-" + candidate.key}
                            >
                              {L("SKU", "SKU")}
                            </FieldLabel>
                            <Input
                              id={titleId + "-sku-" + candidate.key}
                              aria-label={L(
                                `SKU für ${candidate.label}`,
                                `SKU for ${candidate.label}`,
                              )}
                              autoComplete="off"
                              maxLength={160}
                              required
                              value={draft.sku}
                              disabled={pending !== null || !previewCurrent}
                              onChange={(event) =>
                                changeCandidate(candidate.key, {
                                  sku: event.currentTarget.value,
                                })
                              }
                            />
                          </Field>
                          <Field>
                            <FieldLabel
                              htmlFor={titleId + "-ean-" + candidate.key}
                            >
                              {L(
                                "EAN / GTIN (optional)",
                                "EAN / GTIN (optional)",
                              )}
                            </FieldLabel>
                            <Input
                              id={titleId + "-ean-" + candidate.key}
                              aria-label={L(
                                `EAN / GTIN für ${candidate.label}`,
                                `EAN / GTIN for ${candidate.label}`,
                              )}
                              autoComplete="off"
                              inputMode="numeric"
                              maxLength={14}
                              value={draft.ean}
                              disabled={pending !== null || !previewCurrent}
                              onChange={(event) =>
                                changeCandidate(candidate.key, {
                                  ean: event.currentTarget.value,
                                })
                              }
                            />
                          </Field>
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {selected.some(
            ({ draft }) =>
              draft.sku !== "" &&
              !isInventoryCode(trimInventoryCode(draft.sku)),
          ) && (
            <Alert kind="warning">
              {L(
                "Prüfe Länge und Format der SKU.",
                "Check the SKU length and format.",
              )}
            </Alert>
          )}
          {invalidGtins && (
            <Alert kind="warning">
              {L(
                "Prüfe Länge und Prüfziffer der eingegebenen GTIN.",
                "Check the length and check digit of each GTIN.",
              )}
            </Alert>
          )}
          {!distinct && (
            <Alert kind="warning">
              {L(
                "Jede neue Variante braucht eine eigene SKU.",
                "Each new variant needs its own SKU.",
              )}
            </Alert>
          )}
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={activate}
              disabled={pending !== null || !previewCurrent}
              onChange={(event) => setActivate(event.currentTarget.checked)}
            />
            {L(
              "Neue Varianten nach Prüfung sofort aktivieren",
              "Activate new variants immediately after validation",
            )}
          </label>
          {!activate && (
            <p className="field-hint">
              {L(
                "Neue Varianten werden als Entwurf angelegt.",
                "New variants start as drafts.",
              )}
            </p>
          )}
          <div className={styles.actions}>
            <Button
              type="submit"
              disabled={
                !selected.length ||
                invalidSkus ||
                invalidGtins ||
                !distinct ||
                !previewCurrent ||
                pending !== null
              }
            >
              {pending === "apply"
                ? L("Varianten werden angelegt …", "Creating variants…")
                : L(
                    "Ausgewählte Varianten anlegen",
                    "Create selected variants",
                  )}
            </Button>
          </div>
        </form>
      )}
      {error && (
        <Alert kind="error">
          <div className={styles.stack}>
            <p>{error}</p>
            <div className={styles.actions}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onReload}
              >
                {L("Gruppe neu laden", "Reload group")}
              </Button>
            </div>
          </div>
        </Alert>
      )}
      {result && (
        <Alert kind="success">
          {createdCount === 1
            ? L("Eine Variante angelegt.", "One variant created.")
            : createdCount
              ? L(
                  `${createdCount} Varianten angelegt.`,
                  `${createdCount} variants created.`,
                )
              : alreadyPresent}
          <ul>
            {result.variants.map((variant) => (
              <li key={variant.articleId}>
                <Link
                  className={styles.link}
                  href={articleHref(projectId, variant.articleId)}
                >
                  {variant.sku}
                </Link>
              </li>
            ))}
          </ul>
        </Alert>
      )}
    </section>
  );
}
