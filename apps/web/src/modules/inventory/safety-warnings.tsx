import { useId, useState } from "react";
import Link from "next/link";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  type SafetyArticle,
  type SafetySettings,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import {
  emptyDoc,
  plainText,
} from "../../../../../packages/content-doc/src/index.ts";
import { articleHref } from "./article-navigation";
import ContentRichText from "@/platform/ui/content-rich-text";
import type { SafetyDraft, WarningEdit } from "./safety-draft";
import { Choice, safetyCopy, TextField } from "./safety-fields";
import styles from "./safety-panel.module.css";

type Applicability = SafetySettings["warningApplicability"]["state"];

export function ApplicabilitySelect({
  value,
  locale,
  onChange,
  warning = false,
}: {
  value: Applicability;
  locale: Locale;
  onChange: (value: Applicability) => void;
  warning?: boolean;
}) {
  const L = safetyCopy(locale);
  return (
    <Choice
      label={
        warning
          ? L("Warnhinweise erforderlich", "Warnings required")
          : L("CE-Anwendbarkeit", "CE applicability")
      }
      value={value}
      onChange={(state) => state && onChange(state)}
    >
      <option value="unknown">{L("Ungeklärt", "Unassessed")}</option>
      <option value="applicable">
        {warning
          ? L("Erforderlich", "Required")
          : L("Zutreffend", "Applicable")}
      </option>
      <option value="not_applicable">
        {warning
          ? L("Keine Warnhinweise erforderlich", "No warnings required")
          : L(
              "Begründet nicht zutreffend",
              "Not applicable with justification",
            )}
      </option>
    </Choice>
  );
}

export function ApplicabilityValue({
  value,
  locale,
}: {
  value: Applicability;
  locale: Locale;
}) {
  const L = safetyCopy(locale);
  return (
    <Badge tone={value === "unknown" ? "warning" : "neutral"}>
      {value === "unknown"
        ? L("Ungeklärt", "Unassessed")
        : value === "applicable"
          ? L("Zutreffend", "Applicable")
          : L(
              "Begründet nicht zutreffend",
              "Not applicable with justification",
            )}
    </Badge>
  );
}

