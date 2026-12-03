import { useEffect, useRef, useState } from "react";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { RecordTabs } from "@/platform/ui/record-workspace";
import type {
  SafetyArticle,
  SafetySettings,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import type { ArticleDetail } from "./api";
import { InventoryRequestError } from "./inventory-request-error";
import { AssessmentPanel } from "./safety-assessment";
import { IdentityAndManufacturer, ResponsibleEditor } from "./safety-contacts";
import { DeclarationsEditor } from "./safety-declarations";
import {
  safetyDraftError,
  safetyPath,
  type SafetyDraft,
  type SafetyPane,
} from "./safety-draft";
import { CountryRestrictions } from "./safety-restrictions";
import { RecallPanel } from "./safety-recalls";
import { TechnicalSafetyPanel } from "./safety-technical";
import { safetyCopy } from "./safety-fields";
import { ApplicabilityValue, WarningEditor } from "./safety-warnings";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./safety-panel.module.css";

function editPane(edit?: string): SafetyPane | undefined {
  if (edit?.startsWith("warning:")) return "warnings";
  if (edit === "declaration" || edit?.startsWith("archive:"))
    return "declarations";
  if (edit === "settings") return "identity";
  return undefined;
}

export function SafetyPanel({
  article,
  base,
  projectId,
  locale,
  write,
  profileWrite,
  draft,
  orderLineId,
  requestedPane,
  recallId,
  recallWrite,
  onRecallChanged,
  onShowArticleSection,
}: {
  article: ArticleDetail;
  base: string;
  projectId: string;
  locale: Locale;
  write: boolean;
  profileWrite: boolean;
  draft: SafetyDraft;
  orderLineId: string | null;
  requestedPane?: "restrictions" | "recalls" | "transport";
  recallId: string | null;
  recallWrite: boolean;
  onRecallChanged: () => void;
  onShowArticleSection: (section: "master" | "documents" | "media") => void;
}) {
  const L = safetyCopy(locale);
  const initialEdit = draft.local?.edits[0];
  const [pane, setPane] = useState<SafetyPane>(
    () =>
      requestedPane ??
      (orderLineId
        ? "check"
        : initialEdit?.kind === "settings" || initialEdit?.kind === "external"
          ? initialEdit.pane
          : (editPane(initialEdit?.key) ?? "identity")),
  );
  useEffect(() => {
    if (requestedPane) setPane(requestedPane);
  }, [requestedPane, recallId]);
  const [saved, setSaved] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const result = useInventoryQuery<SafetyArticle>(safetyPath(base, article.id));
  const articleVersion = useRef(article.version);
  useEffect(() => {
    if (article.version !== articleVersion.current) {
      articleVersion.current = article.version;
      result.refresh();
    }
  }, [article.version, result]);
  const view = result.data;
  if (result.error)
    return (
      <InventoryRequestError
        error={result.error}
        retry={result.refresh}
        locale={locale}
      />
    );
  if (!view)
    return (
      <Loading
        label={L("Produktsicherheit wird geladen …", "Loading product safety…")}
      />
    );

  const stored = draft.local?.edits.find((edit) => edit.kind === "settings");
  const settingsEdit = stored?.kind === "settings" ? stored : null;
  const settings = settingsEdit?.value ?? view.settings;
  const hasConflict =
    Boolean(draft.local && draft.local.version < view.version) ||
    draft.local?.error === "conflict";
  const failedEdit = draft.local?.edits.find(
    ({ key }) => key === draft.local?.failedEdit,
  );
  const recallConflict =
    draft.local?.error === "conflict" &&
    failedEdit?.kind === "external" &&
    failedEdit.pane === "recalls";
  const error = recallConflict
    ? L(
        "Der Rückruf wurde inzwischen geändert. Dein Entwurf ist erhalten. Prüfe den aktuellen Vorgang.",
        "The recall changed in the meantime. Your draft is still here. Review the current case.",
      )
    : safetyDraftError(
        hasConflict ? "conflict" : (draft.local?.error ?? null),
        locale,
      );
  function stage(
    patch: Partial<SafetySettings>,
    newContact = settingsEdit?.contact,
  ) {
    if (
      !view ||
      (pane !== "identity" &&
        pane !== "responsible" &&
        pane !== "warnings" &&
        pane !== "declarations")
    )
      return;
    setSaved(false);
    draft.update(view.version, {
      kind: "settings",
      key: "settings",
      pane,
      value: { ...settings, ...patch },
      contact: newContact,
    });
  }
  async function save() {
    const success = await draft.save(result.refresh);
    if (success) setSaved(true);
    else result.refresh();
    return success;
  }
  function openPane(next: SafetyPane) {
    setPane(next);
    requestAnimationFrame(() => {
      panel.current
        ?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
        ?.focus();
    });
  }
  function showError() {
    const failure = draft.local?.failedEdit;
    const target =
      failure === "settings" && settingsEdit
        ? settingsEdit.pane
        : failedEdit?.kind === "external"
          ? failedEdit.pane
          : editPane(failure);
    if (target) openPane(target);
  }

  return (
    <div className={styles.stack} ref={panel}>
      {!write && (
        <p>
          {L(
            "Du hast Lesezugriff auf die Produktsicherheit.",
            "You have read-only product safety access.",
          )}
        </p>
      )}
      {error && (
        <Alert kind="error">
          <p>{error}</p>
          {draft.local?.failedEdit && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={showError}
            >
              {L("Betroffene Änderung öffnen", "Open affected edit")}
            </Button>
          )}
        </Alert>
      )}
      <RecordTabs<SafetyPane>
        active={pane}
        onChange={setPane}
        label={L("Bereiche der Produktsicherheit", "Product safety sections")}
        tabs={[
          {
            id: "identity",
            label: L(
              "Identifikation und Hersteller",
              "Identification and manufacturer",
            ),
          },
          {
            id: "responsible",
            label: L("Verantwortliche Stelle", "Responsible party"),
          },
          {
            id: "warnings",
            label: L("Sicherheits- und Warnhinweise", "Safety warnings"),
          },
          {
            id: "declarations",
            label: L("CE und Konformitätsnachweise", "CE and declarations"),
          },
          { id: "registrations", label: L("Registrierungen", "Registrations") },
          { id: "batteries", label: L("Batterien", "Batteries") },
          {
            id: "transport",
            label: L(
              "Gefahrgut und Transport",
              "Dangerous goods and transport",
            ),
          },
          {
            id: "energy",
            label: L("Energiekennzeichnung", "Energy labelling"),
          },
          { id: "restrictions", label: L("Länderregeln", "Country rules") },
          { id: "recalls", label: L("Rückrufe", "Recalls") },
          { id: "check", label: L("Prüfstatus", "Assessment status") },
        ]}
      >
        <fieldset
          className={`${styles.fieldset} ${styles.stack}`}
          disabled={draft.saving}
        >
          {pane === "identity" && (
            <IdentityAndManufacturer
              view={view}
              settings={settings}
              projectId={projectId}
              locale={locale}
              write={write}
              onChange={stage}
              onShowMaster={() => onShowArticleSection("master")}
              onShowMedia={() => onShowArticleSection("media")}
            />
          )}
          {pane === "responsible" && (
            <ResponsibleEditor
              view={view}
              value={settings.responsible}
              base={base}
              locale={locale}
              draftParty={settingsEdit?.contact}
              write={write}
              onChange={(responsible) => stage({ responsible })}
              onSelect={(ids, selected) => {
                const address = selected.addresses.find(
                  ({ id }) => id === ids.addressId,
                );
                const contact = selected.contacts.find(
                  ({ id }) => id === ids.contactId,
                );
                stage(
                  {
                    responsible: {
                      ...ids,
                      role: settings.responsible?.role ?? "other",
                      reason: "",
                      validFrom: settings.responsible?.validFrom ?? null,
                      validUntil: settings.responsible?.validUntil ?? null,
                    },
                  },
                  {
                    name: selected.name,
                    street: address?.street ?? null,
                    houseNumber: address?.houseNumber ?? null,
                    postalCode: address?.postalCode ?? null,
                    city: address?.city ?? null,
                    countryCode: address?.countryCode ?? null,
                    email: contact?.email ?? null,
                  },
                );
              }}
            />
          )}
          {pane === "warnings" && (
            <WarningEditor
              view={view}
              draft={draft}
              locale={locale}
              projectId={projectId}
              write={write}
              applicability={settings.warningApplicability}
              onApplicabilityChange={(warningApplicability) =>
                stage({ warningApplicability })
              }
            />
          )}
          {pane === "declarations" && (
            <DeclarationsEditor
              view={view}
              ce={settings.ce}
              draft={draft}
              base={base}
              projectId={projectId}
              locale={locale}
              write={write}
              onCeChange={(ce) => stage({ ce })}
              onShowDocuments={() => onShowArticleSection("documents")}
            />
          )}
          {(pane === "registrations" ||
            pane === "batteries" ||
            pane === "transport" ||
            pane === "energy") && (
            <TechnicalSafetyPanel
              pane={pane}
              view={view}
              base={base}
              locale={locale}
              write={write}
              draft={draft}
            />
          )}
          {pane === "restrictions" && (
            <CountryRestrictions
              articleId={article.id}
              articleVersion={view.version}
              base={base}
              locale={locale}
              write={write && profileWrite}
              draft={draft}
            />
          )}
          {pane === "recalls" && (
            <RecallPanel
              key={recallId ?? "overview"}
              base={base}
              article={article}
              articleVersion={view.version}
              projectId={projectId}
              locale={locale}
              write={recallWrite}
              canTransition={profileWrite}
              draft={draft}
              initialId={recallId}
              onChanged={onRecallChanged}
            />
          )}
          {pane === "check" && (
            <AssessmentPanel
              view={view}
              base={base}
              projectId={projectId}
              locale={locale}
              dirty={draft.dirty}
              readPending={result.loading || view.version < article.version}
              profileWrite={profileWrite}
              orderLineId={orderLineId}
              onProfilesChanged={result.refresh}
              onOpen={openPane}
            />
          )}
        </fieldset>
      </RecordTabs>
      {(write || recallWrite) && draft.dirty && (
        <div className={styles.actions}>
          <Button
            type="button"
            disabled={draft.saving || hasConflict}
            onClick={() => void save()}
          >
            {draft.saving
              ? L("Wird gespeichert …", "Saving…")
              : L("Produktsicherheit speichern", "Save product safety")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={draft.saving}
            onClick={() => {
              draft.discard();
              setSaved(false);
              result.refresh();
            }}
          >
            {L(
              "Produktsicherheitsentwurf verwerfen",
              "Discard product safety draft",
            )}
          </Button>
          <p role="status">
            {L("Ungespeicherte Änderungen", "Unsaved changes")} (
            {draft.local?.edits.length})
          </p>
        </div>
      )}
      {!draft.dirty && saved && (
        <p role="status">
          {L("Produktsicherheit gespeichert.", "Product safety saved.")}
        </p>
      )}
      {(pane === "warnings" || pane === "declarations") &&
        view.settingsHistory.length > 0 && (
          <details>
            <summary>
              {L("Historie der Anwendbarkeit", "Applicability history")}
            </summary>
            <ul className={styles.records}>
              {view.settingsHistory.map((row) => {
                const value =
                  pane === "warnings"
                    ? row.settings.warningApplicability
                    : row.settings.ce;
                return (
                  <li key={row.id} className={styles.stack}>
                    <div className={styles.actions}>
                      <ApplicabilityValue value={value.state} locale={locale} />
                      <span>
                        {L("Artikelversion", "Article version")}{" "}
                        {row.articleVersion}
                      </span>
                      <time dateTime={row.recordedAt}>
                        {new Date(row.recordedAt).toLocaleString(locale)}
                      </time>
                    </div>
                    {value.reason && <p>{value.reason}</p>}
                    <p className="field-hint">
                      {L("Bearbeitung", "Recorded by")} {row.recordedBy}
                    </p>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
    </div>
  );
}
