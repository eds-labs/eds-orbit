"use client";

import { useId, useState } from "react";
import { Plus, X } from "lucide-react";
import {
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Textarea,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  studioProfilePolicyKeys,
  type StudioProfileDocument,
  type StudioProfilePolicy,
  type StudioProfileRole,
  type StudioProfileView,
} from "../../../../../packages/studio/src/profile";
import type { ProfileCatalog, ProfileViewChoice } from "./profile-admin-api";
import styles from "./profile-admin.module.css";

type Translator = (de: string, en: string) => string;

const roles = ["owner", "editor", "viewer"] as const;

export function profileRoleLabel(
  role: StudioProfileRole["role"],
  l: Translator,
) {
  switch (role) {
    case "owner":
      return l("Projektinhaber", "Owner");
    case "editor":
      return l("Bearbeiter", "Editor");
    case "viewer":
      return l("Betrachter", "Viewer");
  }
}

export function ProfileGeneral({
  value,
  onChange,
  locale,
  editable,
  assignmentsAllowed,
}: {
  value: StudioProfileDocument;
  onChange: (changes: Partial<StudioProfileDocument>) => void;
  locale: Locale;
  editable: boolean;
  assignmentsAllowed: boolean;
}) {
  const id = useId();
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  return (
    <fieldset className={styles.form} disabled={!editable}>
      <legend>{l("Allgemeine Einstellungen", "General settings")}</legend>
      <div className={styles.columns}>
        <Field>
          <FieldLabel htmlFor={id + "-name"}>
            {l("Profilname", "Profile name")}
          </FieldLabel>
          <Input
            id={id + "-name"}
            value={value.name}
            maxLength={120}
            required
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "-priority"}>
            {l("Priorität", "Priority")}
          </FieldLabel>
          <Input
            id={id + "-priority"}
            type="number"
            value={value.priority}
            min={-100}
            max={100}
            onChange={(event) => {
              if (Number.isFinite(event.target.valueAsNumber))
                onChange({ priority: event.target.valueAsNumber });
            }}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={id + "-description"}>
          {l("Beschreibung", "Description")}
        </FieldLabel>
        <Textarea
          id={id + "-description"}
          value={value.description}
          maxLength={600}
          rows={3}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </Field>
      {assignmentsAllowed && (
        <div className={styles.checks}>
          <label className={styles.choiceLabel}>
            <input
              type="checkbox"
              checked={value.defaultForProject}
              disabled={Boolean(
                value.assignments.roles.length ||
                value.assignments.userIds.length,
              )}
              onChange={(event) =>
                onChange({ defaultForProject: event.target.checked })
              }
            />
            {l("Als Projektstandard festlegen", "Set as project default")}
          </label>
          <label className={styles.choiceLabel}>
            <input
              type="checkbox"
              checked={value.selectable}
              onChange={(event) =>
                onChange({ selectable: event.target.checked })
              }
            />
            {l(
              "Für die persönliche Profilwahl anbieten",
              "Offer for personal profile selection",
            )}
          </label>
        </div>
      )}
    </fieldset>
  );
}

