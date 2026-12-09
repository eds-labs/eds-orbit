"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, Download, GripVertical } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { patch, post, put, remove, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { languagesOf } from "@/platform/project-settings/project-configuration";
import { languageName } from "@/platform/project-settings/catalog";
import type { ContentLanguageConfig } from "../../../../../packages/schemas/src/inventory-content.ts";
import { useInventoryAccess } from "./access";
import { InventoryRequestError } from "./inventory-request-error";
import {
  assignmentPath,
  externalMediaLink,
  mediaAlt,
  mediaBytes,
  mediaError,
  mediaLabel,
  mediaPath,
  mediaRoleLabel,
  mediaStillVersion,
  type MediaAssignment,
  type MediaCollection,
  type MediaKind,
  type MediaOwner,
  type MediaVersion,
} from "./media-api";
import { MediaEditor, MediaModal, type EditMedia } from "./media-editor";
import { useInventoryQuery } from "./use-inventory-query";
import {
  effectiveVariantMediaPath,
  InheritedVariantMedia,
  type EffectiveVariantMedia,
} from "./variant-media";
import styles from "./media-panel.module.css";

type Localize = (de: string, en: string) => string;

const mediaDragType = "application/x-orbit-inventory-media";

type PendingAction = {
  action: "remove" | "release" | "revoke" | "restore";
  item: MediaAssignment;
  version: MediaVersion;
};

function byteSize(size: number | undefined, locale: Locale) {
  if (size === undefined) return "—";
  const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  if (size >= 1024 * 1024) return amount.format(size / (1024 * 1024)) + " MiB";
  if (size >= 1024) return amount.format(size / 1024) + " KiB";
  return amount.format(size) + " B";
}

function mediaDate(raw: string | null, locale: Locale) {
  if (!raw) return "—";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(raw));
}

function ReleaseBadge({ item, L }: { item: MediaAssignment; L: Localize }) {
  if (item.release?.versionId === item.currentVersion.id)
    return (
      <Badge tone="success">
        {L("Aktuelle Version freigegeben", "Current version released")}
      </Badge>
    );
  if (item.release)
    return (
      <Badge tone="neutral">
        {L("Frühere Version freigegeben", "Earlier version released")}
      </Badge>
    );
  return <Badge tone="neutral">{L("Ohne Freigabe", "Unreleased")}</Badge>;
}

function Visibility({ item, L }: { item: MediaAssignment; L: Localize }) {
  return item.visibility === "external"
    ? L("Extern vorgesehen", "Intended for external use")
    : L("Intern", "Internal");
}

function VersionDownload({
  path,
  item,
  version,
  L,
}: {
  path: string;
  item: MediaAssignment;
  version: MediaVersion;
  L: Localize;
}) {
  const external = externalMediaLink(version.externalUrl);
  return version.file ? (
    <Button asChild size="sm" variant="outline">
      <a href={mediaBytes(path, item.id, version.id, "download")}>
        <Download size={15} aria-hidden="true" />
        {L("Herunterladen", "Download")}
      </a>
    </Button>
  ) : external ? (
    <Button asChild size="sm" variant="outline">
      <a href={external} target="_blank" rel="noopener noreferrer">
        {L("Video extern öffnen", "Open external video")}
      </a>
    </Button>
  ) : null;
}

