"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Eye,
  History,
  RotateCcw,
  Save,
  Upload,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api, ApiError, post, put, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import type {
  StudioLayout,
  StudioMode,
} from "../../../../../packages/studio/src/layout";
import type {
  StudioDetail,
  StudioIssue,
  StudioPersonalDetail,
  StudioValidation,
  StudioVersions,
} from "./api";
import { StudioLayoutUpdateAction } from "./layout-update-action";
import { studioTitle } from "./paths";
import { toPuckData } from "./puck-adapter";
import { StudioPuckEditor, StudioPuckPreview } from "./puck-surface";
import styles from "./studio.module.css";

type Confirmation =
  | { kind: "publish" | "standard" | "reload" | "personal-reset" }
  | { kind: "restore"; revision: number };

function editorLayout(detail: StudioDetail): StudioLayout {
  return (
    detail.draft?.layout ?? detail.published?.layout ?? detail.standardLayout
  );
}

function editorName(detail: StudioDetail, locale: Locale): string {
  return (
    detail.draft?.name ?? detail.published?.name ?? detail.view.label[locale]
  );
}

function studioIssues(error: ApiError): StudioIssue[] {
  const values = Array.isArray(error.detail)
    ? error.detail
    : typeof error.detail === "object" &&
        error.detail !== null &&
        "issues" in error.detail
      ? error.detail.issues
      : [];
  return Array.isArray(values)
    ? values.filter(
        (value): value is StudioIssue =>
          typeof value?.path === "string" && typeof value?.message === "string",
      )
    : [];
}

function HistoryDialog({
  path,
  locale,
  dirty,
  permissions,
  onRestore,
  onClose,
}: {
  path: string;
  locale: Locale;
  dirty: boolean;
  permissions: StudioDetail["view"]["permissions"];
  onRestore: (revision: number) => void;
  onClose: () => void;
}) {
  const [before, setBefore] = useState<number | null>(null);
  const versions = useResource<StudioVersions>(
    `${path}/versions${before === null ? "" : `?beforeRevision=${before}`}`,
  );
  const de = locale === "de";
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <Modal
      title={de ? "Layoutversionen" : "Layout versions"}
      onClose={onClose}
      wide
    >
      {versions.error ? (
        <Alert kind="error">
          <p>
            {de
              ? "Die Versionen konnten nicht geladen werden."
              : "Could not load versions."}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={versions.refresh}
          >
            {de ? "Erneut versuchen" : "Try again"}
          </Button>
        </Alert>
      ) : !versions.data ? (
        <Loading
          label={de ? "Versionen werden geladen …" : "Loading versions…"}
        />
      ) : versions.data.versions.length === 0 ? (
        <Alert>
          {de
            ? "Es gibt noch keine veröffentlichten Versionen."
            : "No layouts have been published yet."}
        </Alert>
      ) : (
        <>
          <ul className={styles.viewList}>
            {versions.data.versions.map((version) => (
              <li key={version.revision}>
                <div>
                  <strong>{version.name}</strong>
                  <small>
                    {de ? "Version" : "Version"} {version.revision} ·{" "}
                    {date.format(
                      new Date(version.publishedAt ?? version.updatedAt),
                    )}
                  </small>
                </div>
                {version.status === "published" ? (
                  <Badge tone="success">{de ? "Aktiv" : "Active"}</Badge>
                ) : (
                  version.status === "archived" &&
                  permissions.restore && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={dirty}
                      onClick={() => onRestore(version.revision)}
                    >
                      {de ? "Wiederherstellen" : "Restore"}
                    </Button>
                  )
                )}
              </li>
            ))}
          </ul>
          {permissions.restore && dirty && (
            <p className={styles.hint}>
              {de
                ? "Speichere deine Änderungen, bevor du eine Version wiederherstellst."
                : "Save your changes before restoring a version."}
            </p>
          )}
          <div className={styles.inlineActions}>
            {before !== null && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setBefore(null)}
              >
                {de ? "Neueste Versionen" : "Latest versions"}
              </Button>
            )}
            {versions.data.nextBeforeRevision != null && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setBefore(versions.data!.nextBeforeRevision)}
              >
                {de ? "Ältere Versionen" : "Older versions"}
              </Button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