export function WarningEditor({
  view,
  draft,
  locale,
  projectId,
  write,
  applicability,
  onApplicabilityChange,
}: {
  view: SafetyArticle;
  draft: SafetyDraft;
  locale: Locale;
  projectId: string;
  write: boolean;
  applicability: SafetySettings["warningApplicability"];
  onApplicabilityChange: (
    patch: SafetySettings["warningApplicability"],
  ) => void;
}) {
  const L = safetyCopy(locale);
  const [language, setLanguage] = useState(() => {
    const edits = draft.local?.edits;
    const warning =
      edits?.find((edit) => edit.key === draft.local?.failedEdit) ??
      edits?.find((edit) => edit.kind === "warning");
    return warning?.kind === "warning"
      ? warning.value.language
      : view.defaultLanguage;
  });
  const selectedLanguage = view.languages.includes(language)
    ? language
    : view.defaultLanguage;
  const [sourceId, setSourceId] = useState("");
  const id = useId();
  const revisions = view.warnings.filter(
    (warning) => warning.language === selectedLanguage,
  );
  const latest = revisions.at(0);
  const fallback =
    !latest &&
    view.warnings.find(
      (warning) =>
        warning.language === view.defaultLanguage &&
        warning.body &&
        plainText(warning.body).trim(),
    );
  const edit = draft.local?.edits.find(
    (entry) => entry.key === `warning:${selectedLanguage}`,
  );
  const local = edit?.kind === "warning" ? edit.value : null;
  const value: WarningEdit = local ?? {
    language: selectedLanguage,
    status: latest?.status ?? "draft",
    body: latest?.body ?? null,
    source: latest?.source ?? null,
    sourceRevisionId: latest?.sourceRevisionId ?? null,
  };
  const candidates = view.warningSources.filter(
    (source) => source.language === selectedLanguage && source.body,
  );
  const source = candidates.find(
    ({ id: candidateId }) => candidateId === sourceId,
  );
  function stage(patch: Partial<WarningEdit>) {
    draft.update(view.version, {
      kind: "warning",
      key: `warning:${selectedLanguage}`,
      value: { ...value, ...patch },
    });
  }
  return (
    <div className={styles.stack}>
      {write ? (
        <>
          <ApplicabilitySelect
            value={applicability.state}
            locale={locale}
            warning
            onChange={(state) =>
              onApplicabilityChange({ ...applicability, state })
            }
          />
          <TextField
            label={L(
              "Begründung zur Erforderlichkeit",
              "Reason for applicability",
            )}
            multiline
            value={applicability.reason ?? ""}
            maxLength={800}
            onChange={(reason) =>
              onApplicabilityChange({
                ...applicability,
                reason: reason || null,
              })
            }
          />
        </>
      ) : (
        <div className={styles.stack}>
          <ApplicabilityValue value={applicability.state} locale={locale} />
          {applicability.reason && <p>{applicability.reason}</p>}
        </div>
      )}
      <Choice
        label={L("Warnsprache", "Warning language")}
        value={selectedLanguage}
        onChange={(value) => {
          if (value) setLanguage(value);
          setSourceId("");
        }}
      >
        {view.languages.map((tag) => (
          <option key={tag} value={tag}>
            {tag}
          </option>
        ))}
      </Choice>
      {fallback && !local && (
        <Alert kind="info">
          <strong>
            {L(
              "Andere Sprache zur Orientierung",
              "Other language for reference",
            )}{" "}
            ({fallback.language})
          </strong>
          <p>{fallback.body && plainText(fallback.body)}</p>
        </Alert>
      )}
      {!latest && !local && (
        <p>
          {L(
            "Für diese Sprache wurde noch keine Warnrevision gespeichert.",
            "No warning revision has been saved in this language.",
          )}
        </p>
      )}
      {latest && !latest.body && !local && (
        <p>
          {L(
            "Die aktuelle Fassung ist ausdrücklich leer.",
            "The current revision is explicitly empty.",
          )}
        </p>
      )}
      {write && (
        <>
          <Choice
            label={L("Bearbeitungsstand der Warnung", "Warning status")}
            value={value.status}
            onChange={(status) => status && stage({ status })}
          >
            <option value="draft">{L("Entwurf", "Draft")}</option>
            <option value="ready">
              {L("Für Prüfungen bereit", "Ready for assessments")}
            </option>
          </Choice>
          <ContentRichText
            key={selectedLanguage}
            value={value.body ?? emptyDoc()}
            id={id}
            editable={write}
            label={L("Sicherheits- und Warnhinweis", "Safety warning")}
            L={L}
            onChange={(body) =>
              stage(
                plainText(body).trim()
                  ? { body }
                  : { body: null, sourceRevisionId: null },
              )
            }
          />
          <TextField
            label={L(
              "Quelle oder Nachweisbezug",
              "Source or evidence reference",
            )}
            value={value.source ?? ""}
            maxLength={800}
            onChange={(text) => stage({ source: text || null })}
          />
          {value.sourceRevisionId && (
            <p>
              {L("Übernommene Quellrevision", "Adopted source revision")}{" "}
              <code>{value.sourceRevisionId}</code>
            </p>
          )}
          <div className={styles.actions}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                stage({ body: null, status: "draft", sourceRevisionId: null })
              }
            >
              {L("Leere Fassung vormerken", "Stage an empty revision")}
            </Button>
            {local && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => draft.undo(`warning:${selectedLanguage}`)}
              >
                {L(
                  "Änderung dieser Sprache verwerfen",
                  "Discard this language edit",
                )}
              </Button>
            )}
          </div>
          {view.groupId && (
            <div className={styles.stack}>
              <h4>
                {L(
                  "Warnungen aus derselben Variantengruppe",
                  "Warnings from this variant group",
                )}
              </h4>
              <p>
                {L(
                  "Eine Übernahme gilt für diese Variante und speichert die ausgewählte Quellrevision.",
                  "Adopting a source applies to this variant and records the selected revision.",
                )}
              </p>
              {candidates.length ? (
                <>
                  <Choice
                    label={L("Quellwarnung", "Source warning")}
                    value={sourceId}
                    onChange={setSourceId}
                    empty={L("Quellrevision wählen", "Choose source revision")}
                  >
                    {candidates.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.language} · {L("Revision", "Revision")}{" "}
                        {candidate.revision} ·{" "}
                        {candidate.body &&
                          plainText(candidate.body).slice(0, 100)}
                      </option>
                    ))}
                  </Choice>
                  {source && (
                    <div className={styles.actions}>
                      <Link href={articleHref(projectId, source.articleId)}>
                        {L("Quellartikel öffnen", "Open source article")}
                      </Link>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          stage({
                            body: source.body,
                            sourceRevisionId: source.id,
                            status: "draft",
                          })
                        }
                      >
                        {L("Als Entwurf übernehmen", "Adopt as draft")}
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <p>
                  {L(
                    "Für diese Sprache sind keine Quellrevisionen verfügbar.",
                    "No source revisions are available for this language.",
                  )}
                </p>
              )}
            </div>
          )}
        </>
      )}
      {revisions.length > 0 && (
        <details open={!write || undefined}>
          <summary>
            {L("Revisionsverlauf", "Revision history")} ({revisions.length})
          </summary>
          <ul className={styles.records}>
            {revisions.map((revision) => (
              <li key={revision.id} className={styles.stack}>
                <div className={styles.actions}>
                  <strong>
                    {revision.language} · {L("Revision", "Revision")}{" "}
                    {revision.revision}
                  </strong>
                  <Badge>
                    {revision.status === "ready"
                      ? L("Für Prüfungen bereit", "Ready for assessments")
                      : L("Entwurf", "Draft")}
                  </Badge>
                  <time dateTime={revision.recordedAt}>
                    {new Date(revision.recordedAt).toLocaleString(locale)}
                  </time>
                </div>
                <p>
                  {revision.body
                    ? plainText(revision.body)
                    : L("Ausdrücklich leer", "Explicitly empty")}
                </p>
                {revision.source && <p>{revision.source}</p>}
                {revision.sourceRevisionId && (
                  <p>
                    {L("Übernommene Quellrevision", "Adopted source revision")}{" "}
                    <code>{revision.sourceRevisionId}</code>
                  </p>
                )}
                <p className="field-hint">
                  {L("Bearbeitung", "Recorded by")} {revision.recordedBy}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