function ActionReview({
  task,
  locale,
  path,
  title,
  onClose,
  onChanged,
}: {
  task: PendingAction;
  locale: Locale;
  path: string;
  title: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const mutation = useMutation();
  const { action, item, version } = task;
  const impact = useInventoryQuery<{
    version: number;
    otherAssignments: number;
    retainedVersions: number;
    liveReleases: number;
  }>(action === "remove" ? assignmentPath(path, item.id) + "/impact" : null);
  const reviewReady =
    action !== "remove" || impact.fresh?.version === item.version;
  const label = {
    remove: L("Zuordnung entfernen", "Remove assignment"),
    release: L("Version freigeben", "Release version"),
    revoke: L("Freigabe widerrufen", "Revoke release"),
    restore: L("Version wiederherstellen", "Restore version"),
  }[action];

  async function confirm() {
    if (!reviewReady) return;
    const endpoint = assignmentPath(path, item.id);
    const changed = await mutation.run(async () => {
      try {
        if (action === "remove") {
          await remove(`${endpoint}?version=${item.version}`);
        } else if (action === "restore") {
          await post(endpoint + "/restore", {
            version: item.version,
            versionId: version.id,
          });
        } else if (action === "release") {
          await post(endpoint + "/release", {
            version: item.version,
            versionId: version.id,
            scope: "public",
            confirmed: true,
          });
        } else if (item.release) {
          await post(endpoint + "/revoke", {
            version: item.version,
            releaseId: item.release.id,
            confirmed: true,
          });
        }
        return true;
      } catch (error) {
        throw new Error(mediaError(error, locale));
      }
    });
    if (changed) {
      onChanged();
      onClose();
    }
  }

  return (
    <MediaModal
      title={label}
      close={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <div className={styles.stack}>
        <p>
          <strong>{title}</strong> · {version.label}
        </p>
        <p>
          {
            {
              remove: L(
                "Entfernt die Zuordnung zu diesem Datensatz. Andere Zuordnungen und gespeicherte Versionen bleiben verfügbar.",
                "Removes the link to this record. Other assignments and stored versions remain available.",
              ),
              release: L(
                "Gibt genau diese Dateiversion für berechtigte externe Abrufwege frei.",
                "Approves this exact file version for authorized external retrieval.",
              ),
              revoke: L(
                "Entzieht dieser Version den Zugriff über freigegebene Abrufwege.",
                "Revokes retrieval through released access paths for this version.",
              ),
              restore: L(
                "Setzt diese Fassung in allen Zuordnungen dieses Mediums als aktuell.",
                "Makes this revision current in all assignments to this media record.",
              ),
            }[action]
          }
        </p>
        {action === "remove" && (
          <>
            {impact.loading && (
              <Loading
                label={L("Auswirkungen werden geladen …", "Loading impact…")}
              />
            )}
            {impact.error && (
              <InventoryRequestError
                error={impact.error}
                retry={impact.refresh}
                locale={locale}
              />
            )}
            {impact.fresh && (
              <dl className={styles.keyValue}>
                <dt>{L("Weitere Zuordnungen", "Other assignments")}</dt>
                <dd>{impact.fresh.otherAssignments}</dd>
                <dt>
                  {L("Erhaltene Dateiversionen", "Retained file versions")}
                </dt>
                <dd>{impact.fresh.retainedVersions}</dd>
                <dt>{L("Aktive Freigaben", "Active releases")}</dt>
                <dd>{impact.fresh.liveReleases}</dd>
              </dl>
            )}
            {impact.fresh && !reviewReady && (
              <Alert kind="warning">
                {L(
                  "Die Zuordnung wurde geändert. Prüfe den aktuellen Stand erneut.",
                  "The assignment changed. Review the current record again.",
                )}
              </Alert>
            )}
          </>
        )}
        {action === "release" && (
          <VersionDownload {...{ path, item, version, L }} />
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.actions}>
          <Button
            type="button"
            disabled={mutation.pending || !reviewReady}
            onClick={() => void confirm()}
          >
            {label}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={mutation.pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </div>
    </MediaModal>
  );
}

function VersionHistory({
  path,
  item,
  title,
  locale,
  write,
  approve,
  L,
  onClose,
  onAction,
}: {
  path: string;
  item: MediaAssignment;
  title: string;
  locale: Locale;
  write: boolean;
  approve: boolean;
  L: Localize;
  onClose: () => void;
  onAction: (task: PendingAction) => void;
}) {
  const history = useInventoryQuery<{ items: MediaVersion[] }>(
    assignmentPath(path, item.id) + "/versions",
  );
  return (
    <MediaModal
      title={L("Versionshistorie", "Version history")}
      close={onClose}
    >
      <div className={styles.stack}>
        <h3>{title}</h3>
        {history.loading && !history.data && (
          <Loading
            label={L("Versionen werden geladen …", "Loading versions…")}
          />
        )}
        {history.error && (
          <InventoryRequestError
            error={history.error}
            retry={history.refresh}
            locale={locale}
          />
        )}
        {history.data?.items.map((version) => (
          <section className={styles.card} key={version.id}>
            <div className={styles.actions}>
              <h4>
                {version.label} · #{version.number}
              </h4>
              {version.id === item.currentVersion.id && (
                <Badge tone="neutral">{L("Aktuell", "Current")}</Badge>
              )}
              {version.id === item.release?.versionId && (
                <Badge tone="success">{L("Freigegeben", "Released")}</Badge>
              )}
            </div>
            <p>
              {version.file?.name} · {byteSize(version.file?.size, locale)} ·{" "}
              {mediaDate(version.createdAt, locale)}
            </p>
            {version.issuer && (
              <p>
                {L("Quelle", "Source")} · {version.issuer}
              </p>
            )}
            {version.language && (
              <p>
                {L("Sprache", "Language")} ·{" "}
                {languageName(version.language, locale)}
              </p>
            )}
            {version.validFrom || version.validUntil ? (
              <p>
                {L("Gültigkeit", "Validity")} ·{" "}
                {mediaDate(version.validFrom, locale)} –{" "}
                {mediaDate(version.validUntil, locale)}
              </p>
            ) : null}
            {version.changeNote && <p>{version.changeNote}</p>}
            <details>
              <summary>{L("Versionsdetails", "Version details")}</summary>
              <dl className={styles.keyValue}>
                <dt>{L("Versions-ID", "Version ID")}</dt>
                <dd>{version.id}</dd>
                {version.createdBy && (
                  <>
                    <dt>{L("Erstellt von", "Created by")}</dt>
                    <dd>{version.createdBy}</dd>
                  </>
                )}
                {version.file?.sha256 && (
                  <>
                    <dt>SHA-256</dt>
                    <dd>{version.file.sha256}</dd>
                  </>
                )}
                {version.predecessorId && (
                  <>
                    <dt>{L("Vorherige Versions-ID", "Previous version ID")}</dt>
                    <dd>{version.predecessorId}</dd>
                  </>
                )}
              </dl>
            </details>
            <div className={styles.actions}>
              <VersionDownload {...{ path, item, version, L }} />
              {approve && version.id === item.release?.versionId && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onAction({ action: "revoke", item, version })}
                >
                  {L("Freigabe widerrufen", "Revoke release")}
                </Button>
              )}
              {approve &&
                item.visibility === "external" &&
                !item.release &&
                version.distributionSafe && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onAction({ action: "release", item, version })
                    }
                  >
                    {L("Version freigeben", "Release version")}
                  </Button>
                )}
              {write && version.id !== item.currentVersion.id && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onAction({ action: "restore", item, version })}
                >
                  {L("Version wiederherstellen", "Restore version")}
                </Button>
              )}
            </div>
          </section>
        ))}
      </div>
    </MediaModal>
  );
}

