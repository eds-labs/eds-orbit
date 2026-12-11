"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArrowLeft, Copy, History, Plus } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
  Tabs,
} from "@/components/ui/primitives";
import { ApiError, api, post, put, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { PageHead } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  studioProfileDocumentSchema,
  studioProfilePolicy,
  type StudioProfileDocument,
  type StudioProfileView,
} from "../../../../../packages/studio/src/profile";
import { studioProjectHref } from "./paths";
import { refreshStudioProfile } from "./profile-runtime";
import {
  profileAdminError,
  profileAdminHref,
  profileAdminPath,
  studioProfilesLabel,
  type ProfileCatalog,
  type ProfileDetail,
  type ProfileReference,
  type ProfileRevision,
  type ProfileTemplate,
  type ProfileVersionStatus,
  type ProfilesResponse,
} from "./profile-admin-api";
import {
  ProfileAssignments,
  ProfileGeneral,
  ProfilePolicyFields,
  ProfileViews,
  profileRoleLabel,
} from "./profile-admin-fields";
import {
  ProfileLayoutWorkspace,
  type ProfileLayoutSelection,
} from "./profile-admin-preview";
import styles from "./profile-admin.module.css";

type Translator = (de: string, en: string) => string;

type ProfileTab =
  "general" | "views" | "assignments" | "policy" | "preview" | "history";
type Feedback = { kind: "success" | "error"; message: string };

function profileDate(date: string, locale: Locale) {
  const value = new Date(date);
  return Number.isNaN(value.getTime())
    ? "—"
    : new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(value);
}

function statusLabel(status: ProfileVersionStatus, l: Translator) {
  switch (status) {
    case "draft":
      return l("Entwurf", "Draft");
    case "published":
      return l("Veröffentlicht", "Published");
    case "archived":
      return l("Archiviert", "Archived");
  }
}

function ProfileStatus({
  status,
  l,
}: {
  status: ProfileVersionStatus;
  l: Translator;
}) {
  return (
    <Badge
      tone={
        status === "published"
          ? "success"
          : status === "draft"
            ? "blue"
            : "neutral"
      }
    >
      {statusLabel(status, l)}
    </Badge>
  );
}

function ProfileResourceError({
  error,
  locale,
  retry,
}: {
  error: ApiError;
  locale: Locale;
  retry: () => void;
}) {
  return (
    <Alert
      kind={error.status === 403 || error.status === 404 ? "info" : "error"}
    >
      <p>{profileAdminError(error, locale)}</p>
      {error.status !== 403 && error.status !== 404 && (
        <Button type="button" size="sm" variant="outline" onClick={retry}>
          {locale === "de" ? "Erneut versuchen" : "Try again"}
        </Button>
      )}
    </Alert>
  );
}

export function StudioProfileAdmin({
  projectId,
  profileId,
  locale,
  projectName,
  system = false,
}: {
  projectId: string;
  profileId?: string;
  locale: Locale;
  projectName?: string;
  system?: boolean;
}) {
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  const listPath = profileAdminPath(projectId);
  const detailPath = profileId ? profileAdminPath(projectId, profileId) : null;
  const profiles = useResource<ProfilesResponse>(listPath);
  const profile = useResource<ProfileDetail>(detailPath);
  const catalogPath =
    detailPath && profile.path === detailPath && profile.data
      ? listPath + "/catalog"
      : null;
  const catalog = useResource<ProfileCatalog>(catalogPath);
  if (profiles.errorPath === listPath && profiles.error)
    return (
      <ProfileResourceError
        error={profiles.error}
        locale={locale}
        retry={profiles.refresh}
      />
    );
  if (profiles.path !== listPath || !profiles.data)
    return (
      <Loading
        label={l("Layoutprofile werden geladen …", "Loading layout profiles…")}
      />
    );
  if (!detailPath || !profileId)
    return (
      <ProfileOverview
        projectId={projectId}
        locale={locale}
        projectName={projectName}
        system={system}
        profiles={profiles.data}
      />
    );
  if (profile.errorPath === detailPath && profile.error)
    return (
      <ProfileResourceError
        error={profile.error}
        locale={locale}
        retry={profile.refresh}
      />
    );
  if (catalogPath && catalog.errorPath === catalogPath && catalog.error)
    return (
      <ProfileResourceError
        error={catalog.error}
        locale={locale}
        retry={catalog.refresh}
      />
    );
  if (
    profile.path !== detailPath ||
    !profile.data ||
    !catalogPath ||
    catalog.path !== catalogPath ||
    !catalog.data
  )
    return (
      <Loading
        label={l("Layoutprofil wird geladen …", "Loading layout profile…")}
      />
    );
  return (
    <ProfileDetails
      key={detailPath}
      initial={profile.data}
      catalog={catalog.data}
      canManage={profiles.data.canManage}
      projectId={projectId}
      projectName={projectName}
      locale={locale}
      system={system}
    />
  );
}

