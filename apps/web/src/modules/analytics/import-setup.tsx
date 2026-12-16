"use client";
import { useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
} from "@/components/ui/primitives";
import { useRecordTransition } from "@/platform/ui/record-transition";
import type { GoalDefinition } from "./conversion-api";
import { defaultPeriod, validReportRange } from "./report-api";
import {
  validGoalMappings,
  importReports,
  type ImportRequest,
  type ImportSource,
} from "./import-api";
import { importText } from "./import-labels";
import styles from "./reports.module.css";
export function ImportSetup({
  sources,
  goals,
  timezone,
  locale,
  canManage,
  busy,
  onPreview,
  onInvalidate,
}: {
  sources: ImportSource[];
  goals: GoalDefinition[];
  timezone: string;
  locale: "de" | "en";
  canManage: boolean;
  busy: boolean;
  onPreview: (request: ImportRequest) => void;
  onInvalidate: () => void;
}) {
  const t = importText(locale);
  const [initial] = useState<ImportRequest>(() => ({
    connectionId: "",
    matomoSiteId: "",
    timezone: "",
    reports: [...importReports],
    ...defaultPeriod(timezone),
    goalMappings: [],
  }));
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const transition = useRecordTransition({
    dirty: JSON.stringify(initial) !== JSON.stringify(draft),
    saving: busy,
    save: async () => false,
    saveBlockReason: t.draftHint,
    discard: () => {},
    locale,
  });
  const update = (patch: Partial<ImportRequest>) => {
    setDraft((value) => ({ ...value, ...patch }));
    onInvalidate();
  };
  return (
    <>
      <form
        className={styles.workspace}
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !canManage ||
            !sources.some(
              (source) =>
                source.binding.connectionId === draft.connectionId &&
                source.binding.siteId === draft.matomoSiteId &&
                source.timezones.includes(draft.timezone),
            ) ||
            !validReportRange(draft.startDate, draft.endDate) ||
            !validGoalMappings(draft.goalMappings) ||
            !draft.reports?.length
          ) {
            setInvalid(true);
            return;
          }
          setInvalid(false);
          onPreview(draft);
        }}
      >
        <fieldset disabled={!canManage || busy} className={styles.fieldset}>
          <div className={styles.filters}>
            <Field>
              <FieldLabel htmlFor="import-connection">
                {t.connection} · {t.sourceSite}
              </FieldLabel>
              <select
                id="import-connection"
                required
                value={
                  draft.connectionId
                    ? `${draft.connectionId}:${draft.matomoSiteId}`
                    : ""
                }
                onChange={(event) => {
                  const source = sources.find(
                    (source) =>
                      `${source.binding.connectionId}:${source.binding.siteId}` ===
                      event.target.value,
                  );
                  if (source)
                    update({
                      connectionId: source.binding.connectionId,
                      matomoSiteId: source.binding.siteId,
                      timezone:
                        source.timezones.length === 1
                          ? source.timezones[0]
                          : "",
                      goalMappings: [],
                    });
                }}
              >
                <option value="">{t.choose}</option>
                {sources.map((source) => (
                  <option
                    key={`${source.binding.connectionId}:${source.binding.siteId}`}
                    value={`${source.binding.connectionId}:${source.binding.siteId}`}
                  >
                    {source.label} · {source.binding.siteId}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor="import-timezone">
                {locale === "de" ? "Matomo-Zeitzone" : "Matomo timezone"}
              </FieldLabel>
              <select
                id="import-timezone"
                required
                value={draft.timezone}
                onChange={(event) => update({ timezone: event.target.value })}
              >
                <option value="">{t.choose}</option>
                {sources
                  .find(
                    (source) =>
                      source.binding.connectionId === draft.connectionId &&
                      source.binding.siteId === draft.matomoSiteId,
                  )
                  ?.timezones.map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor="import-start">{t.start}</FieldLabel>
              <Input
                id="import-start"
                required
                type="date"
                value={draft.startDate}
                onChange={(event) => update({ startDate: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="import-end">{t.end}</FieldLabel>
              <Input
                id="import-end"
                required
                type="date"
                value={draft.endDate}
                onChange={(event) => update({ endDate: event.target.value })}
              />
            </Field>
          </div>
          <div className={styles.actions}>
            {importReports.map((report) => (
              <label key={report}>
                <input
                  type="checkbox"
                  checked={draft.reports?.includes(report) ?? false}
                  onChange={(event) =>
                    update({
                      reports: event.target.checked
                        ? [...(draft.reports ?? []), report]
                        : (draft.reports ?? []).filter(
                            (value) => value !== report,
                          ),
                    })
                  }
                />
                {t[report]}
              </label>
            ))}
          </div>
          <div className={styles.body}>
            <h3>{t.mapping}</h3>
            <p className="field-hint">{t.goalMappingHelp}</p>
            {draft.goalMappings.map((mapping, index) => (
              <div className={styles.filters} key={index}>
                <Field>
                  <FieldLabel htmlFor={`import-source-goal-${index}`}>
                    {t.sourceGoal} {index + 1}
                  </FieldLabel>
                  <select
                    id={`import-source-goal-${index}`}
                    required
                    value={mapping.externalGoalId}
                    onChange={(event) =>
                      update({
                        goalMappings: draft.goalMappings.map((item, i) =>
                          i === index
                            ? { ...item, externalGoalId: event.target.value }
                            : item,
                        ),
                      })
                    }
                  >
                    <option value="">{t.choose}</option>
                    {sources
                      .find(
                        (source) =>
                          source.binding.connectionId === draft.connectionId &&
                          source.binding.siteId === draft.matomoSiteId,
                      )
                      ?.goals.map((goal) => (
                        <option
                          key={goal.externalGoalId}
                          value={goal.externalGoalId}
                        >
                          {goal.label} · {goal.externalGoalId}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`import-native-goal-${index}`}>
                    {t.targetGoal} {index + 1}
                  </FieldLabel>
                  <select
                    id={`import-native-goal-${index}`}
                    required
                    value={
                      mapping.nativeGoalId
                        ? `${mapping.nativeGoalId}:${mapping.nativeGoalRevision}`
                        : ""
                    }
                    onChange={(event) => {
                      const goal = goals.find(
                        (goal) =>
                          `${goal.id}:${goal.revision}` === event.target.value,
                      );
                      if (goal)
                        update({
                          goalMappings: draft.goalMappings.map((item, i) =>
                            i === index
                              ? {
                                  ...item,
                                  nativeGoalId: goal.id,
                                  nativeGoalRevision: goal.revision,
                                }
                              : item,
                          ),
                        });
                    }}
                  >
                    <option value="">{t.choose}</option>
                    {goals.map((goal) => (
                      <option
                        key={goal.id}
                        value={`${goal.id}:${goal.revision}`}
                      >
                        {goal.name} · v{goal.revision}
                      </option>
                    ))}
                  </select>
                </Field>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    update({
                      goalMappings: draft.goalMappings.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                >
                  {t.remove}
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={!goals.length || draft.goalMappings.length >= 50}
              onClick={() =>
                update({
                  goalMappings: [
                    ...draft.goalMappings,
                    {
                      externalGoalId: "",
                      nativeGoalId: "",
                      nativeGoalRevision: 1,
                    },
                  ],
                })
              }
            >
              {t.addMapping}
            </Button>
          </div>
          {canManage && <Button type="submit">{t.preview}</Button>}
        </fieldset>
        {invalid && <Alert kind="error">{t.invalid}</Alert>}
      </form>
      {transition.dialog}
    </>
  );
}