const ArticleStudioMediaContext = createContext<{
  base: string;
  articleId: string;
  request: () => void;
  collection: ReturnType<typeof useInventoryQuery<MediaCollection>>;
  effective: ReturnType<typeof useInventoryQuery<EffectiveVariantMedia>>;
} | null>(null);

/** Media and documents may be placed together or visited separately in the same record. */
export function ArticleStudioMediaResources({
  base,
  articleId,
  active,
  children,
}: {
  base: string;
  articleId: string;
  active: boolean;
  children: ReactNode;
}) {
  const [requested, setRequested] = useState(false);
  const request = useCallback(() => setRequested(true), []);
  const enabled = active && requested;
  const collection = useInventoryQuery<MediaCollection>(
    enabled ? mediaPath(base, "articles", articleId) : null,
  );
  const effective = useInventoryQuery<EffectiveVariantMedia>(
    enabled ? effectiveVariantMediaPath(base, articleId) : null,
  );
  return (
    <ArticleStudioMediaContext.Provider
      value={{ base, articleId, request, collection, effective }}
    >
      {children}
    </ArticleStudioMediaContext.Provider>
  );
}

export function MediaPanel({
  base,
  owner,
  id,
  locale,
  write,
  view,
  onChanged,
  children,
}: {
  base: string;
  owner: MediaOwner;
  id: string;
  locale: Locale;
  write: boolean;
  view: "overview" | "media" | "documents" | "all";
  onChanged?: () => void;
  children?: (
    documents: readonly MediaAssignment[],
    refresh: () => void,
    languages: ContentLanguageConfig,
  ) => ReactNode;
}) {
  const { project } = useWorkspace();
  const { settings } = useInventoryAccess();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const idPrefix = useId();
  const path = mediaPath(base, owner, id);
  const resources = useContext(ArticleStudioMediaContext);
  const shared =
    owner === "articles" &&
    resources?.base === base &&
    resources.articleId === id
      ? resources
      : null;
  const request = shared?.request;
  useEffect(() => {
    request?.();
  }, [request]);
  const standalone = useInventoryQuery<MediaCollection>(shared ? null : path);
  const standaloneEffective = useInventoryQuery<EffectiveVariantMedia>(
    !shared && owner === "articles"
      ? effectiveVariantMediaPath(base, id)
      : null,
  );
  const loaded = shared?.collection ?? standalone;
  const effective = shared?.effective ?? standaloneEffective;
  const languages = loaded.data?.contentLanguages ?? {
    defaultLanguage: project.language,
    languages: languagesOf(project),
  };
  const [picked, setPicked] = useState(languages.defaultLanguage);
  const language = languages.languages.includes(picked)
    ? picked
    : languages.defaultLanguage;
  const [editor, setEditor] = useState<EditMedia>();
  const [preview, setPreview] = useState<MediaAssignment>();
  const previewVersion = preview && mediaStillVersion(preview);
  const [history, setHistory] = useState<MediaAssignment>();
  const [confirmation, setConfirmation] = useState<PendingAction>();
  const [dragged, setDragged] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const mutation = useMutation();
  const items = loaded.data?.items ?? [];
  const media = items.filter(({ kind }) => kind !== "document");
  const docs = items.filter(({ kind }) => kind === "document");
  const previewOnly = view === "overview";
  const showMedia = view !== "documents";
  const showDocs = view !== "media";
  const canWrite =
    write && !previewOnly && Boolean(loaded.fresh) && !mutation.pending;
  const filesAvailable = loaded.data?.filesAvailable === true;
  const variant = effective.data?.groupId ? effective.data : null;
  const hasEffectiveMain = (item: MediaAssignment) =>
    variant
      ? variant.items.some(
          (row) =>
            row.source === "child" &&
            row.media.id === item.id &&
            row.effectiveMain,
        )
      : item.main;
  const mainMissing = variant
    ? !variant.noMain &&
      variant.items.some(({ media }) => media.kind === "image") &&
      !variant.items.some(({ effectiveMain }) => effectiveMain)
    : media.some(({ kind }) => kind === "image") &&
      !media.some(({ main }) => main);

  function title(item: MediaAssignment) {
    return mediaLabel(item, language, languages.defaultLanguage, locale);
  }

  function refresh() {
    loaded.refresh();
    effective.refresh();
    onChanged?.();
  }

  async function writeChange(task: () => Promise<unknown>, feedback: string) {
    setNotice(undefined);
    const changed = await mutation.run(async () => {
      try {
        await task();
        return true;
      } catch (error) {
        throw new Error(mediaError(error, locale));
      }
    });
    if (changed) {
      setNotice(feedback);
      refresh();
    }
  }

  function move(sourceId: string, targetId: string) {
    if (!canWrite || sourceId === targetId) return;
    const reordered = [...items];
    const from = reordered.findIndex(({ id }) => id === sourceId);
    const to = reordered.findIndex(({ id }) => id === targetId);
    if (from < 0 || to < 0) return;
    const [item] = reordered.splice(from, 1);
    if (!item) return;
    reordered.splice(to, 0, item);
    void writeChange(
      () =>
        put(path + "/order", {
          items: reordered.map(({ id, version }) => ({ id, version })),
        }),
      L("Reihenfolge gespeichert.", "Order saved."),
    );
  }

  function drop(event: DragEvent, target: MediaAssignment) {
    if (!canWrite) return;
    const sourceId = event.dataTransfer.getData(mediaDragType);
    if (!sourceId) return;
    event.preventDefault();
    move(sourceId, target.id);
    setDragged(undefined);
  }

  function controls(item: MediaAssignment) {
    const current = item.currentVersion;
    return (
      <div className={styles.actions}>
        {mediaStillVersion(item) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setPreview(item)}
          >
            {item.kind === "video"
              ? L("Video-Vorschaubild ansehen", "View video poster")
              : L("Bildvorschau", "Image preview")}
          </Button>
        )}
        <VersionDownload path={path} item={item} version={current} L={L} />
        {!previewOnly && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setHistory(item)}
          >
            {L("Versionshistorie", "Version history")}
          </Button>
        )}
        {canWrite && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setEditor({ action: "edit", item })}
            >
              {L("Bearbeiten", "Edit")}
            </Button>
            {filesAvailable && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setEditor({ action: "replace", item })}
              >
                {L("Neue Version", "New version")}
              </Button>
            )}
            {settings &&
              item.visibility === "external" &&
              !item.release &&
              current.distributionSafe && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setConfirmation({
                      action: "release",
                      item,
                      version: current,
                    })
                  }
                >
                  {L("Version freigeben", "Release version")}
                </Button>
              )}
            {settings && item.release && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (item.release?.versionId === current.id)
                    setConfirmation({
                      action: "revoke",
                      item,
                      version: current,
                    });
                  else setHistory(item);
                }}
              >
                {L("Freigabe widerrufen", "Revoke release")}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                setConfirmation({ action: "remove", item, version: current })
              }
            >
              {L("Zuordnung entfernen", "Remove assignment")}
            </Button>
          </>
        )}
        {settings &&
          canWrite &&
          item.visibility === "external" &&
          !current.distributionSafe && (
            <p className="field-hint">
              {L(
                current.file?.mime === "application/pdf"
                  ? "Für hochgeladene PDF-Dateien fehlt die Sicherheitsprüfung zur externen Bereitstellung."
                  : "Diese Fassung eignet sich nur für die interne Verwendung.",
                current.file?.mime === "application/pdf"
                  ? "Uploaded PDFs require a safety scan for external distribution."
                  : "This revision is eligible for internal use.",
              )}
            </p>
          )}
      </div>
    );
  }

  function createActions(kind: MediaKind) {
    const label =
      kind === "image"
        ? L("Bilder hochladen", "Upload images")
        : kind === "video"
          ? L("Video hochladen", "Upload video")
          : L("Dokument hochladen", "Upload document");
    return (
      <div className={styles.actions}>
        {filesAvailable && (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditor({ action: "upload", kind })}
            >
              {label}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditor({ action: "reuse", kind })}
            >
              {kind === "image"
                ? L("Vorhandenes Bild zuordnen", "Attach existing image")
                : kind === "video"
                  ? L("Vorhandenes Video zuordnen", "Attach existing video")
                  : L(
                      "Vorhandenes Dokument zuordnen",
                      "Attach existing document",
                    )}
            </Button>
          </>
        )}
        {kind === "video" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setEditor({ action: "external", kind })}
          >
            {L("Externes Video hinzufügen", "Add external video")}
          </Button>
        )}
      </div>
    );
  }

  if (loaded.error && !loaded.data)
    return (
      <InventoryRequestError
        error={loaded.error}
        retry={loaded.refresh}
        locale={locale}
      />
    );
  if (!loaded.data)
    return <Loading label={L("Medien werden geladen …", "Loading media…")} />;

  return (
    <div className={styles.stack}>
      {loaded.error && (
        <InventoryRequestError
          error={loaded.error}
          retry={loaded.refresh}
          locale={locale}
        />
      )}
      {!filesAvailable && write && !previewOnly && (
        <Alert kind="info">
          {L(
            "Die Projektdateiablage ist derzeit nicht verfügbar.",
            "Project file storage is unavailable.",
          )}
        </Alert>
      )}
      {notice && <p role="status">{notice}</p>}
      {mutation.error && (
        <Alert kind="error">
          <div className={styles.actions}>
            <p>{mutation.error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                mutation.clear();
                refresh();
              }}
            >
              {L("Aktuellen Stand laden", "Reload current records")}
            </Button>
          </div>
        </Alert>
      )}
      <div>
        <FieldLabel htmlFor={idPrefix + "-language"}>
          {L("Sprache der Medienansicht", "Media view language")}
        </FieldLabel>
        <select
          id={idPrefix + "-language"}
          className="input"
          value={language}
          onChange={(event) => setPicked(event.currentTarget.value)}
        >
          {languages.languages.map((code) => (
            <option key={code} value={code}>
              {languageName(code, locale)} ({code})
            </option>
          ))}
        </select>
      </div>
      {showMedia && (
        <section
          className={styles.stack}
          aria-label={L("Mediengalerie", "Media gallery")}
        >
          {canWrite && createActions("image")}
          {canWrite && owner === "articles" && createActions("video")}
          {mainMissing && (
            <p role="status">
              {L("Kein Hauptbild ausgewählt.", "No main image selected.")}
            </p>
          )}
          {previewOnly && media.length > 3 && (
            <p>
              {L(
                `3 von ${media.length} Medien`,
                `3 of ${media.length} media items`,
              )}
            </p>
          )}
          {media.length ? (
            <ol
              className={styles.gallery}
              aria-label={L("Medienreihenfolge", "Media order")}
            >
              {(previewOnly ? media.slice(0, 3) : media).map((item, index) => {
                const still = mediaStillVersion(item);
                const alt = mediaAlt(item, language, languages.defaultLanguage);
                return (
                  <li
                    key={item.id}
                    className={styles.card}
                    data-dragging={dragged === item.id || undefined}
                    onDragOver={(event) => {
                      if (
                        canWrite &&
                        event.dataTransfer.types.includes(mediaDragType)
                      ) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                      }
                    }}
                    onDrop={(event) => drop(event, item)}
                  >
                    {still && (
                      <div className={styles.mediaFrame}>
                        {/* Authenticated inventory derivative. Do not send through the public Next image optimizer. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={mediaBytes(path, item.id, still, "thumbnail")}
                          alt={alt}
                          loading="lazy"
                        />
                      </div>
                    )}
                    <h4>{title(item)}</h4>
                    <p className="field-hint">
                      {mediaRoleLabel(item.role, locale)} ·{" "}
                      <Visibility {...{ item, L }} />
                    </p>
                    <div className={styles.actions}>
                      {variant && (
                        <Badge tone="neutral">
                          {L("Eigene Zuordnung", "Own assignment")}
                        </Badge>
                      )}
                      {hasEffectiveMain(item) && (
                        <Badge tone="success">
                          {L("Hauptbild", "Main image")}
                        </Badge>
                      )}
                      {!previewOnly && <ReleaseBadge {...{ item, L }} />}
                    </div>
                    {canWrite && (
                      <div className={styles.actions}>
                        {item.kind === "image" && !item.main && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void writeChange(
                                () =>
                                  patch(assignmentPath(path, item.id), {
                                    version: item.version,
                                    main: true,
                                  }),
                                L(
                                  "Hauptbild gespeichert.",
                                  "Main image saved.",
                                ),
                              )
                            }
                          >
                            {L("Als Hauptbild wählen", "Set as main image")}
                          </Button>
                        )}
                        <span
                          draggable
                          className={styles.dragHandle}
                          aria-hidden="true"
                          title={L("Ziehen zum Sortieren", "Drag to reorder")}
                          onDragStart={(event) => {
                            event.dataTransfer.setData(mediaDragType, item.id);
                            event.dataTransfer.effectAllowed = "move";
                            setDragged(item.id);
                          }}
                          onDragEnd={() => setDragged(undefined)}
                        >
                          <GripVertical size={18} />
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={index === 0}
                          aria-label={L(
                            `${title(item)} nach oben`,
                            `Move ${title(item)} up`,
                          )}
                          onClick={() => {
                            const previous = media[index - 1];
                            if (previous) move(item.id, previous.id);
                          }}
                        >
                          <ArrowUp size={15} aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={index + 1 >= media.length}
                          aria-label={L(
                            `${title(item)} nach unten`,
                            `Move ${title(item)} down`,
                          )}
                          onClick={() => {
                            const next = media[index + 1];
                            if (next) move(item.id, next.id);
                          }}
                        >
                          <ArrowDown size={15} aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                    {controls(item)}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p>
              {variant
                ? L(
                    "Keine eigenen Bilder oder Videos zugeordnet.",
                    "No own images or videos attached.",
                  )
                : L(
                    "Keine Bilder oder Videos zugeordnet.",
                    "No images or videos attached.",
                  )}
            </p>
          )}
        </section>
      )}
      {showDocs && (
        <section
          className={styles.stack}
          aria-label={L("Dokumentliste", "Document list")}
        >
          {view !== "documents" && <h3>{L("Dokumente", "Documents")}</h3>}
          {canWrite && createActions("document")}
          {canWrite && filesAvailable && children?.(docs, refresh, languages)}
          {previewOnly && docs.length > 3 && (
            <p>
              {L(
                `3 von ${docs.length} Dokumenten`,
                `3 of ${docs.length} documents`,
              )}
            </p>
          )}
          {!docs.length ? (
            <p>
              {variant
                ? L(
                    "Keine eigenen Dokumente zugeordnet.",
                    "No own documents attached.",
                  )
                : L("Keine Dokumente zugeordnet.", "No documents attached.")}
            </p>
          ) : previewOnly ? (
            <ul>
              {docs.slice(0, 3).map((item) => (
                <li key={item.id}>
                  {title(item)} · {item.currentVersion.label}
                </li>
              ))}
            </ul>
          ) : (
            <div
              className={styles.tableScroll}
              role="region"
              aria-label={L("Dokumenttabelle", "Document table")}
              tabIndex={0}
            >
              <table className={styles.table}>
                <thead>
                  <tr>
                    {[
                      L("Dokumentname", "Document name"),
                      L("Dokumenttyp", "Document type"),
                      L("Sprache", "Language"),
                      L("Aktuelle Version", "Current version"),
                      L("Größe", "Size"),
                      L("Gültigkeit", "Validity"),
                      L("Sichtbarkeit", "Visibility"),
                      L("Freigabe", "Release"),
                      L("Letzte Änderung", "Last change"),
                    ].map((text) => (
                      <th key={text} scope="col">
                        {text}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {docs.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className={styles.stack}>
                          <strong>{title(item)}</strong>
                          {controls(item)}
                        </div>
                      </td>
                      <td>{mediaRoleLabel(item.role, locale)}</td>
                      <td>
                        {item.currentVersion.language
                          ? languageName(item.currentVersion.language, locale)
                          : "—"}
                      </td>
                      <td>{item.currentVersion.label}</td>
                      <td>
                        {byteSize(item.currentVersion.file?.size, locale)}
                      </td>
                      <td>
                        {mediaDate(item.currentVersion.validFrom, locale)} –{" "}
                        {mediaDate(item.currentVersion.validUntil, locale)}
                      </td>
                      <td>
                        <Visibility {...{ item, L }} />
                      </td>
                      <td>
                        <ReleaseBadge {...{ item, L }} />
                      </td>
                      <td>{mediaDate(item.updatedAt, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {owner === "articles" && (
        <InheritedVariantMedia
          base={base}
          locale={locale}
          language={language}
          defaultLanguage={languages.defaultLanguage}
          view={view}
          write={write && !previewOnly}
          loaded={effective}
          onChanged={() => onChanged?.()}
        />
      )}
      {editor && (
        <MediaEditor
          edit={editor}
          posterChoices={media
            .filter(({ kind }) => kind === "image")
            .map((image) => ({ id: image.assetId, label: title(image) }))}
          {...{ path, locale, languages }}
          onClose={() => setEditor(undefined)}
          onChanged={refresh}
        />
      )}
      {preview && previewVersion && (
        <MediaModal title={title(preview)} close={() => setPreview(undefined)}>
          <div className={styles.stack}>
            <div className={styles.preview}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={mediaBytes(path, preview.id, previewVersion, "preview")}
                alt={mediaAlt(preview, language, languages.defaultLanguage)}
              />
            </div>
            <VersionDownload
              path={path}
              item={preview}
              version={preview.currentVersion}
              L={L}
            />
          </div>
        </MediaModal>
      )}
      {history && (
        <VersionHistory
          path={path}
          item={history}
          title={title(history)}
          locale={locale}
          write={canWrite}
          approve={canWrite && settings}
          L={L}
          onClose={() => setHistory(undefined)}
          onAction={(task) => {
            setHistory(undefined);
            setConfirmation(task);
          }}
        />
      )}
      {confirmation && (
        <ActionReview
          task={confirmation}
          locale={locale}
          path={path}
          title={title(confirmation.item)}
          onClose={() => setConfirmation(undefined)}
          onChanged={refresh}
        />
      )}
    </div>
  );
}