function ProfileOverview({
  projectId,
  locale,
  projectName,
  system,
  profiles,
}: {
  projectId: string;
  locale: Locale;
  projectName?: string;
  system: boolean;
  profiles: ProfilesResponse;
}) {
  const router = useRouter();
  const id = useId();
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  const [creating, setCreating] = useState(false);
  const [reference, setReference] = useState<ProfileReference>();
  const [name, setName] = useState("");
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const base = profileAdminPath(projectId);
  const templatesPath = profiles.canManageOrganizationTemplates
    ? base + "/templates"
    : null;
  const templates = useResource<{ templates: ProfileTemplate[] }>(
    templatesPath,
  );
  const [template, setTemplate] = useState<ProfileTemplate | null>(null);
  const done = (profile: ProfileDetail) =>
    router.push(profileAdminHref(projectId, profile.id, system));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !name.trim()) return;
    lock.current = true;
    setPending(true);
    setFeedback("");
    try {
      const profile = template
        ? await post<ProfileDetail>(
            `${base}/templates/${encodeURIComponent(template.id)}/apply`,
            { name: name.trim() },
          )
        : await post<ProfileDetail>(
            base,
            reference
              ? { reference: reference.key, locale, name: name.trim() }
              : {
                  document: studioProfileDocumentSchema.parse({
                    schemaVersion: 1,
                    name: name.trim(),
                  }),
                },
          );
      setCreating(false);
      setTemplate(null);
      done(profile);
    } catch (error) {
      setFeedback(profileAdminError(error, locale));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <div className={styles.page}>
      <PageHead
        title={studioProfilesLabel[locale]}
        description={projectName ?? "Orbit Studio"}
      >
        {!system && (
          <Button asChild variant="outline">
            <Link href={studioProjectHref(projectId)}>
              <ArrowLeft aria-hidden="true" />
              {l("Orbit Studio", "Orbit Studio")}
            </Link>
          </Button>
        )}
        {profiles.canManage && (
          <Button
            type="button"
            onClick={() => {
              setName("");
              setReference(undefined);
              setFeedback("");
              setCreating(true);
            }}
          >
            <Plus aria-hidden="true" />
            {l("Layoutprofil erstellen", "Create layout profile")}
          </Button>
        )}
      </PageHead>
      {profiles.profiles.length ? (
        <div
          className={styles.scroller}
          role="region"
          tabIndex={0}
          aria-label={l("Layoutprofilübersicht", "Layout profile overview")}
        >
          <table className={styles.table}>
            <caption className="sr-only">
              {l("Layoutprofile im Projekt", "Project layout profiles")}
            </caption>
            <thead>
              <tr>
                <th scope="col">{l("Profilname", "Profile name")}</th>
                <th scope="col">{l("Geltungsbereich", "Scope")}</th>
                <th scope="col">{l("Rollen", "Roles")}</th>
                <th scope="col">{l("Benutzer", "Users")}</th>
                <th scope="col">{l("Ansichten", "Views")}</th>
                <th scope="col">{l("Priorität", "Priority")}</th>
                <th scope="col">{l("Status", "Status")}</th>
                <th scope="col">{l("Letzte Änderung", "Last change")}</th>
              </tr>
            </thead>
            <tbody>
              {profiles.profiles.map((profile) => (
                <tr key={profile.id}>
                  <th scope="row">
                    <Link
                      href={profileAdminHref(projectId, profile.id, system)}
                    >
                      {profile.document.name}
                    </Link>
                    {profile.document.defaultForProject && (
                      <small className={styles.meta}>
                        {l("Projektstandard", "Project default")}
                      </small>
                    )}
                  </th>
                  <td>
                    {profile.origin === "organization"
                      ? l("Organisationsvorlage", "Organization template")
                      : l("Projekt", "Project")}
                  </td>
                  <td>
                    {profile.document.assignments.roles.length
                      ? profile.document.assignments.roles
                          .map((assignment) =>
                            [
                              profileRoleLabel(assignment.role, l),
                              assignment.module,
                            ]
                              .filter(Boolean)
                              .join(" · "),
                          )
                          .join(", ")
                      : "—"}
                  </td>
                  <td>{profile.document.assignments.userIds.length}</td>
                  <td>{profile.document.views.length}</td>
                  <td>{profile.document.priority}</td>
                  <td>
                    <ProfileStatus
                      status={profile.archived ? "archived" : profile.status}
                      l={l}
                    />
                  </td>
                  <td>{profileDate(profile.updatedAt, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title={l("Noch keine Layoutprofile", "No layout profiles yet")}
        />
      )}
      {templatesPath && (
        <section className={styles.section}>
          <h2>{l("Organisationsvorlagen", "Organization templates")}</h2>
          {templates.errorPath === templatesPath && templates.error ? (
            <ProfileResourceError
              error={templates.error}
              locale={locale}
              retry={templates.refresh}
            />
          ) : templates.path !== templatesPath || !templates.data ? (
            <Loading />
          ) : templates.data.templates.length ? (
            <ul className={styles.history}>
              {templates.data.templates.map((item) => (
                <li key={item.id} className={styles.previewHead}>
                  <div>
                    <strong>{item.name}</strong>
                    <small className={styles.meta}>
                      {profileDate(item.createdAt, locale)}
                    </small>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setTemplate(item);
                      setName(item.name);
                      setFeedback("");
                    }}
                  >
                    {l("Vorlage übernehmen", "Apply template")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>
              {l(
                "Noch keine Organisationsvorlagen.",
                "No organization templates yet.",
              )}
            </p>
          )}
        </section>
      )}
      {(creating || template) && (
        <Modal
          title={
            template
              ? l(
                  "Organisationsvorlage übernehmen",
                  "Apply organization template",
                )
              : l("Layoutprofil erstellen", "Create layout profile")
          }
          onClose={() => {
            if (pending) return;
            setCreating(false);
            setTemplate(null);
          }}
        >
          <form
            className={styles.form}
            onSubmit={(event) => void submit(event)}
          >
            {!template && !!profiles.references?.length && (
              <Field>
                <FieldLabel htmlFor={`${id}-reference`}>
                  {l("Startlayout", "Starting layout")}
                </FieldLabel>
                <select
                  className="input"
                  id={`${id}-reference`}
                  value={reference?.key ?? ""}
                  onChange={(event) => {
                    const selected = profiles.references?.find(
                      ({ key }) => key === event.target.value,
                    );
                    setReference(selected);
                    if (selected || name === reference?.label[locale])
                      setName(selected?.label[locale] ?? "");
                  }}
                >
                  <option value="">
                    {l("Leeres Profil", "Blank profile")}
                  </option>
                  {profiles.references.map(({ key, label }) => (
                    <option key={key} value={key}>
                      {label[locale]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={id}>
                {l("Profilname", "Profile name")}
              </FieldLabel>
              <Input
                id={id}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                required
              />
            </Field>
            {feedback && <Alert kind="error">{feedback}</Alert>}
            <div className={styles.actions}>
              <Button type="submit" disabled={pending || !name.trim()}>
                {l("Entwurf erstellen", "Create draft")}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

type ProfileVersions = {
  versions: ProfileRevision[];
  nextBeforeRevision: number | null;
};

type ProfileAction =
  | { kind: "publish" | "archive" | "reload" }
  | { kind: "restore"; version: ProfileRevision }
  | { kind: "duplicate" | "template"; name: string };

function ProfileDetails({
  initial,
  catalog,
  canManage,
  projectId,
  projectName,
  locale,
  system,
}: {
  initial: ProfileDetail;
  catalog: ProfileCatalog;
  canManage: boolean;
  projectId: string;
  projectName?: string;
  locale: Locale;
  system: boolean;
}) {
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  const router = useRouter();
  const id = useId();
  const [profile, setProfile] = useState(initial);
  const [document, setDocument] = useState(
    () => initial.draft?.document ?? initial.published?.document,
  );
  const [tab, setTab] = useState<ProfileTab>("general");
  const [layout, setLayout] = useState<ProfileLayoutSelection | null>(null);
  const [layoutDirty, setLayoutDirty] = useState(false);
  const [older, setOlder] = useState<ProfileVersions>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [pending, setPending] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [action, setAction] = useState<ProfileAction | null>(null);
  const lock = useRef(false);
  const profilePath = profileAdminPath(projectId, profile.id);
  const savedDocument = profile.draft?.document ?? profile.published?.document;
  const editable = canManage && !profile.archived && !pending;
  const dirty = JSON.stringify(savedDocument) !== JSON.stringify(document);
  const versionsPath = tab === "history" ? profilePath + "/versions" : null;
  const versions = useResource<ProfileVersions>(versionsPath);

  function accept(updated: ProfileDetail) {
    setProfile(updated);
    setDocument(updated.draft?.document ?? updated.published?.document);
    setConflict(false);
    setOlder(undefined);
    if (versionsPath) versions.refresh();
  }
  async function act(task: () => Promise<void>): Promise<boolean> {
    if (lock.current) return false;
    lock.current = true;
    setPending(true);
    setFeedback(undefined);
    try {
      await task();
      return true;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "STUDIO_PROFILE_REVISION_CONFLICT"
      )
        setConflict(true);
      setFeedback({ kind: "error", message: profileAdminError(error, locale) });
      return false;
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  const save = async (): Promise<boolean> => {
    const checked = studioProfileDocumentSchema.safeParse(document);
    if (!editable || !checked.success) {
      setFeedback({
        kind: "error",
        message: l(
          "Prüfe Profilname, Priorität und Layoutbereiche.",
          "Check the profile name, priority, and layout regions.",
        ),
      });
      return false;
    }
    return act(async () => {
      accept(
        await put<ProfileDetail>(profilePath + "/draft", {
          expectedRevision: profile.revision,
          document: checked.data,
        }),
      );
      setFeedback({
        kind: "success",
        message: l("Profilentwurf gespeichert.", "Profile draft saved."),
      });
    });
  };
  const transition = useRecordTransition({
    dirty: dirty || layoutDirty,
    saving: pending,
    save,
    discard: () => {
      setDocument(savedDocument);
      setLayout(null);
      setLayoutDirty(false);
    },
    saveBlockReason: layoutDirty
      ? l(
          "Übernimm zuerst das bearbeitete Layout in den Profilentwurf.",
          "Apply the edited layout to the profile draft first.",
        )
      : undefined,
    locale,
  });
  const updateDocument = (changes: Partial<StudioProfileDocument>) => {
    setDocument((before) => (before ? { ...before, ...changes } : before));
  };
  function closeLayout() {
    setLayout(null);
    setLayoutDirty(false);
  }
  function acceptLayout(configuration: Record<string, unknown>) {
    if (!document || !layout) return;
    const { choice, reference } = layout;
    const entry: StudioProfileView = {
      viewKey: choice.key,
      kind: choice.kind,
      source: "configuration",
      configuration,
      ...(reference?.policy ? { policy: reference.policy } : {}),
    };
    updateDocument({
      views: document.views.some(({ viewKey }) => viewKey === choice.key)
        ? document.views.map((view) =>
            view.viewKey === choice.key ? entry : view,
          )
        : [...document.views, entry],
    });
    closeLayout();
  }

  async function confirm(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!action) return;
    const selected = action;
    if (
      (selected.kind === "duplicate" || selected.kind === "template") &&
      !selected.name.trim()
    )
      return;
    setAction(null);
    await act(async () => {
      const expectedRevision = profile.revision;
      if (selected.kind === "reload") {
        accept(await api<ProfileDetail>(profilePath));
        return;
      }
      if (selected.kind === "duplicate") {
        const created = await post<ProfileDetail>(profilePath + "/duplicate", {
          expectedRevision,
          name: selected.name.trim(),
        });
        router.push(profileAdminHref(projectId, created.id, system));
        return;
      }
      if (selected.kind === "template") {
        if (!profile.published) return;
        await post(profileAdminPath(projectId) + "/templates", {
          profileId: profile.id,
          revision: profile.published.revision,
          name: selected.name.trim(),
        });
        setFeedback({
          kind: "success",
          message: l(
            "Organisationsvorlage erstellt.",
            "Organization template created.",
          ),
        });
        return;
      }
      const payload =
        selected.kind === "restore"
          ? { expectedRevision, revision: selected.version.revision }
          : { expectedRevision };
      accept(
        await post<ProfileDetail>(`${profilePath}/${selected.kind}`, payload),
      );
      refreshStudioProfile(projectId);
      const message =
        selected.kind === "publish"
          ? l("Layoutprofil veröffentlicht.", "Layout profile published.")
          : selected.kind === "archive"
            ? l("Layoutprofil archiviert.", "Layout profile archived.")
            : l(
                "Profilrevision wiederhergestellt.",
                "Profile revision restored.",
              );
      setFeedback({ kind: "success", message });
    });
  }

  const versionList = [
    ...(versions.data?.versions ?? []),
    ...(older?.versions ?? []),
  ];
  const before = older
    ? older.nextBeforeRevision
    : versions.data?.nextBeforeRevision;
  async function loadOlder() {
    if (!before) return;
    await act(async () => {
      const next = await api<ProfileVersions>(
        `${profilePath}/versions?beforeRevision=${before}`,
      );
      setOlder((previous) => ({
        ...next,
        versions: [...(previous?.versions ?? []), ...next.versions],
      }));
    });
  }

  if (!document)
    return (
      <Alert>
        {l(
          "Dieses Profil enthält keine Revision.",
          "This profile has no revision.",
        )}
      </Alert>
    );
  const status = profile.archived
    ? "archived"
    : profile.draft
      ? "draft"
      : "published";
  const tabs: Array<{ key: ProfileTab; label: string }> = [
    { key: "general", label: l("Allgemein", "General") },
    { key: "views", label: l("Ansichten", "Views") },
    { key: "assignments", label: l("Rollen und Benutzer", "Roles and users") },
    { key: "policy", label: l("Freigabepolitik", "Customization policy") },
    { key: "preview", label: l("Vorschau", "Preview") },
    { key: "history", label: l("Versionen", "Versions") },
  ];
  const actionTitle =
    action &&
    {
      publish: l("Layoutprofil veröffentlichen", "Publish layout profile"),
      archive: l("Layoutprofil archivieren", "Archive layout profile"),
      reload: l("Aktuellen Stand laden", "Reload current version"),
      duplicate: l("Layoutprofil duplizieren", "Duplicate layout profile"),
      template: l(
        "Organisationsvorlage erstellen",
        "Create organization template",
      ),
      restore: l("Profilrevision wiederherstellen", "Restore profile revision"),
    }[action.kind];

  if (layout)
    return (
      <>
        <ProfileLayoutWorkspace
          selection={layout}
          projectId={projectId}
          policy={document.policy}
          locale={locale}
          onClose={closeLayout}
          onAccept={acceptLayout}
          onEditState={setLayoutDirty}
        />
        {transition.dialog}
      </>
    );

  return (
    <div className={styles.page}>
      <PageHead
        title={document.name}
        description={projectName ?? studioProfilesLabel[locale]}
      >
        <Button asChild variant="outline">
          <Link href={profileAdminHref(projectId, undefined, system)}>
            <ArrowLeft aria-hidden="true" />
            {l("Layoutprofile", "Layout profiles")}
          </Link>
        </Button>
        {editable && (
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || !document.name.trim() || conflict}
            onClick={() => void save()}
          >
            {l("Entwurf speichern", "Save draft")}
          </Button>
        )}
        {editable && (
          <Button
            type="button"
            disabled={dirty || !profile.draft || conflict}
            onClick={() => setAction({ kind: "publish" })}
          >
            {l("Profil veröffentlichen", "Publish profile")}
          </Button>
        )}
      </PageHead>
      <section
        className={styles.section}
        aria-label={l("Profilstatus", "Profile status")}
      >
        <div className={styles.previewHead}>
          <div className={styles.actions}>
            <ProfileStatus status={status} l={l} />
            {dirty && (
              <Badge tone="warning">{l("Ungespeichert", "Unsaved")}</Badge>
            )}
            <small>
              {l("Revision", "Revision")} {profile.revision}
            </small>
          </div>
          {canManage && (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="outline"
                disabled={dirty || pending || conflict}
                onClick={() =>
                  setAction({
                    kind: "duplicate",
                    name: `${document.name.slice(0, 105)} (${l("Kopie", "copy")})`,
                  })
                }
              >
                <Copy aria-hidden="true" />
                {l("Duplizieren", "Duplicate")}
              </Button>
              {catalog.canManageOrganizationTemplates &&
                profile.published &&
                !profile.archived && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending || conflict}
                    onClick={() =>
                      setAction({
                        kind: "template",
                        name: profile.published!.document.name,
                      })
                    }
                  >
                    {l(
                      "Als Organisationsvorlage sichern",
                      "Save as organization template",
                    )}
                  </Button>
                )}
              {!profile.archived && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={dirty || pending || conflict}
                  onClick={() => setAction({ kind: "archive" })}
                >
                  <Archive aria-hidden="true" />
                  {l("Archivieren", "Archive")}
                </Button>
              )}
            </div>
          )}
        </div>
      </section>
      {feedback && (
        <Alert kind={feedback.kind}>
          <p>{feedback.message}</p>
          {conflict && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAction({ kind: "reload" })}
            >
              {l("Neu laden", "Reload")}
            </Button>
          )}
        </Alert>
      )}
      <Tabs
        idPrefix={id}
        label={l("Layoutprofil bearbeiten", "Edit layout profile")}
        value={tab}
        tabs={tabs}
        onChange={(key) => {
          const selected = tabs.find((item) => item.key === key);
          if (selected) setTab(selected.key);
        }}
      />
      <section
        className={styles.section}
        role="tabpanel"
        tabIndex={0}
        id={id + "-panel"}
        aria-labelledby={id + "-" + tab}
      >
        {tab === "general" && (
          <ProfileGeneral
            value={document}
            locale={locale}
            editable={editable}
            assignmentsAllowed={profile.origin === "project"}
            onChange={updateDocument}
          />
        )}
        {tab === "views" && (
          <ProfileViews
            key={profile.revision}
            views={document.views}
            catalog={catalog}
            locale={locale}
            editable={editable}
            onChange={(views) => updateDocument({ views })}
            onLayout={(choice, reference, edit) =>
              setLayout({ choice, reference, edit })
            }
          />
        )}
        {tab === "assignments" && (
          <>
            {document.defaultForProject && (
              <Alert>
                {l(
                  "Ein Projektstandard gilt für das gesamte Projekt.",
                  "A project default applies to the whole project.",
                )}
              </Alert>
            )}
            <ProfileAssignments
              value={document.assignments}
              catalog={catalog}
              locale={locale}
              editable={
                editable &&
                !document.defaultForProject &&
                profile.origin === "project"
              }
              onChange={(assignments) => updateDocument({ assignments })}
            />
          </>
        )}
        {tab === "policy" && (
          <ProfilePolicyFields
            key={profile.revision}
            policy={document.policy}
            locale={locale}
            editable={editable}
            onChange={(policy) => updateDocument({ policy })}
          />
        )}
        {tab === "preview" && (
          <ProfilePreviewPanel
            document={document}
            published={profile.published?.document}
            catalog={catalog}
            locale={locale}
            onOpen={(choice, reference, policy) =>
              setLayout({ choice, reference, policy, edit: false })
            }
          />
        )}
        {tab === "history" &&
          (versions.errorPath === versionsPath && versions.error ? (
            <ProfileResourceError
              error={versions.error}
              locale={locale}
              retry={versions.refresh}
            />
          ) : versions.path !== versionsPath || !versions.data ? (
            <Loading />
          ) : (
            <>
              <ul className={styles.history}>
                {versionList.map((version) => (
                  <li key={version.revision} className={styles.previewHead}>
                    <div>
                      <strong>
                        {l("Revision", "Revision")} {version.revision} ·{" "}
                        {version.document.name}
                      </strong>
                      <small className={styles.meta}>
                        {profileDate(version.createdAt, locale)}
                      </small>
                    </div>
                    <div className={styles.actions}>
                      <ProfileStatus status={version.status} l={l} />
                      {canManage && version.status !== "draft" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={dirty || pending || conflict}
                          onClick={() =>
                            setAction({ kind: "restore", version })
                          }
                        >
                          <History aria-hidden="true" />
                          {l("Wiederherstellen", "Restore")}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {before && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void loadOlder()}
                >
                  {l("Ältere Revisionen laden", "Load older revisions")}
                </Button>
              )}
            </>
          ))}
      </section>
      {action && actionTitle && (
        <Modal title={actionTitle} onClose={() => setAction(null)}>
          <form
            className={styles.form}
            onSubmit={(event) => void confirm(event)}
          >
            {(action.kind === "duplicate" || action.kind === "template") && (
              <Field>
                <FieldLabel htmlFor={id + "-copy"}>
                  {l("Name", "Name")}
                </FieldLabel>
                <Input
                  id={id + "-copy"}
                  maxLength={120}
                  required
                  value={action.name}
                  onChange={(event) =>
                    setAction({ ...action, name: event.target.value })
                  }
                />
              </Field>
            )}
            {action.kind === "publish" && (
              <p>
                {l(
                  "Die gespeicherte Revision wird für die zugeordneten Ansichten wirksam.",
                  "The saved revision becomes available for its assigned views.",
                )}
              </p>
            )}
            {action.kind === "archive" && (
              <p>
                {l(
                  "Betroffene Ansichten verwenden die nächste gültige Layoutebene.",
                  "Affected views will use the next applicable layout layer.",
                )}
              </p>
            )}
            {action.kind === "restore" && (
              <p>
                {l("Revision", "Revision")} {action.version.revision} ·{" "}
                {action.version.document.name}
              </p>
            )}
            <div className={styles.actions}>
              <Button type="submit">{actionTitle}</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAction(null)}
              >
                {l("Abbrechen", "Cancel")}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {transition.dialog}
    </div>
  );
}

function ProfilePreviewPanel({
  document,
  published,
  catalog,
  locale,
  onOpen,
}: {
  document: StudioProfileDocument;
  published?: StudioProfileDocument;
  catalog: ProfileCatalog;
  locale: Locale;
  onOpen: (
    choice: ProfileLayoutSelection["choice"],
    reference: StudioProfileView | undefined,
    policy: StudioProfileDocument["policy"],
  ) => void;
}) {
  const id = useId();
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  const [variant, setVariant] = useState("draft");
  const [viewKey, setViewKey] = useState("");
  const selected =
    catalog.views.find(({ key }) => key === viewKey) ?? catalog.views[0];
  const version = variant === "published" && published ? published : document;
  const reference = version.views.find(
    ({ kind, viewKey }) => viewKey === selected?.key && kind === selected.kind,
  );
  const unavailable = version.views.filter(
    (view) =>
      !catalog.views.some(
        (choice) => choice.key === view.viewKey && choice.kind === view.kind,
      ),
  );
  const result = studioProfilePolicy(version.policy, reference?.policy);

  return (
    <div className={styles.form}>
      <div className={styles.columns}>
        <Field>
          <FieldLabel htmlFor={id + "-version"}>
            {l("Profilvariante", "Profile variant")}
          </FieldLabel>
          <select
            id={id + "-version"}
            className="input"
            value={variant}
            onChange={(event) => setVariant(event.target.value)}
          >
            <option value="draft">
              {l("Projektentwurf", "Project draft")}
            </option>
            {published && (
              <option value="published">
                {l("Veröffentlichtes Profil", "Published profile")}
              </option>
            )}
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "-view"}>
            {l("Vorschauansicht", "Preview view")}
          </FieldLabel>
          <select
            id={id + "-view"}
            className="input"
            value={selected?.key ?? ""}
            onChange={(event) => setViewKey(event.target.value)}
          >
            {catalog.views.map((view) => (
              <option key={view.key} value={view.key}>
                {view.label[locale]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {selected && (
        <>
          <dl className={styles.summary}>
            <div>
              <dt>{l("Profil", "Profile")}</dt>
              <dd>{version.name}</dd>
            </div>
            <div>
              <dt>{l("Layoutquelle", "Layout source")}</dt>
              <dd>
                {!reference
                  ? l(
                      "Projektlayout oder ausgelieferter Standard",
                      "Project layout or delivered standard",
                    )
                  : reference.source === "configuration"
                    ? l("Profileigenes Layout", "Profile layout")
                    : reference.source === "revision"
                      ? `${l("Veröffentlichte Revision", "Published revision")} ${reference.revision}`
                      : l("Ausgelieferter Standard", "Delivered standard")}
              </dd>
            </div>
            <div>
              <dt>{l("Gesperrte Layoutbereiche", "Locked layout regions")}</dt>
              <dd>{result.lockedNodeIds.length}</dd>
            </div>
          </dl>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpen(selected, reference, version.policy)}
            >
              {l("Synthetische Vorschau öffnen", "Open synthetic preview")}
            </Button>
          </div>
        </>
      )}
      {!!unavailable.length && (
        <Alert kind="warning">
          {l(
            "Diese Zuordnungen sind derzeit nicht verfügbar.",
            "These assignments are currently unavailable.",
          )}
          <ul>
            {unavailable.map(({ viewKey }) => (
              <li key={viewKey}>{viewKey}</li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  );
}