export function ProfileAssignments({
  value,
  onChange,
  catalog,
  locale,
  editable,
}: {
  value: StudioProfileDocument["assignments"];
  onChange: (value: StudioProfileDocument["assignments"]) => void;
  catalog: ProfileCatalog;
  locale: Locale;
  editable: boolean;
}) {
  const id = useId();
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  const [role, setRole] = useState<StudioProfileRole["role"]>("editor");
  const [module, setModule] = useState("");
  const [query, setQuery] = useState("");
  const rolesAssigned = value.roles.some(
    (item) => item.role === role && (item.module ?? "") === module,
  );
  const knownMembers = new Map(
    catalog.members.map((member) => [member.id, member]),
  );
  const members = catalog.members.filter(
    (member) =>
      value.userIds.includes(member.id) ||
      member.name
        .toLocaleLowerCase(locale)
        .includes(query.trim().toLocaleLowerCase(locale)),
  );
  function toggleMember(memberId: string) {
    const userIds = value.userIds.includes(memberId)
      ? value.userIds.filter((current) => current !== memberId)
      : [...value.userIds, memberId];
    onChange({ ...value, userIds });
  }
  return (
    <div className={styles.columns}>
      <fieldset className={styles.form} disabled={!editable}>
        <legend>{l("Zugeordnete Rollen", "Assigned roles")}</legend>
        <div className={styles.assignmentAdd}>
          <Field>
            <FieldLabel htmlFor={id + "-role"}>{l("Rolle", "Role")}</FieldLabel>
            <select
              className="input"
              id={id + "-role"}
              value={role}
              onChange={(event) =>
                setRole(
                  roles.find((candidate) => candidate === event.target.value) ??
                    "editor",
                )
              }
            >
              {roles.map((item) => (
                <option key={item} value={item}>
                  {profileRoleLabel(item, l)}
                </option>
              ))}
            </select>
          </Field>
          <Field>
            <FieldLabel htmlFor={id + "-module"}>
              {l("Geltungsbereich der Rolle", "Role scope")}
            </FieldLabel>
            <select
              className="input"
              id={id + "-module"}
              value={module}
              onChange={(event) => setModule(event.target.value)}
            >
              <option value="">{l("Projektrolle", "Project role")}</option>
              {catalog.modules.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label?.[locale] ?? item.id}
                </option>
              ))}
            </select>
          </Field>
          <Button
            type="button"
            variant="outline"
            disabled={rolesAssigned || value.roles.length >= 40}
            onClick={() =>
              onChange({
                ...value,
                roles: [
                  ...value.roles,
                  { role, ...(module ? { module } : {}) },
                ],
              })
            }
          >
            <Plus aria-hidden="true" />
            {l("Rolle zuordnen", "Assign role")}
          </Button>
        </div>
        <ul className={styles.history}>
          {value.roles.map((assignment) => {
            const scope = assignment.module
              ? (catalog.modules.find((item) => item.id === assignment.module)
                  ?.label?.[locale] ?? assignment.module)
              : l("Projekt", "Project");
            const label = `${scope} · ${profileRoleLabel(assignment.role, l)}`;
            return (
              <li
                key={JSON.stringify(assignment)}
                className={styles.previewHead}
              >
                <span>{label}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`${l("Entfernen", "Remove")}: ${label}`}
                  onClick={() =>
                    onChange({
                      ...value,
                      roles: value.roles.filter((item) => item !== assignment),
                    })
                  }
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <fieldset className={styles.form} disabled={!editable}>
        <legend>{l("Zugeordnete Benutzer", "Assigned users")}</legend>
        <Field>
          <FieldLabel htmlFor={id + "-member"}>
            {l("Projektmitglieder suchen", "Find project members")}
          </FieldLabel>
          <Input
            type="search"
            id={id + "-member"}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </Field>
        <ul className={styles.choiceList}>
          {members.map((user) => {
            const checked = value.userIds.includes(user.id);
            return (
              <li key={user.id}>
                <label className={styles.choiceLabel}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && value.userIds.length >= 100}
                    onChange={() => toggleMember(user.id)}
                  />
                  <span>
                    {user.name}
                    <small className={styles.meta}>
                      {profileRoleLabel(user.role, l)}
                    </small>
                  </span>
                </label>
              </li>
            );
          })}
          {value.userIds
            .filter((memberId) => !knownMembers.has(memberId))
            .map((memberId) => (
              <li key={memberId}>
                <label className={styles.choiceLabel}>
                  <input
                    type="checkbox"
                    checked
                    onChange={() => toggleMember(memberId)}
                  />
                  {l("Frühere Projektzuordnung", "Former project assignment")}
                </label>
              </li>
            ))}
        </ul>
        {!members.length && (
          <p className={styles.muted}>
            {l(
              "Keine Projektmitglieder gefunden.",
              "No project members found.",
            )}
          </p>
        )}
      </fieldset>
    </div>
  );
}

