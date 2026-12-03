import { useEffect, useRef } from "react";
import type { z } from "zod";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  erpCountryCodes,
  isErpCountryCode,
} from "../../../../../packages/module-contracts/src/countries.ts";
import {
  countryActions,
  countryRulesEdit,
  type countryRuleEdit,
  type CountryRestrictions as RestrictionsView,
} from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { InventoryRequestError } from "./inventory-request-error";
import type { SafetyDraft } from "./safety-draft";
import { Choice, safetyCopy, TextField } from "./safety-fields";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./safety-panel.module.css";

const actions = countryActions.options;
type Action = (typeof actions)[number];
const actionLabels: Record<Action, [string, string]> = {
  accept: ["Angebot annehmen", "Accept offer"],
  order: ["Auftrag erstellen", "Create order"],
  reserve: ["Bestand reservieren", "Reserve stock"],
  pick: ["Kommissionieren", "Pick stock"],
  dispatch: ["Versenden", "Dispatch"],
};
const modeLabels = {
  unrestricted: [
    "Keine individuelle Beschränkung",
    "No individual restriction",
  ],
  deny: ["Sperrliste", "Blocked countries"],
  allow: ["Eingeschränkte Freigabeliste", "Allowed countries only"],
} as const;
type Mode = keyof typeof modeLabels;
type Rule = z.infer<typeof countryRuleEdit>;
type RuleDraft = Rule & { key: string };

export function restrictionsPath(base: string, articleId: string) {
  return `${base}/articles/${encodeURIComponent(articleId)}/restrictions`;
}

function editBody(rules: RuleDraft[], version: number) {
  if (
    rules.some((rule) =>
      rule.countries.some((country) => !isErpCountryCode(country)),
    )
  )
    return null;
  const parsed = countryRulesEdit.safeParse({
    version,
    rules: rules.map(({ key: _key, source, ...rule }) => ({
      ...rule,
      source: source?.trim() || null,
    })),
  });
  return parsed.success ? parsed.data : null;
}

