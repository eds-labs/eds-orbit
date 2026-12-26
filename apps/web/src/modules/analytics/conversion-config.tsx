"use client";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, put, useMutation, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { analyticsPath, analyticsSiteLabel, measurementSite, sitePath, type AnalyticsSites } from "./api";
import {
  configurationPayload,
  businessOutcomeKinds,
  businessOutcomeCategory,
  type BusinessOutcomeKind,
  goalCategories,
  type ConversionConfiguration,
  type GoalDefinition,
  type FunnelDefinition,
} from "./conversion-api";
import { conversionText } from "./conversion-labels";
import { reportText } from "./report-labels";
import styles from "./reports.module.css";

export function AnalyticsConversionConfiguration() {
  const { project, locale } = useWorkspace();
  const sites = useResource<AnalyticsSites>(
    analyticsPath(project.id, "/sites?trafficClass=all"),
  );
  const [siteId, setSiteId] = useState("");
  const selected = siteId
    ? sites.data?.sites.find((site) => site.id === siteId)
    : measurementSite(sites.data?.sites);
  const config = useResource<ConversionConfiguration>(
    selected ? sitePath(project.id, selected.id, "/conversion-config") : null,
  );
  const t = conversionText(locale);
  return (
    <div className={styles.workspace}>
      <PageHead title={t.configuration} description={t.intro} />
      <ResourceError
        error={sites.error || config.error}
        retry={() => {
          sites.refresh();
          config.refresh();
        }}
      />
      {!sites.data && sites.loading && <Loading />}
      {sites.data && !sites.data.sites.length && (
        <p>{reportText(locale).noSites}</p>
      )}
      {config.data &&
        selected &&
        config.path ===
          sitePath(project.id, selected.id, "/conversion-config") &&
        !config.error && (
          <ConfigurationEditor
            key={selected.id}
            initial={config.data}
            manageable={sites.data?.canManage === true && config.data.canManage}
            sites={sites.data!}
            siteId={selected.id}
            onSite={setSiteId}
            onSaved={() => {
              config.refresh();
              sites.refresh();
            }}
          />
        )}
    </div>
  );
}
function ConfigurationEditor({
  initial,
  manageable,
  sites,
  siteId,
  onSite,
  onSaved,
}: {
  initial: ConversionConfiguration;
  manageable: boolean;
  sites: AnalyticsSites;
  siteId: string;
  onSite: (id: string) => void;
  onSaved: () => void;
}) {
  const { project, locale } = useWorkspace();
  const t = conversionText(locale);
  const rt = reportText(locale);
  const [saved, setSaved] = useState(initial);
  const [goals, setGoals] = useState(initial.goals);
  const [funnels, setFunnels] = useState(initial.funnels);
  const mutation = useMutation();
  const form = useRef<HTMLFormElement>(null);
  const [remote, setRemote] = useState(initial);
  const [revoked, setRevoked] = useState(false);
  const [readDenied, setReadDenied] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  useEffect(() => {
    let active = true;
    const check = () => {
      if (document.hidden) return;
      void api<ConversionConfiguration>(
        sitePath(project.id, siteId, "/conversion-config"),
      )
        .then((result) => {
          if (active) {
            setRemote(result);
            setRevoked(!result.canManage);
          }
        })
        .catch((error) => {
          if (active && (error.status === 403 || error.status === 404))
            setReadDenied(true);
        });
    };
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [project.id, siteId]);
  const canManage = manageable && !revoked && remote.canManage;
  async function reloadDraft() {
    setSavedNotice(false);
    const result = await mutation.run(() =>
      api<ConversionConfiguration>(
        sitePath(project.id, siteId, "/conversion-config"),
      ),
    );
    if (result) {
      setSaved(result);
      setRemote(result);
      setGoals(result.goals);
      setFunnels(result.funnels);
    }
  }
  const dirty =
    JSON.stringify({ goals, funnels }) !==
    JSON.stringify({ goals: saved.goals, funnels: saved.funnels });
  const transition = useRecordTransition({
    dirty,
    saving: mutation.pending,
    save: saveDraft,
    discard: () => {},
    locale,
  });
  async function saveDraft() {
    if (!canManage || !form.current?.reportValidity()) return false;
    const result = await mutation.run(async () => {
      try {
        return await put<ConversionConfiguration>(
          sitePath(project.id, siteId, "/conversion-config"),
          configurationPayload({ goals, funnels }, saved),
        );
      } catch (error) {
        if ((error as { status?: number }).status === 409)
          throw new Error(t.conflict);
        if ((error as { status?: number }).status === 403) setRevoked(true);
        throw error;
      }
    });
    if (result) {
      setSaved(result);
      setGoals(result.goals);
      setFunnels(result.funnels);
      setSavedNotice(true);
      onSaved();
    }
    return Boolean(result);
  }
  const updateGoal = (id: string, patch: Partial<GoalDefinition>) =>
    setGoals((values) =>
      values.map((goal) => (goal.id === id ? { ...goal, ...patch } : goal)),
    );
  const updateFunnel = (id: string, patch: Partial<FunnelDefinition>) =>
    setFunnels((values) =>
      values.map((funnel) =>
        funnel.id === id ? { ...funnel, ...patch } : funnel,
      ),
    );
  if (readDenied) return <Alert kind="warning">{rt.unavailableSite}</Alert>;
  return (
    <>
      <Field>
        <FieldLabel htmlFor="goal-site">{rt.site}</FieldLabel>
        <select
          id="goal-site"
          value={siteId}
          onChange={(event) => transition.run(() => onSite(event.target.value))}
        >
          {sites.sites.map((site) => (
            <option key={site.id} value={site.id}>
              {analyticsSiteLabel(site, locale)}
            </option>
          ))}
        </select>
      </Field>
      {!canManage && <Alert>{t.readOnly}</Alert>}
      {remote.site.sync.state !== "synced" && (
        <Alert kind="warning">{t.stale}</Alert>
      )}
      {remote.site.version !== saved.site.version && (
        <Alert kind="warning">{t.conflict}</Alert>
      )}
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          void saveDraft();
        }}
        className={styles.workspace}
      >
        <fieldset
          disabled={!canManage || mutation.pending}
          className={styles.fieldset}
        >
          <section className="panel">
            <div className="panel-head">
              <h2>{t.goals}</h2>
              <Button
                type="button"
                variant="outline"
                disabled={goals.length >= 50}
                onClick={() =>
                  setGoals((values) => [
                    ...values,
                    {
                      id: crypto.randomUUID(),
                      revision: 1,
                      name: "",
                      kind: "event",
                      match: "",
                      category: "custom",
                      classification: "micro",
                      enabled: false,
                      requireServer: false,
                    },
                  ])
                }
              >
                {t.addGoal}
              </Button>
            </div>
            <div className={`panel-body ${styles.body}`}>
              <p className="field-hint">{t.matching}</p>
              {!goals.length && <p>{t.noGoals}</p>}
              {goals.map((goal, index) => (
                <section
                  key={goal.id}
                  className={styles.definition}
                  aria-label={`${t.goals} ${index + 1}`}
                >
                  <div className={styles.filters}>
                    <Field>
                      <FieldLabel htmlFor={`goal-name-${goal.id}`}>
                        {t.name}
                      </FieldLabel>
                      <Input
                        id={`goal-name-${goal.id}`}
                        required
                        maxLength={120}
                        value={goal.name}
                        onChange={(event) =>
                          updateGoal(goal.id, { name: event.target.value })
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`goal-classification-${goal.id}`}>
                        {t.classification}
                      </FieldLabel>
                      <select
                        id={`goal-classification-${goal.id}`}
                        value={goal.classification ?? "legacy"}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === "macro") {
                            const match = businessOutcomeKinds[0];
                            updateGoal(goal.id, {
                              classification: "macro",
                              kind: "business",
                              match,
                              category: businessOutcomeCategory[match],
                              requireServer: true,
                            });
                          } else {
                            updateGoal(goal.id, {
                              classification:
                                value === "micro" ? "micro" : undefined,
                              ...(goal.kind === "business" && {
                                kind: "event",
                                match: "",
                                category: "custom",
                                requireServer: false,
                              }),
                            });
                          }
                        }}
                      >
                        <option value="legacy">{t.legacy}</option>
                        <option value="micro">{t.micro}</option>
                        <option
                          value="macro"
                          disabled={funnels.some((funnel) =>
                            funnel.steps.some(
                              (step) => step.goalId === goal.id,
                            ),
                          )}
                        >
                          {t.macro}
                        </option>
                      </select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`goal-kind-${goal.id}`}>
                        {t.kind}
                      </FieldLabel>
                      <select
                        id={`goal-kind-${goal.id}`}
                        value={goal.kind}
                        disabled={goal.classification === "macro"}
                        onChange={(event) =>
                          updateGoal(goal.id, {
                            kind: event.target.value as GoalDefinition["kind"],
                          })
                        }
                      >
                        <option value="url">{t.url}</option>
                        <option value="event">{t.event}</option>
                        {goal.kind === "business" && (
                          <option value="business">{t.business}</option>
                        )}
                      </select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`goal-match-${goal.id}`}>
                        {t.match}
                      </FieldLabel>
                      {goal.kind === "business" ? (
                        <select
                          id={`goal-match-${goal.id}`}
                          value={goal.match}
                          onChange={(event) => {
                            const match = event.target
                              .value as BusinessOutcomeKind;
                            updateGoal(goal.id, {
                              match,
                              category: businessOutcomeCategory[match],
                            });
                          }}
                        >
                          {businessOutcomeKinds.map((kind) => (
                            <option key={kind} value={kind}>
                              {t[kind]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Input
                          id={`goal-match-${goal.id}`}
                          type={goal.kind === "url" ? "url" : "text"}
                          required
                          maxLength={goal.kind === "url" ? 2048 : 100}
                          value={goal.match}
                          onChange={(event) =>
                            updateGoal(goal.id, { match: event.target.value })
                          }
                        />
                      )}
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`goal-category-${goal.id}`}>
                        {t.category}
                      </FieldLabel>
                      <select
                        id={`goal-category-${goal.id}`}
                        value={goal.category}
                        disabled={goal.kind === "business"}
                        onChange={(event) => {
                          const category = event.target
                            .value as GoalDefinition["category"];
                          updateGoal(goal.id, {
                            category,
                            ...(["purchase", "subscription"].includes(category)
                              ? { requireServer: true }
                              : {}),
                          });
                        }}
                      >
                        {goalCategories.map((category) => (
                          <option key={category} value={category}>
                            {t[category]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`goal-currency-${goal.id}`}>
                        {t.currency}
                      </FieldLabel>
                      <Input
                        id={`goal-currency-${goal.id}`}
                        value={goal.currency ?? ""}
                        pattern="[A-Z]{3}"
                        maxLength={3}
                        onChange={(event) =>
                          updateGoal(goal.id, {
                            currency:
                              event.target.value.toUpperCase() || undefined,
                          })
                        }
                      />
                    </Field>
                  </div>
                  <div className={styles.actions}>
                    <label>
                      <input
                        type="checkbox"
                        checked={goal.enabled}
                        onChange={(event) =>
                          updateGoal(goal.id, { enabled: event.target.checked })
                        }
                      />{" "}
                      {t.enabled}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={goal.requireServer}
                        disabled={
                          goal.kind === "business" ||
                          ["purchase", "subscription"].includes(goal.category)
                        }
                        onChange={(event) =>
                          updateGoal(goal.id, {
                            requireServer: event.target.checked,
                          })
                        }
                      />{" "}
                      {t.server}
                    </label>
                    <span>
                      {t.revision}: {goal.revision}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={funnels.some((funnel) =>
                        funnel.steps.some((step) => step.goalId === goal.id),
                      )}
                      onClick={() =>
                        setGoals((values) =>
                          values.filter((value) => value.id !== goal.id),
                        )
                      }
                    >
                      {t.remove}
                    </Button>
                  </div>
                </section>
              ))}
            </div>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2>{t.funnels}</h2>
              <Button
                type="button"
                variant="outline"
                disabled={funnels.length >= 20 || !goals.length}
                onClick={() =>
                  setFunnels((values) => [
                    ...values,
                    {
                      id: crypto.randomUUID(),
                      revision: 1,
                      name: "",
                      enabled: false,
                      steps: [],
                      windowSeconds: 1800,
                    },
                  ])
                }
              >
                {t.addFunnel}
              </Button>
            </div>
            <div className={`panel-body ${styles.body}`}>
              <p className="field-hint">{t.funnelHelp}</p>
              {!funnels.length && <p>{t.noFunnels}</p>}
              {funnels.map((funnel, index) => (
                <section
                  key={funnel.id}
                  className={styles.definition}
                  aria-label={`${t.funnels} ${index + 1}`}
                >
                  <div className={styles.filters}>
                    <Field>
                      <FieldLabel htmlFor={`funnel-name-${funnel.id}`}>
                        {t.name}
                      </FieldLabel>
                      <Input
                        id={`funnel-name-${funnel.id}`}
                        required
                        maxLength={120}
                        value={funnel.name}
                        onChange={(event) =>
                          updateFunnel(funnel.id, { name: event.target.value })
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`funnel-window-${funnel.id}`}>
                        {t.window}
                      </FieldLabel>
                      <Input
                        id={`funnel-window-${funnel.id}`}
                        type="number"
                        min={1}
                        max={604800}
                        step={1}
                        required
                        value={funnel.windowSeconds}
                        onChange={(event) =>
                          updateFunnel(funnel.id, {
                            windowSeconds: Number(event.target.value),
                          })
                        }
                      />
                    </Field>
                  </div>
                  <ol>
                    {funnel.steps.map((step, stepIndex) => (
                      <li key={stepIndex} className={styles.actions}>
                        <Field>
                          <FieldLabel
                            htmlFor={`funnel-${funnel.id}-${stepIndex}`}
                          >
                            {t.step} {stepIndex + 1}
                          </FieldLabel>
                          <select
                            id={`funnel-${funnel.id}-${stepIndex}`}
                            required
                            value={step.goalId}
                            onChange={(event) =>
                              updateFunnel(funnel.id, {
                                steps: funnel.steps.map((value, i) =>
                                  i === stepIndex
                                    ? {
                                        goalId: event.target.value,
                                        goalRevision:
                                          goals.find(
                                            (goal) =>
                                              goal.id === event.target.value,
                                          )?.revision ?? 1,
                                      }
                                    : value,
                                ),
                              })
                            }
                          >
                            <option value="">{t.choose}</option>
                            {goals
                              .filter((goal) => goal.kind !== "business")
                              .map((goal) => (
                                <option key={goal.id} value={goal.id}>
                                  {goal.name} · v{goal.revision}
                                </option>
                              ))}
                          </select>
                        </Field>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            updateFunnel(funnel.id, {
                              steps: funnel.steps.filter(
                                (_, i) => i !== stepIndex,
                              ),
                            })
                          }
                        >
                          {t.remove}
                        </Button>
                      </li>
                    ))}
                  </ol>
                  <div className={styles.actions}>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={funnel.steps.length >= 8}
                      onClick={() =>
                        updateFunnel(funnel.id, {
                          steps: [
                            ...funnel.steps,
                            { goalId: "", goalRevision: 1 },
                          ],
                        })
                      }
                    >
                      {t.addStep}
                    </Button>
                    <label>
                      <input
                        type="checkbox"
                        checked={funnel.enabled}
                        onChange={(event) =>
                          updateFunnel(funnel.id, {
                            enabled: event.target.checked,
                          })
                        }
                      />{" "}
                      {t.enabled}
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setFunnels((values) =>
                          values.filter((value) => value.id !== funnel.id),
                        )
                      }
                    >
                      {t.remove}
                    </Button>
                  </div>
                </section>
              ))}
            </div>
          </section>
        </fieldset>
        <p className="field-hint">{t.semantics}</p>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        {savedNotice && <Alert kind="success">{t.saved}</Alert>}
        <div className={styles.actions}>
          {canManage && (
            <Button
              type="submit"
              disabled={
                mutation.pending ||
                !dirty ||
                funnels.some((funnel) => funnel.steps.length < 2)
              }
            >
              {t.save}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => transition.run(() => void reloadDraft())}
          >
            {t.reload}
          </Button>
        </div>
      </form>
      {transition.dialog}
    </>
  );
}