const policyLabels: Record<
  (typeof studioProfilePolicyKeys)[number],
  [string, string]
> = {
  tableColumns: ["Spalten auswählen", "Choose columns"],
  tableOrder: ["Spalten verschieben", "Reorder columns"],
  tableWidths: ["Spaltenbreiten ändern", "Resize columns"],
  tablePinning: ["Spalten fixieren", "Pin columns"],
  tableFilters: ["Persönliche Filter", "Personal filters"],
  tableSorting: ["Persönliche Sortierung", "Personal sorting"],
  tableViews: ["Gespeicherte Tabellenansichten", "Saved table views"],
  personalForm: ["Persönliche Formularlayouts", "Personal form layouts"],
  fieldOrder: ["Felder verschieben", "Reorder fields"],
  optionalVisibility: [
    "Optionale Felder ein- und ausblenden",
    "Show or hide optional fields",
  ],
  tabOrder: ["Tabs verschieben", "Reorder tabs"],
  customGroups: ["Eigene Gruppen und Tabs", "Personal groups and tabs"],
  profileChoice: ["Profil wechseln", "Change profile"],
  widgetPosition: ["Widgets positionieren", "Reorder widgets"],
  widgetSize: ["Widget-Größe ändern", "Resize widgets"],
  widgetSelection: ["Widgets auswählen", "Choose widgets"],
  widgetConfig: ["Widgets konfigurieren", "Configure widgets"],
  dashboardSections: ["Dashboard-Abschnitte bearbeiten", "Edit dashboard sections"],
  globalPlacement: ["Widgets auf der Startseite platzieren", "Place widgets on project home"],
};

export function profilePolicyLabel(
  key: (typeof studioProfilePolicyKeys)[number],
  l: Translator,
) {
  return l(...policyLabels[key]);
}

export function ProfilePolicyFields({
  policy,
  onChange,
  locale,
  editable,
  kind,
}: {
  policy: StudioProfilePolicy;
  onChange: (value: StudioProfilePolicy) => void;
  locale: Locale;
  editable: boolean;
  kind?: StudioProfileView["kind"];
}) {
  const id = useId();
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  const [locks, setLocks] = useState((policy.lockedNodeIds ?? []).join(", "));
  const dashboardSetting = (key: string) =>
    key.startsWith("widget") || key === "dashboardSections" || key === "globalPlacement";
  const keys = studioProfilePolicyKeys.filter(
    (key) =>
      !kind ||
      (kind === "table"
        ? key.startsWith("table")
        : kind === "dashboard" ? dashboardSetting(key)
          : !key.startsWith("table") && !dashboardSetting(key) && key !== "profileChoice"),
  );
  return (
    <fieldset className={styles.form} disabled={!editable}>
      <legend>{l("Freigabepolitik", "Customization policy")}</legend>
      <div className={styles.policy}>
        {keys.map((key) => (
          <Field key={key}>
            <FieldLabel htmlFor={id + "-" + key}>
              {profilePolicyLabel(key, l)}
            </FieldLabel>
            <select
              className="input"
              id={id + "-" + key}
              value={
                policy[key] === undefined
                  ? "inherit"
                  : policy[key]
                    ? "allow"
                    : "lock"
              }
              onChange={(event) => {
                const state = event.target.value;
                const next = { ...policy };
                if (state === "inherit") delete next[key];
                else next[key] = state === "allow";
                onChange(next);
              }}
            >
              <option value="inherit">{l("Vererben", "Inherit")}</option>
              <option value="allow">{l("Freigeben", "Allow")}</option>
              <option value="lock">{l("Sperren", "Lock")}</option>
            </select>
          </Field>
        ))}
      </div>
      {kind !== "table" && (
        <Field>
          <FieldLabel htmlFor={id + "-locks"}>
            {l("Gesperrte Layoutbereiche", "Locked layout regions")}
          </FieldLabel>
          <Input
            id={id + "-locks"}
            value={locks}
            maxLength={3000}
            aria-describedby={id + "-locks-help"}
            onChange={(event) => {
              const text = event.target.value;
              setLocks(text);
              onChange({
                ...policy,
                lockedNodeIds: [
                  ...new Set(text.split(/[,\s]+/).filter(Boolean)),
                ],
              });
            }}
          />
          <small id={id + "-locks-help"} className={styles.muted}>
            {l(
              "Stabile Knoten-IDs, durch Kommas getrennt.",
              "Stable node IDs, separated by commas.",
            )}
          </small>
        </Field>
      )}
    </fieldset>
  );
}