export function localDateTime(value: string | null): string {
  if (!value) return "";
  const time = new Date(value);
  return new Date(time.getTime() - time.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

export function isoDateTime(value: string): string | null {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? time.toISOString() : null;
}

function ActionChoices({
  values,
  locale,
  onChange,
}: {
  values: Action[];
  locale: Locale;
  onChange: (actions: Action[]) => void;
}) {
  const L = safetyCopy(locale);
  const labelIndex = locale === "de" ? 0 : 1;
  return (
    <fieldset className={styles.choiceGroup}>
      <legend>{L("Betroffene Aktionen", "Affected actions")}</legend>
      <div className={styles.actions}>
        {actions.map((action) => (
          <label key={action} className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={values.includes(action)}
              onChange={(event) =>
                onChange(
                  event.currentTarget.checked
                    ? [...values, action]
                    : values.filter((value) => value !== action),
                )
              }
            />
            {actionLabels[action][labelIndex]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function RuleEditor({
  locale,
  rule,
  onChange,
}: {
  locale: Locale;
  rule: Rule;
  onChange: (value: Partial<Rule>) => void;
}) {
  const L = safetyCopy(locale);
  const labelIndex = locale === "de" ? 0 : 1;
  const regions = new Intl.DisplayNames(locale, { type: "region" });
  return (
    <div className={styles.stack}>
      <div className={styles.fields}>
        <Choice
          label={L("Regelmodus", "Rule mode")}
          value={rule.mode}
          onChange={(mode) => {
            if (mode)
              onChange({
                mode,
                ...(mode === "unrestricted" ? { countries: [] } : {}),
              });
          }}
        >
          {(Object.keys(modeLabels) as Mode[]).map((mode) => (
            <option key={mode} value={mode}>
              {modeLabels[mode][labelIndex]}
            </option>
          ))}
        </Choice>
        {rule.mode !== "unrestricted" && (
          <Choice
            label={L("Bestimmungsland hinzufügen", "Add destination country")}
            value=""
            empty={L("Land wählen", "Choose country")}
            onChange={(country) =>
              country &&
              onChange({ countries: [...rule.countries, country].sort() })
            }
          >
            {erpCountryCodes
              .filter((code) => !rule.countries.includes(code))
              .map((code) => (
                <option key={code} value={code}>
                  {regions.of(code)} · {code}
                </option>
              ))}
          </Choice>
        )}
      </div>
      {rule.countries.length > 0 && (
        <div className={styles.actions}>
          {rule.countries.map((country) => (
            <Button
              key={country}
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onChange({
                  countries: rule.countries.filter((code) => code !== country),
                })
              }
            >
              {country} · {L("Entfernen", "Remove")}
            </Button>
          ))}
        </div>
      )}
      <ActionChoices
        values={rule.actions}
        locale={locale}
        onChange={(value) => onChange({ actions: value })}
      />
      <div className={styles.fields}>
        <TextField
          label={L("Wirksam ab · Ortszeit", "Effective from · local time")}
          type="datetime-local"
          value={localDateTime(rule.startAt)}
          onChange={(value) => onChange({ startAt: isoDateTime(value) })}
        />
        <TextField
          label={L("Wirksam bis · Ortszeit", "Effective until · local time")}
          type="datetime-local"
          value={localDateTime(rule.endAt)}
          onChange={(value) => onChange({ endAt: isoDateTime(value) })}
        />
        <TextField
          label={L("Begründung", "Reason")}
          value={rule.reason}
          maxLength={1000}
          onChange={(reason) => onChange({ reason })}
          multiline
        />
        <TextField
          label={L("Quelle", "Source")}
          value={rule.source ?? ""}
          maxLength={1000}
          onChange={(source) => onChange({ source })}
        />
      </div>
    </div>
  );
}

export function CountryRestrictions({
  articleId,
  articleVersion,
  base,
  locale,
  write,
  draft,
}: {
  articleId: string;
  articleVersion: number;
  base: string;
  locale: Locale;
  write: boolean;
  draft: SafetyDraft;
}) {
  const L = safetyCopy(locale);
  const labelIndex = locale === "de" ? 0 : 1;
  const path = restrictionsPath(base, articleId);
  const result = useInventoryQuery<RestrictionsView>(path);
  const { refresh } = result;
  const previous = useRef(articleVersion);
  useEffect(() => {
    if (previous.current === articleVersion) return;
    previous.current = articleVersion;
    refresh();
  }, [articleVersion, refresh]);
  const edit = draft.local?.edits.find(
    (entry) =>
      entry.kind === "external" && entry.key === "country-restrictions",
  );
  const view = result.data;
  if (result.error)
    return (
      <InventoryRequestError
        error={result.error}
        retry={refresh}
        locale={locale}
      />
    );
  if (!view)
    return (
      <Loading
        label={L("Länderregeln werden geladen …", "Loading country rules…")}
      />
    );
  const revisions = new Map(view.rules.map((rule) => [rule.id, rule.revision]));
  const rules =
    edit?.kind === "external"
      ? (edit.value as RuleDraft[])
      : view.rules.map(({ revision: _revision, ...rule }) => ({
          ...rule,
          key: rule.id,
        }));
  function stage(next: RuleDraft[]) {
    draft.update(view!.version, {
      kind: "external",
      key: "country-restrictions",
      pane: "restrictions",
      path,
      method: "PUT",
      revision: "number",
      value: next,
      body: (version) => editBody(next, version),
    });
  }
  return (
    <div className={styles.stack}>
      <p className="field-hint">
        {L(
          "Maßgeblich ist das tatsächliche Bestimmungsland. Eine zutreffende Sperre hat Vorrang.",
          "Rules use the actual destination country. An applicable block takes priority.",
        )}
      </p>
      {!rules.length && (
        <p>
          {L(
            "Für diesen Artikel sind keine Länderregeln erfasst.",
            "No country rules are recorded for this article.",
          )}
        </p>
      )}
      <ul className={styles.records}>
        {rules.map((rule, index) => (
          <li key={rule.key} className={styles.stack}>
            <div className={styles.actions}>
              <h4>{modeLabels[rule.mode][labelIndex]}</h4>
              {rule.id && revisions.has(rule.id) && (
                <Badge>
                  {L("Revision", "Revision")} {revisions.get(rule.id)}
                </Badge>
              )}
              {rule.id && view.activeRuleIds.includes(rule.id) && (
                <Badge
                  tone={rule.mode === "unrestricted" ? "neutral" : "warning"}
                >
                  {L("Aktiver Zeitraum", "Current period")}
                </Badge>
              )}
            </div>
            {write ? (
              <>
                <RuleEditor
                  locale={locale}
                  rule={rule}
                  onChange={(patch) =>
                    stage(
                      rules.map((item, at) =>
                        at === index ? { ...item, ...patch } : item,
                      ),
                    )
                  }
                />
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      stage(rules.filter(({ key }) => key !== rule.key))
                    }
                  >
                    {L("Regel entfernen", "Remove rule")}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p>{rule.reason}</p>
                {rule.countries.length > 0 && (
                  <p>{rule.countries.join(", ")}</p>
                )}
                <p>
                  {rule.actions
                    .map((action) => actionLabels[action][labelIndex])
                    .join(" · ")}
                </p>
                {(rule.startAt || rule.endAt) && (
                  <p>
                    {rule.startAt &&
                      new Date(rule.startAt).toLocaleString(locale)}{" "}
                    –{" "}
                    {rule.endAt && new Date(rule.endAt).toLocaleString(locale)}
                  </p>
                )}
                {rule.source && <p>{rule.source}</p>}
              </>
            )}
          </li>
        ))}
      </ul>
      {write && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              stage([
                ...rules,
                {
                  key: crypto.randomUUID(),
                  mode: "deny",
                  countries: [],
                  actions: [...actions],
                  startAt: null,
                  endAt: null,
                  reason: "",
                  source: null,
                },
              ])
            }
          >
            {L("Länderregel hinzufügen", "Add country rule")}
          </Button>
        </div>
      )}
    </div>
  );
}