export function StudioDesigner({
  initial,
  initialPersonal,
  locale,
  path,
  returnTo,
}: {
  initial: StudioDetail;
  initialPersonal?: StudioPersonalDetail;
  locale: Locale;
  path: string;
  returnTo: string;
}) {
  const nameId = useId();
  const modeId = useId();
  const deviceId = useId();
  const sampleId = useId();
  const [detail, setDetail] = useState(initial);
  const [personal, setPersonal] = useState(initialPersonal);
  const [editorRegistry, setEditorRegistry] = useState(initial);
  const [layout, setLayout] = useState(() => editorLayout(initial));
  const [nameOverride, setNameOverride] = useState<string | null>(null);
  const name = nameOverride ?? editorName(detail, locale);
  const [mount, setMount] = useState(0);
  const [preview, setPreview] = useState(false);
  const [previewMode, setPreviewMode] = useState<StudioMode>(
    initial.view.permissions.edit ? "edit" : "view",
  );
  const [previewDevice, setPreviewDevice] = useState("desktop");
  const [sampleRecord, setSampleRecord] = useState("");
  const [history, setHistory] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [pending, setPending] = useState(false);
  const [issues, setIssues] = useState<StudioIssue[]>([]);
  const [warnings, setWarnings] = useState<StudioIssue[]>([]);
  const [information, setInformation] = useState<StudioIssue[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const busy = useRef(false);
  const de = locale === "de";
  const t = (german: string, english: string) => (de ? german : english);
  const { permissions } = detail.view;
  const changedLayout =
    JSON.stringify(toPuckData(layout)) !==
    JSON.stringify(toPuckData(editorLayout(detail)));
  const dirty =
    changedLayout || (!personal && name !== editorName(detail, locale));
  const canSave = permissions.edit && name.trim().length > 0 && dirty;
  const savedDraft = detail.draft?.layout != null && !dirty;
  const showPreview = preview || !permissions.edit;
  const advanced = layout.schemaVersion === 2;
  const modes = (advanced ? detail.definition?.modes : null) ?? [
    "view",
    "edit",
  ];
  const activeMode = modes.includes(previewMode) ? previewMode : modes[0];
  const examples = advanced ? (detail.definition?.previewContexts ?? []) : [];
  const selectedSample =
    examples.find((sample) => sample.id === sampleRecord) ??
    examples.find((sample) => sample.mode === activeMode) ??
    examples[0];
  const modeLabels = {
    create: t("Anlegen", "Create"),
    edit: t("Bearbeiten", "Edit"),
    view: advanced ? t("Schreibgeschützt", "Read only") : t("Ansehen", "View"),
  };

  function clearNotice() {
    setNotice("");
    setIssues([]);
    setWarnings([]);
    setInformation([]);
    setError("");
  }

  function applyDetail(updated: StudioDetail, resetEditor: boolean) {
    setDetail(updated);
    setLayout(editorLayout(updated));
    setNameOverride(null);
    if (resetEditor) {
      setEditorRegistry(updated);
      setMount((key) => key + 1);
    }
  }

  async function run(task: () => Promise<void>): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    clearNotice();
    try {
      await task();
      return true;
    } catch (failure) {
      if (failure instanceof ApiError) {
        const revisionConflict =
          failure.status === 409 &&
          (failure.code === "STUDIO_REVISION_CONFLICT" ||
            failure.code === "STUDIO_PERSONAL_BASE_CONFLICT" ||
            failure.code === "STUDIO_PERSONAL_REVISION_CONFLICT");
        setConflict(revisionConflict);
        setError(
          revisionConflict
            ? t(
                "Das Layout wurde inzwischen geändert. Lade die aktuelle Version, bevor du weitermachst.",
                "The layout changed in another session. Load the latest version before continuing.",
              )
            : failure.status === 403 || failure.status === 404
              ? t(
                  "Diese Aktion ist für dich in diesem Projekt nicht verfügbar.",
                  "This action is unavailable for you in this project.",
                )
              : t(
                  "Die Aktion konnte nicht abgeschlossen werden.",
                  "The action could not be completed.",
                ),
        );
        setIssues(studioIssues(failure));
      } else {
        setError(
          t(
            "Die Verbindung wurde unterbrochen. Versuche es erneut.",
            "The connection was interrupted. Try again.",
          ),
        );
      }
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function save() {
    if (!canSave || conflict) return Promise.resolve(false);
    return run(async () => {
      if (personal) {
        const updated = await put<StudioPersonalDetail>(path, {
          layout,
          expectedRevision: personal.revision,
          baseToken: personal.baseToken,
        });
        setPersonal(updated);
        applyDetail(
          updated.detail,
          JSON.stringify(toPuckData(updated.detail.standardLayout)) !==
            JSON.stringify(toPuckData(layout)),
        );
        setNotice(
          t("Persönliches Layout gespeichert.", "Personal layout saved."),
        );
        return;
      }
      const updated = await put<StudioDetail>(`${path}/draft`, {
        layout,
        name: name.trim(),
        expectedRevision: detail.revision,
      });
      applyDetail(updated, false);
      setNotice(t("Entwurf gespeichert.", "Draft saved."));
    });
  }

  const transition = useRecordTransition({
    dirty,
    saving: pending,
    save,
    discard: () => applyDetail(detail, false),
    locale,
  });

  function validate() {
    return run(async () => {
      const check = await post<StudioValidation>(`${path}/validate`, {
        layout,
      });
      setWarnings(check.warnings ?? []);
      setInformation(check.information ?? []);
      if (check.valid)
        setNotice(
          t(
            "Das Layout ist veröffentlichungsfähig.",
            "The layout is ready to publish.",
          ),
        );
      else {
        setError(
          t("Prüfe die markierten Layoutangaben.", "Review the layout issues."),
        );
        setIssues(check.issues);
      }
    });
  }

  function confirm() {
    if (!confirmation) return Promise.resolve(false);
    const action = confirmation;
    return run(async () => {
      if (action.kind === "reload") {
        if (personal) {
          const reloaded = await api<StudioPersonalDetail>(path);
          setPersonal(reloaded);
          applyDetail(reloaded.detail, true);
        } else {
          const reloaded = await api<StudioDetail>(path);
          applyDetail(reloaded, true);
        }
        setNotice(t("Aktuelle Version geladen.", "Latest version loaded."));
      } else if (action.kind === "personal-reset") {
        if (!personal) return;
        const updated = await post<StudioPersonalDetail>(`${path}/reset`, {
          expectedRevision: personal.revision,
          baseToken: personal.baseToken,
        });
        setPersonal(updated);
        applyDetail(updated.detail, true);
        setNotice(
          t("Persönliches Layout zurückgesetzt.", "Personal layout reset."),
        );
      } else {
        const operation = {
          publish: "publish",
          standard: "restore-standard",
          restore: "restore",
        }[action.kind];
        const updated = await post<StudioDetail>(`${path}/${operation}`, {
          expectedRevision: detail.revision,
          ...(action.kind === "restore" ? { revision: action.revision } : {}),
        });
        applyDetail(updated, action.kind !== "publish");
        setNotice(
          action.kind === "publish"
            ? t("Layout veröffentlicht.", "Layout published.")
            : t("Layout wiederhergestellt.", "Layout restored."),
        );
      }
      setConflict(false);
      setConfirmation(null);
    });
  }

  const confirmationCopy = {
    publish: {
      title: t("Layout veröffentlichen", "Publish layout"),
      description: t(
        "Der gespeicherte Entwurf wird für diese Ansicht im ausgewählten Projekt aktiv.",
        "The saved draft will become active for this view in the selected project.",
      ),
      action: t("Veröffentlichen", "Publish"),
    },
    restore: {
      title: t("Layoutversion wiederherstellen", "Restore layout version"),
      description: t(
        "Die gewählte Version wird aktiv. Die aktuelle Veröffentlichung bleibt im Versionsverlauf. Der gespeicherte Entwurf wird verworfen.",
        "The selected version becomes active. The current publication remains in the history. The saved draft is discarded.",
      ),
      action: t("Wiederherstellen", "Restore"),
    },
    standard: {
      title: t("Standardlayout wiederherstellen", "Restore standard layout"),
      description: t(
        "Das mitgelieferte Standardlayout wird aktiv. Die aktuelle Veröffentlichung bleibt im Versionsverlauf. Der gespeicherte Entwurf wird verworfen.",
        "The shipped standard layout becomes active. The current publication remains in the history. The saved draft is discarded.",
      ),
      action: t("Wiederherstellen", "Restore"),
    },
    "personal-reset": {
      title: t("Persönliches Layout zurücksetzen", "Reset personal layout"),
      description: t(
        "Für diese Ansicht wird wieder das Layout deines Profils oder Projekts verwendet.",
        "This view will use your profile or project layout again.",
      ),
      action: t("Zurücksetzen", "Reset"),
    },
    reload: {
      title: t("Aktuelle Version laden", "Load latest version"),
      description: t(
        "Die aktuelle Version wird geladen. Ungespeicherte Änderungen gehen verloren.",
        "The latest version will load. Unsaved changes will be discarded.",
      ),
      action: t("Version laden", "Load version"),
    },
  };
  const confirmationText = confirmation && confirmationCopy[confirmation.kind];

  function feedback(): ReactNode {
    if (!error) return null;
    return (
      <Alert kind="error">
        <p>{error}</p>
        {issues.length > 0 && (
          <ul className={styles.issues}>
            {issues.map((issue, index) => (
              <li key={`${issue.path}-${index}`}>
                {issue.message} <code>{issue.path}</code>
              </li>
            ))}
          </ul>
        )}
        {conflict && confirmation?.kind !== "reload" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              clearNotice();
              setConfirmation({ kind: "reload" });
            }}
          >
            {t("Aktuelle Version laden", "Load latest version")}
          </Button>
        )}
      </Alert>
    );
  }

  return (
    <div
      className={styles.designer}
      data-studio-personal={personal ? "" : undefined}
    >
      <PageHead
        title={
          personal
            ? t("Persönliches Formularlayout", "Personal form layout")
            : studioTitle[locale]
        }
        description={detail.view.label[locale]}
      >
        <Button type="button" variant="outline" asChild>
          <Link href={returnTo} data-record-navigation="reset">
            <ArrowLeft aria-hidden="true" size={16} />{" "}
            {t("Editor verlassen", "Exit editor")}
          </Link>
        </Button>
      </PageHead>
      <section
        className={styles.toolbar}
        aria-label={t("Layoutaktionen", "Layout actions")}
      >
        <div className={styles.layoutState}>
          {!personal && (
            <div className={styles.name}>
              <FieldLabel htmlFor={nameId}>
                {t("Layoutname", "Layout name")}
              </FieldLabel>
              <Input
                id={nameId}
                value={name}
                onChange={(event) => {
                  setNameOverride(event.target.value);
                  if (!conflict) clearNotice();
                }}
                maxLength={120}
                readOnly={!permissions.edit}
                disabled={pending}
              />
            </div>
          )}
          <div className={styles.badges} role="status">
            <Badge
              tone={
                personal?.status === "applied" || detail.published?.layout
                  ? "success"
                  : "neutral"
              }
            >
              {personal
                ? personal.status === "applied" || personal.status === "rebased"
                  ? t(
                      "Persönliche Anpassung aktiv",
                      "Personal customization active",
                    )
                  : t("Basislayout aktiv", "Base layout active")
                : detail.published?.layout
                  ? t(
                      `Aktiv · Version ${detail.published.revision}`,
                      `Active · Version ${detail.published.revision}`,
                    )
                  : t("Aktiv · Standardlayout", "Active · Standard layout")}
            </Badge>
            {dirty ? (
              <Badge tone="warning">{t("Ungespeichert", "Unsaved")}</Badge>
            ) : (
              detail.draft && (
                <Badge tone="blue">
                  {t("Entwurf gespeichert", "Draft saved")}
                </Badge>
              )
            )}
          </div>
        </div>
        <div className={styles.toolbarActions}>
          {permissions.edit && (
            <Button
              type="button"
              variant="outline"
              aria-pressed={preview}
              disabled={pending}
              onClick={() => setPreview(!preview)}
            >
              <Eye aria-hidden="true" size={16} />{" "}
              {preview
                ? t("Editor anzeigen", "Show editor")
                : t("Vorschau", "Preview")}
            </Button>
          )}
          {!personal && permissions.edit && (
            <Button
              type="button"
              variant="outline"
              disabled={pending || conflict}
              onClick={() => void validate()}
            >
              <Check aria-hidden="true" size={16} />{" "}
              {t("Layout prüfen", "Validate layout")}
            </Button>
          )}
          {!personal && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setHistory(true)}
            >
              <History aria-hidden="true" size={16} />{" "}
              {t("Layoutversionen", "Layout versions")}
            </Button>
          )}
          {personal?.hasSaved && (
            <Button
              type="button"
              variant="outline"
              disabled={pending || conflict}
              onClick={() => {
                clearNotice();
                setConfirmation({ kind: "personal-reset" });
              }}
            >
              <RotateCcw aria-hidden="true" size={16} />{" "}
              {t("Persönliches Layout zurücksetzen", "Reset personal layout")}
            </Button>
          )}
          {permissions.admin && (
            <Button
              type="button"
              variant="outline"
              disabled={
                dirty ||
                conflict ||
                pending ||
                (!detail.published?.layout && !detail.draft)
              }
              onClick={() => {
                clearNotice();
                setConfirmation({ kind: "standard" });
              }}
            >
              <RotateCcw aria-hidden="true" size={16} />{" "}
              {t("Standardlayout wiederherstellen", "Restore standard layout")}
            </Button>
          )}
          {permissions.edit &&
            !personal &&
            detail.draft?.compatible !== false &&
            (detail.draft?.layout || detail.published?.compatible !== false) && (
              <StudioLayoutUpdateAction
                viewKey={detail.view.key}
                layout={layout}
                locale={locale}
                disabled={pending || conflict}
                onApply={(updated) => {
                  clearNotice();
                  setLayout(updated);
                  setMount((version) => version + 1);
                  setNotice(t(
                    "Layout ergänzt. Speichere den Entwurf zur Prüfung.",
                    "Layout updated. Save the draft for review.",
                  ));
                }}
              />
            )}
          {permissions.edit && (
            <Button
              type="button"
              variant={permissions.publish ? "outline" : "default"}
              disabled={!canSave || conflict || pending}
              onClick={() => void save()}
            >
              <Save aria-hidden="true" size={16} />{" "}
              {personal
                ? t("Persönliches Layout speichern", "Save personal layout")
                : t("Entwurf speichern", "Save draft")}
            </Button>
          )}
          {permissions.publish && (
            <Button
              type="button"
              disabled={!savedDraft || conflict || pending}
              onClick={() => {
                clearNotice();
                setConfirmation({ kind: "publish" });
              }}
            >
              <Upload aria-hidden="true" size={16} />{" "}
              {t("Layout veröffentlichen", "Publish layout")}
            </Button>
          )}
        </div>
      </section>
      {personal && permissions.edit && (
        <Alert>
          <strong>{t("Erlaubte Anpassungen", "Allowed customizations")}</strong>
          <ul className={styles.issues}>
            {(
              [
                [
                  "fieldOrder",
                  t(
                    "Felder verschieben und Breite ändern",
                    "Move and resize fields",
                  ),
                ],
                [
                  "optionalVisibility",
                  t(
                    "Optionale Felder ein- und ausblenden",
                    "Show and hide optional fields",
                  ),
                ],
                ["tabOrder", t("Register umsortieren", "Reorder tabs")],
                [
                  "customGroups",
                  t(
                    "Eigene Register und Gruppen hinzufügen",
                    "Add custom tabs and groups",
                  ),
                ],
              ] as const
            ).map(([key, label]) => (
              <li key={key}>
                {label} ·{" "}
                {personal.policy[key]
                  ? t("Erlaubt", "Allowed")
                  : t("Gesperrt", "Locked")}
              </li>
            ))}
          </ul>
          {personal.policy.lockedNodeIds.length > 0 && (
            <p>
              {t(
                "Gesperrte Layoutbereiche und ihre Inhalte bleiben fest.",
                "Locked regions and their contents retain their positions.",
              )}
            </p>
          )}
        </Alert>
      )}
      {personal?.status === "incompatible" && (
        <Alert kind="warning">
          {t(
            "Deine persönliche Variante passt nicht mehr zum aktuellen Basislayout. Sie bleibt gespeichert. Du siehst jetzt das Basislayout.",
            "Your saved variant conflicts with the current base layout. The editor shows the base layout and keeps your saved variant.",
          )}
        </Alert>
      )}
      {personal?.status === "rebased" && (
        <Alert>
          {t(
            "Das Basislayout wurde aktualisiert. Deine kompatiblen Anpassungen sind aktiv.",
            "The base layout changed. Your compatible personal changes are active.",
          )}
        </Alert>
      )}
      {personal && !permissions.edit && (
        <Alert>
          {t(
            "Persönliche Änderungen sind für dieses Layout gesperrt.",
            "Personal changes are locked for this layout.",
          )}
        </Alert>
      )}
      {(detail.draft?.compatible === false ||
        detail.published?.compatible === false) && (
        <Alert kind="warning">
          {t(
            "Eine gespeicherte Layoutversion ist mit dieser Ansicht nicht mehr kompatibel. Studio zeigt das zuletzt verfügbare Layout.",
            "A stored layout version is incompatible with this view. Studio shows the latest available layout.",
          )}
        </Alert>
      )}
      {notice && <Alert kind="success">{notice}</Alert>}
      {warnings.length > 0 && (
        <Alert kind="warning">
          <strong>{t("Warnungen", "Warnings")}</strong>
          <ul className={styles.issues}>
            {warnings.map((issue, index) => (
              <li key={`${issue.path}-${index}`}>{issue.message}</li>
            ))}
          </ul>
        </Alert>
      )}
      {information.length > 0 && (
        <Alert>
          <strong>{t("Hinweise", "Information")}</strong>
          <ul className={styles.issues}>
            {information.map((issue, index) => (
              <li key={`${issue.path}-${index}`}>{issue.message}</li>
            ))}
          </ul>
        </Alert>
      )}
      {!confirmation && feedback()}
      {permissions.edit && (
        <div hidden={showPreview} inert={pending}>
          <StudioPuckEditor
            key={mount}
            detail={editorRegistry}
            personal={personal}
            initialLayout={layout}
            locale={locale}
            onChange={(value) => {
              if (
                JSON.stringify(toPuckData(value)) ===
                JSON.stringify(toPuckData(layout))
              )
                return;
              setLayout(value);
              if (!conflict) clearNotice();
            }}
          />
        </div>
      )}
      {showPreview && (
        <section
          className={styles.preview}
          aria-label={t("Layoutvorschau", "Layout preview")}
        >
          <div className={styles.previewHeader}>
            <div>
              <h2>{t("Layoutvorschau", "Layout preview")}</h2>
              <p>
                {t(
                  "Die Vorschau verwendet Beispieldaten.",
                  "This preview uses sample data.",
                )}
              </p>
            </div>
            <div className={styles.previewOptions}>
              {examples.length > 0 && (
                <div>
                  <FieldLabel htmlFor={sampleId}>
                    {t("Beispieldatensatz", "Sample record")}
                  </FieldLabel>
                  <select
                    id={sampleId}
                    className="input"
                    value={selectedSample?.id}
                    onChange={(event) => {
                      const sample = examples.find(
                        (example) => example.id === event.target.value,
                      );
                      if (!sample) return;
                      setSampleRecord(sample.id);
                      if (sample.mode && modes.includes(sample.mode))
                        setPreviewMode(sample.mode);
                    }}
                  >
                    {examples.map((sample) => (
                      <option value={sample.id} key={sample.id}>
                        {sample.label[locale]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {advanced && (
                <div>
                  <FieldLabel htmlFor={deviceId}>
                    {t("Vorschaugerät", "Preview device")}
                  </FieldLabel>
                  <select
                    id={deviceId}
                    className="input"
                    value={previewDevice}
                    onChange={(event) => setPreviewDevice(event.target.value)}
                  >
                    <option value="desktop">Desktop</option>
                    <option value="tablet">Tablet</option>
                    <option value="phone">{t("Smartphone", "Phone")}</option>
                  </select>
                </div>
              )}
              <div>
                <FieldLabel htmlFor={modeId}>
                  {t("Formularmodus", "Form mode")}
                </FieldLabel>
                <select
                  id={modeId}
                  className="input"
                  value={activeMode}
                  onChange={(event) => {
                    const value = modes.find(
                      (mode) => mode === event.target.value,
                    );
                    if (value) setPreviewMode(value);
                  }}
                >
                  {modes.map((mode) => (
                    <option key={mode} value={mode}>
                      {modeLabels[mode]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          <div
            className={styles.previewDevice}
            data-device={advanced ? previewDevice : undefined}
          >
            <StudioPuckPreview
              detail={detail}
              layout={layout}
              locale={locale}
              mode={activeMode}
              sample={selectedSample}
            />
          </div>
        </section>
      )}
      {history && (
        <HistoryDialog
          path={path}
          locale={locale}
          dirty={dirty || conflict}
          permissions={permissions}
          onClose={() => setHistory(false)}
          onRestore={(revision) => {
            clearNotice();
            setHistory(false);
            setConfirmation({ kind: "restore", revision });
          }}
        />
      )}
      {confirmationText && (
        <Modal
          title={confirmationText.title}
          description={confirmationText.description}
          onClose={() => {
            if (!pending) setConfirmation(null);
          }}
        >
          {feedback()}
          <div className={styles.inlineActions}>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmation(null)}
              disabled={pending}
            >
              {t("Abbrechen", "Cancel")}
            </Button>
            <Button
              type="button"
              onClick={() => void confirm()}
              disabled={pending || (conflict && confirmation.kind !== "reload")}
            >
              {confirmationText.action}
            </Button>
          </div>
        </Modal>
      )}
      {transition.dialog}
    </div>
  );
}