export function ProfileViews({
  views,
  catalog,
  locale,
  editable,
  onChange,
  onLayout,
}: {
  views: StudioProfileView[];
  catalog: ProfileCatalog;
  locale: Locale;
  editable: boolean;
  onChange: (views: StudioProfileView[]) => void;
  onLayout: (
    view: ProfileViewChoice,
    current: StudioProfileView,
    edit: boolean,
  ) => void;
}) {
  const id = useId();
  const l: Translator = (de, en) => (locale === "de" ? de : en);
  const [pick, setPick] = useState("");
  const available = catalog.views.filter(
    (view) => !views.some(({ viewKey }) => viewKey === view.key),
  );
  const selected = available.find(({ key }) => key === pick);
  const update = (patched: StudioProfileView) =>
    onChange(
      views.map((view) => (view.viewKey === patched.viewKey ? patched : view)),
    );
  return (
    <div className={styles.form}>
      {editable && (
        <div className={styles.assignmentAdd}>
          <Field>
            <FieldLabel htmlFor={id + "-view"}>
              {l("Registrierte Ansicht", "Registered view")}
            </FieldLabel>
            <select
              className="input"
              id={id + "-view"}
              value={pick}
              onChange={(event) => setPick(event.target.value)}
            >
              <option value="">
                {l("Ansicht auswählen", "Select a view")}
              </option>
              {[...new Set(available.map(({ module }) => module))].map(
                (module) => (
                  <optgroup
                    key={module}
                    label={
                      catalog.modules.find(({ id }) => id === module)?.label?.[
                        locale
                      ] ?? module
                    }
                  >
                    {available
                      .filter((view) => view.module === module)
                      .map((view) => (
                        <option key={view.key} value={view.key}>
                          {view.label[locale]}
                        </option>
                      ))}
                  </optgroup>
                ),
              )}
            </select>
          </Field>
          <Button
            type="button"
            variant="outline"
            disabled={!selected || views.length >= 40}
            onClick={() => {
              if (!selected) return;
              onChange([
                ...views,
                {
                  viewKey: selected.key,
                  kind: selected.kind,
                  source: "standard",
                },
              ]);
              setPick("");
            }}
          >
            <Plus aria-hidden="true" />
            {l("Ansicht zuordnen", "Assign view")}
          </Button>
        </div>
      )}
      <ul className={styles.history}>
        {views.map((view) => {
          const choice = catalog.views.find(
            ({ key, kind }) => key === view.viewKey && kind === view.kind,
          );
          const base = {
            viewKey: view.viewKey,
            kind: view.kind,
            ...(view.policy ? { policy: view.policy } : {}),
          };
          return (
            <li key={view.viewKey} className={styles.form}>
              <div className={styles.previewHead}>
                <div>
                  <h3>{choice?.label[locale] ?? view.viewKey}</h3>
                  <small className={styles.meta}>{view.viewKey}</small>
                </div>
                <Badge tone={choice ? "neutral" : "warning"}>
                  {choice
                    ? view.kind === "form"
                      ? l("Formular", "Form")
                      : l("Tabelle", "Table")
                    : l("Nicht verfügbar", "Unavailable")}
                </Badge>
              </div>
              {choice && (
                <div className={styles.assignmentAdd}>
                  <Field>
                    <FieldLabel htmlFor={id + "-" + view.viewKey}>
                      {l("Layoutquelle", "Layout source")}
                    </FieldLabel>
                    <select
                      className="input"
                      id={id + "-" + view.viewKey}
                      value={view.source}
                      disabled={!editable}
                      onChange={(event) => {
                        const source = event.target.value;
                        if (source === "standard") update({ ...base, source });
                        if (
                          source === "revision" &&
                          choice.layoutId &&
                          choice.revisions[0]
                        )
                          update({
                            ...base,
                            source,
                            layoutId: choice.layoutId,
                            revision: choice.revisions[0].revision,
                          });
                      }}
                    >
                      <option value="standard">
                        {l("Ausgelieferter Standard", "Delivered standard")}
                      </option>
                      <option
                        value="revision"
                        disabled={!choice.layoutId || !choice.revisions.length}
                      >
                        {l("Veröffentlichte Revision", "Published revision")}
                      </option>
                      {view.source === "configuration" && (
                        <option value="configuration">
                          {l("Profileigenes Layout", "Profile layout")}
                        </option>
                      )}
                    </select>
                  </Field>
                  {view.source === "revision" && (
                    <Field>
                      <FieldLabel htmlFor={id + "-revision-" + view.viewKey}>
                        {l("Revision", "Revision")}
                      </FieldLabel>
                      <select
                        id={id + "-revision-" + view.viewKey}
                        className="input"
                        disabled={!editable}
                        value={view.source === "revision" ? view.revision : ""}
                        onChange={(event) => {
                          const revision = choice.revisions.find(
                            (item) =>
                              String(item.revision) === event.target.value,
                          );
                          if (choice.layoutId && revision)
                            update({
                              ...base,
                              source: "revision",
                              layoutId: choice.layoutId,
                              revision: revision.revision,
                            });
                        }}
                      >
                        {view.source === "revision" &&
                          !choice.revisions.some(
                            (item) => item.revision === view.revision,
                          ) && (
                            <option value={view.revision}>
                              {l("Revision", "Revision")} {view.revision}
                            </option>
                          )}
                        {choice.revisions.map(({ revision, name }) => (
                          <option key={revision} value={revision}>
                            {revision} · {name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                </div>
              )}
              <div className={styles.actions}>
                {choice && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onLayout(choice, view, false)}
                  >
                    {l("Vorschau", "Preview")}
                  </Button>
                )}
                {choice && editable && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onLayout(choice, view, true)}
                  >
                    {view.source === "configuration"
                      ? l("Profillayout bearbeiten", "Edit profile layout")
                      : l("Profillayout erstellen", "Create profile layout")}
                  </Button>
                )}
                {editable && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      onChange(
                        views.filter(({ viewKey }) => viewKey !== view.viewKey),
                      )
                    }
                  >
                    {l("Zuordnung entfernen", "Remove assignment")}
                  </Button>
                )}
              </div>
              {choice && (
                <details className={styles.inlineDetail}>
                  <summary>
                    {l(
                      "Freigabepolitik der Ansicht",
                      "View customization policy",
                    )}
                  </summary>
                  <ProfilePolicyFields
                    policy={view.policy ?? {}}
                    locale={locale}
                    editable={editable}
                    kind={view.kind}
                    onChange={(policy) => update({ ...view, policy })}
                  />
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {!views.length && (
        <p className={styles.muted}>
          {l(
            "Ansichten ohne Zuordnung verwenden die nächste gültige Layoutebene.",
            "Unassigned views use the next applicable layout layer.",
          )}
        </p>
      )}
    </div>
  );
}
