import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { z } from "zod";
import {
  Alert,
  Badge,
  Button,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import {
  recallDraft,
  recallEdit,
  recallTransition,
  type Recall,
  type recallAction,
  type recallImpact,
  type recallImpactItem,
} from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { articleHref } from "./article-navigation";
import { InventoryRequestError } from "./inventory-request-error";
import { CoveragePicker } from "./safety-declarations";
import type { SafetyDraft } from "./safety-draft";
import { safetyCopy, TextField } from "./safety-fields";
import { isoDateTime, localDateTime } from "./safety-restrictions";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./safety-panel.module.css";

type Transition = z.infer<typeof recallAction>;
type SavedRecall = z.infer<typeof recallDraft>;
type AffectedArticle = { id: string; sku: string; name: string };
type RecallView = Recall & { articles?: AffectedArticle[] };
type RecallForm = {
  id: string | null;
  revision: number | null;
  value: SavedRecall;
  labels: Record<string, string>;
};
const statusLabels = {
  draft: ["Entwurf", "Draft"],
  open: ["Offen", "Open"],
  closed: ["Geschlossen", "Closed"],
} as const;
const actionLabels = {
  activate: ["Ausgangssperre aktivieren", "Activate outbound hold"],
  close: ["Rückruf schließen", "Close recall"],
  lift: ["Ausgangssperre aufheben", "Lift outbound hold"],
} as const;
const kindLabels = {
  offer: ["Angebot", "Offer"],
  order: ["Auftrag", "Order"],
  reservation: ["Reservierung", "Reservation"],
  pick: ["Kommissionierung", "Pick"],
  delivery: ["Lieferung", "Delivery"],
  shipment: ["Sendung", "Shipment"],
  return: ["Retoure", "Return"],
} satisfies Record<z.infer<typeof recallImpactItem>["kind"], [string, string]>;

const recallKey = (id: string | null) => `recall-draft:${id ?? "new"}`;
const subjectPath = (base: string, id: string) =>
  `${base}/recalls/${encodeURIComponent(id)}`;

function RecallBadges({ recall, locale }: { recall: Recall; locale: Locale }) {
  const L = safetyCopy(locale);
  const labelIndex = locale === "de" ? 0 : 1;
  return (
    <div className={styles.actions}>
      <Badge>{statusLabels[recall.status][labelIndex]}</Badge>
      {recall.hold && (
        <Badge tone={recall.active ? "danger" : "warning"}>
          {recall.active
            ? L("Ausgangssperre aktiv", "Outbound hold active")
            : L("Ausgangssperre geplant", "Outbound hold scheduled")}
        </Badge>
      )}
      <span className="field-hint">
        {L("Revision", "Revision")} {recall.revision}
      </span>
    </div>
  );
}

function AffectedArticles({
  ids,
  labels,
  projectId,
  locale,
  onRemove,
}: {
  ids: string[];
  labels: Record<string, string>;
  projectId: string;
  locale: Locale;
  onRemove?: (id: string) => void;
}) {
  const L = safetyCopy(locale);
  return (
    <div className={styles.stack}>
      <h4>{L("Betroffene Artikel", "Affected articles")}</h4>
      {!ids.length && (
        <p>
          {L(
            "Wähle mindestens einen konkreten Artikel.",
            "Choose at least one concrete article.",
          )}
        </p>
      )}
      <ul className={styles.records}>
        {ids.map((id) => (
          <li key={id} className={styles.actions}>
            <Link href={articleHref(projectId, id)}>{labels[id] ?? id}</Link>
            {onRemove && (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                aria-label={`${L("Entfernen", "Remove")} ${labels[id] ?? id}`}
                onClick={() => onRemove(id)}
              >
                {L("Entfernen", "Remove")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RecallEditor({
  form,
  base,
  projectId,
  locale,
  stage,
}: {
  form: RecallForm;
  base: string;
  projectId: string;
  locale: Locale;
  stage: (value: RecallForm) => void;
}) {
  const L = safetyCopy(locale);
  const [picker, setPicker] = useState(false);
  const { value } = form;
  function change(patch: Partial<SavedRecall>) {
    stage({ ...form, value: { ...value, ...patch } });
  }
  return (
    <div className={styles.stack}>
      <h4>
        {form.id
          ? L("Rückrufentwurf bearbeiten", "Edit recall draft")
          : L("Rückrufentwurf anlegen", "Create recall draft")}
      </h4>
      <div className={styles.fields}>
        <TextField
          label={L("Rückruftitel", "Recall title")}
          value={value.title}
          maxLength={180}
          onChange={(title) => change({ title })}
        />
        <TextField
          label={L("Wirksam ab · Ortszeit", "Effective from · local time")}
          type="datetime-local"
          value={localDateTime(value.effectiveAt)}
          onChange={(date) => change({ effectiveAt: isoDateTime(date) ?? "" })}
        />
        <TextField
          label={L("Rückrufgrund", "Reason for recall")}
          value={value.reason}
          maxLength={1000}
          multiline
          onChange={(reason) => change({ reason })}
        />
        <TextField
          label={L("Quelle", "Source")}
          value={value.source ?? ""}
          maxLength={1000}
          onChange={(source) => change({ source: source || null })}
        />
      </div>
      <AffectedArticles
        ids={value.articleIds}
        labels={form.labels}
        projectId={projectId}
        locale={locale}
        onRemove={(id) =>
          change({ articleIds: value.articleIds.filter((item) => item !== id) })
        }
      />
      <div>
        <Button type="button" variant="outline" onClick={() => setPicker(true)}>
          {L("Betroffene Artikel hinzufügen", "Add affected articles")}
        </Button>
      </div>
      {picker && (
        <CoveragePicker
          base={base}
          locale={locale}
          chosen={value.articleIds}
          onClose={() => setPicker(false)}
          choose={({ id, name, sku }) =>
            stage({
              ...form,
              value: { ...value, articleIds: [...value.articleIds, id] },
              labels: { ...form.labels, [id]: `${sku} · ${name}` },
            })
          }
        />
      )}
    </div>
  );
}

function RecallImpact({
  base,
  locale,
  recallId,
  labels,
  projectId,
}: {
  base: string;
  locale: Locale;
  recallId: string;
  labels: Record<string, string>;
  projectId: string;
}) {
  const L = safetyCopy(locale);
  const labelIndex = locale === "de" ? 0 : 1;
  const result = useInventoryQuery<z.infer<typeof recallImpact>>(
    `${subjectPath(base, recallId)}/impact`,
  );
  if (result.error)
    return (
      <InventoryRequestError
        error={result.error}
        retry={result.refresh}
        locale={locale}
      />
    );
  if (!result.data)
    return (
      <Loading
        label={L(
          "Betroffene Vorgänge werden geladen …",
          "Loading affected records…",
        )}
      />
    );
  return (
    <div className={styles.stack}>
      <h4>{L("Betroffene Geschäftsvorgänge", "Affected business records")}</h4>
      <p className="field-hint">
        {L(
          "Die Auswertung erfasst Artikel und festgeschriebene Set-Komponenten. Chargen und Seriennummern sind hier nicht auflösbar.",
          "Tracing uses article identities and frozen set components. Batches and serial numbers are unavailable here.",
        )}
      </p>
      {result.data.providers.map((provider) => (
        <section key={provider.module} className={styles.stack}>
          <div className={styles.actions}>
            <h4>
              {provider.module === "sales"
                ? L("Vertrieb", "Sales")
                : L("Logistik", "Logistics")}
            </h4>
            {provider.status === "available" && (
              <Badge>
                {provider.items.length}{" "}
                {L("sichtbare Vorgänge", "visible records")}
              </Badge>
            )}
          </div>
          {provider.status === "unavailable" ? (
            <p>
              {L(
                "Für diesen Bereich stehen dir keine Auswertungsdaten zur Verfügung.",
                "Tracing data for this area is unavailable to you.",
              )}
            </p>
          ) : (
            <>
              {(provider.truncated || provider.unresolved > 0) && (
                <Alert kind="warning">
                  {provider.truncated && (
                    <p>
                      {L(
                        "Die Liste wurde auf die unterstützte Höchstzahl begrenzt.",
                        "This list reached the supported result limit.",
                      )}
                    </p>
                  )}
                  {provider.unresolved > 0 && (
                    <p>
                      {provider.unresolved}{" "}
                      {L(
                        "Referenzen konnten nicht vollständig ausgewertet werden.",
                        "references could not be fully resolved.",
                      )}
                    </p>
                  )}
                </Alert>
              )}
              {provider.items.length === 0 && (
                <p>
                  {L(
                    "Keine sichtbaren Treffer für den ausgewerteten Bereich.",
                    "No visible matches in the evaluated scope.",
                  )}
                </p>
              )}
              <ul className={styles.records}>
                {provider.items.map((row) => (
                  <li key={`${row.kind}:${row.id}`} className={styles.stack}>
                    <div className={styles.actions}>
                      <strong>{row.reference}</strong>
                      <Badge>{kindLabels[row.kind][labelIndex]}</Badge>
                      <span>{row.state}</span>
                    </div>
                    <ul className={styles.references}>
                      {row.affected.map(
                        ({ articleId, lineId, quantity, source }) => (
                          <li key={`${lineId}:${articleId}:${source}`}>
                            <Link href={articleHref(projectId, articleId)}>
                              {labels[articleId] ?? articleId}
                            </Link>
                            {" · "}
                            {source === "set_component"
                              ? L(
                                  "Festgeschriebene Set-Komponente",
                                  "Frozen set component",
                                )
                              : L("Artikelposition", "Article line")}
                            {" · "}
                            {quantity ??
                              L(
                                "Menge nicht verfügbar",
                                "Quantity unavailable",
                              )}
                          </li>
                        ),
                      )}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ))}
    </div>
  );
}

function TransitionDialog({
  base,
  locale,
  recall,
  action,
  onClose,
  onSaved,
}: {
  base: string;
  locale: Locale;
  recall: Recall;
  action: Transition;
  onClose: () => void;
  onSaved: () => void;
}) {
  const L = safetyCopy(locale);
  const label = actionLabels[action][locale === "de" ? 0 : 1];
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = recallTransition.safeParse({
    revision: recall.revision,
    reason,
  });
  async function submit() {
    if (!parsed.success || saving) return;
    setSaving(true);
    setError(null);
    try {
      await post<Recall>(
        `${subjectPath(base, recall.id)}/${action}`,
        parsed.data,
      );
      onSaved();
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 409
          ? L(
              "Der Rückruf wurde inzwischen geändert. Lade den aktuellen Stand.",
              "This recall changed. Reload the current record.",
            )
          : failure instanceof ApiError &&
              (failure.status === 403 || failure.status === 404)
            ? L(
                "Dir fehlt die Berechtigung für diese Rückrufaktion.",
                "This recall action requires additional access.",
              )
            : L(
                "Die Rückrufaktion konnte nicht gespeichert werden.",
                "The recall action could not be saved.",
              ),
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal title={label} onClose={() => !saving && onClose()}>
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p>
          <strong>{recall.title}</strong>
        </p>
        <p>
          {action === "activate"
            ? L(
                "Die Sperre gilt für die ausgewählten Artikel ab dem festgelegten Zeitpunkt.",
                "The hold applies to the selected articles from the effective time.",
              )
            : action === "close"
              ? L(
                  "Der Vorgang wird organisatorisch geschlossen. Seine Sperrwirkung bleibt bestehen.",
                  "Closing the case retains its outbound hold.",
                )
              : L(
                  "Du hebst die Sperrwirkung dieses Vorgangs auf. Weitere wirksame Sperren gelten weiterhin.",
                  "This lifts the hold from this recall. Other active holds still apply.",
                )}
        </p>
        <TextField
          label={L("Begründung der Aktion", "Reason for the action")}
          maxLength={1000}
          value={reason}
          onChange={setReason}
          multiline
        />
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={!parsed.success || saving}>
            {saving ? L("Wird gespeichert …", "Saving…") : label}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RecallFollowup({
  base,
  recallId,
  locale,
}: {
  base: string;
  recallId: string;
  locale: Locale;
}) {
  const L = safetyCopy(locale);
  const shell = useShell();
  const work = shell.modules.find(({ id }) => id === "work");
  const [taskId, setTaskId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (
    !work?.enabled ||
    (work.access && work.access !== "owner" && work.access !== "editor")
  )
    return null;
  async function prepare() {
    setSaving(true);
    setError(null);
    try {
      const result = await post<{ id: string }>(
        `${subjectPath(base, recallId)}/task`,
        {},
      );
      setTaskId(result.id);
    } catch (failure) {
      setError(
        failure instanceof ApiError && [403, 404].includes(failure.status)
          ? L(
              "Der Aufgabenbereich steht für diese Aktion nicht zur Verfügung.",
              "The task area is unavailable for this action.",
            )
          : L(
              "Die Folgeaufgabe konnte nicht angelegt werden.",
              "The follow-up task could not be prepared.",
            ),
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className={styles.stack}>
      {taskId ? (
        <Link
          href={`${shell.hrefOf("work-tasks")}?task=${encodeURIComponent(taskId)}`}
        >
          {L("Folgeaufgabe öffnen", "Open follow-up task")}
        </Link>
      ) : (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void prepare()}
          >
            {saving
              ? L("Wird angelegt …", "Preparing…")
              : L("Folgeaufgabe anlegen", "Prepare follow-up task")}
          </Button>
        </div>
      )}
      {error && <Alert kind="error">{error}</Alert>}
    </div>
  );
}

function recallLabels(recall: RecallView | null, article: AffectedArticle) {
  return Object.fromEntries(
    [article, ...(recall?.articles ?? [])].map(({ id, sku, name }) => [
      id,
      `${sku} · ${name}`,
    ]),
  );
}

export function RecallPanel({
  base,
  article,
  articleVersion,
  projectId,
  locale,
  write,
  canTransition,
  draft,
  initialId,
  onChanged,
}: {
  base: string;
  article: AffectedArticle;
  articleVersion: number;
  projectId: string;
  locale: Locale;
  write: boolean;
  canTransition: boolean;
  draft: SafetyDraft;
  initialId: string | null;
  onChanged: () => void;
}) {
  const L = safetyCopy(locale);
  const labelIndex = locale === "de" ? 0 : 1;
  const anyDraft = draft.local?.edits.find(
    (entry) => entry.kind === "external" && entry.pane === "recalls",
  );
  const initialDraft =
    anyDraft?.kind === "external" ? (anyDraft.value as RecallForm) : null;
  const [onlyArticle, setOnlyArticle] = useState(!initialId);
  const [selection, setSelection] = useState<string | null>(
    initialDraft ? initialDraft.id : initialId,
  );
  const [action, setAction] = useState<Transition | null>(null);
  const [impact, setImpact] = useState(Boolean(initialId && !initialDraft));
  const result = useInventoryQuery<{ items: RecallView[] }>(
    onlyArticle
      ? `${base}/recalls?${new URLSearchParams({ articleId: article.id })}`
      : `${base}/recalls`,
  );
  const selected = useInventoryQuery<RecallView>(
    selection ? subjectPath(base, selection) : null,
  );
  const previousSaving = useRef(false);
  useEffect(() => {
    if (previousSaving.current && !draft.saving) {
      result.refresh();
      selected.refresh();
      onChanged();
    }
    previousSaving.current = draft.saving;
  }, [draft.saving, onChanged, result, selected]);
  const edit = draft.local?.edits.find(
    (entry) => entry.kind === "external" && entry.key === recallKey(selection),
  );
  const form = edit?.kind === "external" ? (edit.value as RecallForm) : null;
  const row = selected.data;
  const labels = recallLabels(row, article);
  function stage(next: RecallForm) {
    draft.update(articleVersion, {
      kind: "external",
      key: recallKey(next.id),
      pane: "recalls",
      path: next.id ? subjectPath(base, next.id) : `${base}/recalls`,
      method: next.id ? "PUT" : "POST",
      revision: "independent",
      value: next,
      body: () => {
        const value = {
          ...next.value,
          source: next.value.source?.trim() || null,
        };
        const parsed =
          next.revision === null
            ? recallDraft.safeParse(value)
            : recallEdit.safeParse({ ...value, revision: next.revision });
        return parsed.success ? parsed.data : null;
      },
    });
  }
  function newRecall() {
    setSelection(null);
    setImpact(false);
    if (!draft.local?.edits.some((entry) => entry.key === recallKey(null))) {
      stage({
        id: null,
        revision: null,
        value: {
          title: "",
          reason: "",
          source: null,
          effectiveAt: new Date().toISOString(),
          articleIds: [article.id],
        },
        labels: recallLabels(null, article),
      });
    }
  }
  function viewRecall(id: string) {
    setImpact(false);
    setSelection(id);
  }
  function refresh() {
    setAction(null);
    result.refresh();
    selected.refresh();
    onChanged();
  }
  return (
    <div className={styles.stack}>
      <div className={styles.actions}>
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            checked={onlyArticle}
            onChange={(event) => setOnlyArticle(event.currentTarget.checked)}
          />
          {L("Nur Rückrufe zu diesem Artikel", "Only recalls for this article")}
        </label>
        {write && (
          <Button type="button" variant="outline" onClick={newRecall}>
            {L("Rückrufentwurf anlegen", "Create recall draft")}
          </Button>
        )}
      </div>
      {result.error && (
        <InventoryRequestError
          error={result.error}
          retry={result.refresh}
          locale={locale}
        />
      )}
      {!result.data && result.loading && (
        <Loading label={L("Rückrufe werden geladen …", "Loading recalls…")} />
      )}
      {result.data?.items.length === 0 && !form && (
        <p>
          {L(
            "Für diese Auswahl sind keine Rückrufe erfasst.",
            "No recalls are recorded for this selection.",
          )}
        </p>
      )}
      <ul className={styles.records}>
        {result.data?.items.map((item) => (
          <li key={item.id} className={styles.actions}>
            <Button
              type="button"
              variant={selection === item.id ? "outline" : "ghost"}
              onClick={() => viewRecall(item.id)}
            >
              {item.title}
            </Button>
            <RecallBadges recall={item} locale={locale} />
          </li>
        ))}
      </ul>
      {form && (
        <RecallEditor
          form={form}
          base={base}
          projectId={projectId}
          locale={locale}
          stage={stage}
        />
      )}
      {!form && selected.error && (
        <InventoryRequestError
          error={selected.error}
          retry={selected.refresh}
          locale={locale}
        />
      )}
      {!form && selected.loading && !row && (
        <Loading label={L("Rückruf wird geladen …", "Loading recall…")} />
      )}
      {row && !form && (
        <div className={styles.stack}>
          <h3>{row.title}</h3>
          <RecallBadges recall={row} locale={locale} />
          <p>{row.reason}</p>
          {row.source && (
            <p>
              {L("Quelle", "Source")} · {row.source}
            </p>
          )}
          <p>
            {L("Wirksam ab", "Effective from")} ·{" "}
            <time dateTime={row.effectiveAt}>
              {new Date(row.effectiveAt).toLocaleString(locale)}
            </time>
          </p>
          <details>
            <summary>
              {L(
                "Verantwortung und Änderungsnachweis",
                "Responsibility and change record",
              )}
            </summary>
            <dl className={styles.facts}>
              <div>
                <dt>{L("Verantwortlicher", "Responsible member")}</dt>
                <dd>{row.ownerId}</dd>
              </div>
              <div>
                <dt>{L("Bearbeitet durch", "Recorded by")}</dt>
                <dd>{row.recordedBy}</dd>
              </div>
              <div>
                <dt>{L("Stand", "Recorded at")}</dt>
                <dd>
                  <time dateTime={row.recordedAt}>
                    {new Date(row.recordedAt).toLocaleString(locale)}
                  </time>
                </dd>
              </div>
              {row.actionReason && (
                <div>
                  <dt>
                    {L(
                      "Begründung der letzten Aktion",
                      "Reason for last action",
                    )}
                  </dt>
                  <dd>{row.actionReason}</dd>
                </div>
              )}
            </dl>
            {row.history && row.history.length > 1 && (
              <ul className={styles.records}>
                {row.history.map((revision) => (
                  <li key={revision.revision} className={styles.stack}>
                    <div className={styles.actions}>
                      <Badge>
                        {L("Revision", "Revision")} {revision.revision}
                      </Badge>
                      <span>{statusLabels[revision.status][labelIndex]}</span>
                      {revision.hold && (
                        <span>
                          {L(
                            "Ausgangssperre laut Revision",
                            "Outbound hold in this revision",
                          )}
                        </span>
                      )}
                    </div>
                    <time dateTime={revision.recordedAt}>
                      {new Date(revision.recordedAt).toLocaleString(locale)}
                    </time>
                    <p className="field-hint">{revision.recordedBy}</p>
                    {revision.actionReason && <p>{revision.actionReason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </details>
          <AffectedArticles
            ids={row.articleIds}
            labels={labels}
            projectId={projectId}
            locale={locale}
          />
          <div className={styles.actions}>
            {write && row.status === "draft" && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  stage({
                    id: row.id,
                    revision: row.revision,
                    labels,
                    value: {
                      title: row.title,
                      reason: row.reason,
                      source: row.source,
                      effectiveAt: row.effectiveAt,
                      articleIds: row.articleIds,
                    },
                  })
                }
              >
                {L("Entwurf bearbeiten", "Edit draft")}
              </Button>
            )}
            {canTransition && row.status === "draft" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setAction("activate")}
              >
                {actionLabels.activate[labelIndex]}
              </Button>
            )}
            {canTransition && row.status === "open" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setAction("close")}
              >
                {actionLabels.close[labelIndex]}
              </Button>
            )}
            {canTransition && row.hold && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setAction("lift")}
              >
                {actionLabels.lift[labelIndex]}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              aria-expanded={impact}
              onClick={() => setImpact(!impact)}
            >
              {impact
                ? L("Betroffenheit ausblenden", "Hide affected records")
                : L("Betroffenheit anzeigen", "Show affected records")}
            </Button>
          </div>
          {write && row.status !== "draft" && (
            <RecallFollowup
              key={row.id}
              recallId={row.id}
              base={base}
              locale={locale}
            />
          )}
          {impact && (
            <RecallImpact
              key={row.id}
              base={base}
              locale={locale}
              recallId={row.id}
              labels={labels}
              projectId={projectId}
            />
          )}
          {action && (
            <TransitionDialog
              base={base}
              locale={locale}
              recall={row}
              action={action}
              onClose={refresh}
              onSaved={refresh}
            />
          )}
        </div>
      )}
    </div>
  );
}
