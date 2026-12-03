import { useState } from "react";
import Link from "next/link";
import {
  Alert,
  Badge,
  Button,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { RelationTarget } from "../../../../../packages/schemas/src/inventory-relations.ts";
import type {
  SafetyArticle,
  SafetySettings,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import { articleHref } from "./article-navigation";
import { InventoryRequestError } from "./inventory-request-error";
import { mediaBytes, mediaPath } from "./media-api";
import type { DeclarationEdit, SafetyDraft } from "./safety-draft";
import { Choice, safetyCopy, TextField } from "./safety-fields";
import { ApplicabilitySelect, ApplicabilityValue } from "./safety-warnings";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./safety-panel.module.css";

const emptyDeclaration: DeclarationEdit = {
  assignmentId: "",
  fileVersionId: "",
  reference: "",
  coverage: [],
  reviewOn: null,
};

function CoveragePicker({
  base,
  locale,
  chosen,
  onClose,
  choose,
}: {
  base: string;
  locale: Locale;
  chosen: string[];
  onClose: () => void;
  choose: (target: RelationTarget) => void;
}) {
  const L = safetyCopy(locale);
  const [input, setInput] = useState("");
  const [criteria, setCriteria] = useState({ q: "", page: 1 });
  const result = useInventoryQuery<{ items: RelationTarget[]; total: number }>(
    `${base}/relation-targets?${new URLSearchParams({ q: criteria.q, page: String(criteria.page), pageSize: "15" })}`,
  );
  return (
    <Modal
      title={L(
        "Konkrete Artikelabdeckung auswählen",
        "Choose concrete article coverage",
      )}
      onClose={onClose}
    >
      <div className={styles.stack}>
        <form
          className={styles.stack}
          onSubmit={(event) => {
            event.preventDefault();
            const q = input.trim();
            if (q === criteria.q && criteria.page === 1) result.refresh();
            else setCriteria({ q, page: 1 });
          }}
        >
          <TextField
            label={L("Artikelname oder SKU", "Article name or SKU")}
            type="search"
            value={input}
            onChange={setInput}
            maxLength={160}
          />
          <div>
            <Button type="submit" variant="outline" size="sm">
              {L("Suchen", "Search")}
            </Button>
          </div>
        </form>
        {result.loading && (
          <Loading label={L("Artikel werden geladen …", "Loading articles…")} />
        )}
        {result.error && (
          <InventoryRequestError
            error={result.error}
            retry={result.refresh}
            locale={locale}
          />
        )}
        {result.fresh?.items.length === 0 && (
          <p>
            {L("Keine passenden Artikel gefunden.", "No matching articles.")}
          </p>
        )}
        <ul className={styles.records}>
          {result.fresh?.items.map((target) => (
            <li className={styles.actions} key={target.id}>
              <span>
                {target.name} · {target.sku}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={chosen.includes(target.id)}
                onClick={() => choose(target)}
              >
                {chosen.includes(target.id)
                  ? L("Ausgewählt", "Selected")
                  : L("Auswählen", "Choose")}{" "}
                {target.sku}
              </Button>
            </li>
          ))}
        </ul>
        {result.fresh && (
          <div className={styles.actions}>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={criteria.page <= 1}
              onClick={() =>
                setCriteria({ ...criteria, page: criteria.page - 1 })
              }
            >
              {L("Vorherige Seite", "Previous page")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={criteria.page * 15 >= result.fresh.total}
              onClick={() =>
                setCriteria({ ...criteria, page: criteria.page + 1 })
              }
            >
              {L("Nächste Seite", "Next page")}
            </Button>
          </div>
        )}
        <div>
          <Button type="button" variant="outline" onClick={onClose}>
            {L("Auswahl abschließen", "Finish selection")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DeclarationForm({
  view,
  draft,
  base,
  locale,
  onClose,
}: {
  view: SafetyArticle;
  draft: SafetyDraft;
  base: string;
  locale: Locale;
  onClose: () => void;
}) {
  const L = safetyCopy(locale);
  const [picker, setPicker] = useState(false);
  const entry = draft.local?.edits.find((edit) => edit.kind === "declaration");
  const pending = entry?.kind === "declaration" ? entry : null;
  const value = pending?.value ?? emptyDeclaration;
  const labels = pending?.labels ?? {};
  const viewing = view.media.find(
    ({ fileVersionId }) => fileVersionId === value.fileVersionId,
  );
  function stage(patch: Partial<DeclarationEdit>, nextLabels = labels) {
    draft.update(view.version, {
      kind: "declaration",
      key: "declaration",
      value: { ...value, ...patch },
      labels: nextLabels,
    });
  }
  function include(id: string, label: string) {
    if (!value.coverage.includes(id))
      stage({ coverage: [...value.coverage, id] }, { ...labels, [id]: label });
  }
  return (
    <div className={styles.stack}>
      <h4>
        {L(
          "Erklärung einer Dateiversion zuordnen",
          "Bind a declaration to a file version",
        )}
      </h4>
      <Choice
        label={L(
          "Version der Konformitätserklärung",
          "Declaration file version",
        )}
        value={value.fileVersionId}
        empty={L("Dateiversion auswählen", "Choose file version")}
        onChange={(fileVersionId) => {
          const assignmentId =
            view.media.find((row) => row.fileVersionId === fileVersionId)
              ?.assignmentId ?? "";
          stage({ assignmentId, fileVersionId });
        }}
      >
        {view.media.map((option) => (
          <option key={option.fileVersionId} value={option.fileVersionId}>
            {option.title ||
              L("Konformitätserklärung", "Declaration of conformity")}{" "}
            · {option.versionLabel}
            {option.language ? ` · ${option.language}` : ""} ·{" "}
            {option.ownerKind === "articles"
              ? L("Artikel", "Article")
              : L("Variantengruppe", "Variant group")}
          </option>
        ))}
      </Choice>
      {viewing && (
        <div className={styles.actions}>
          <Badge>
            {viewing.releaseId
              ? L(
                  "Dateiversion extern freigegeben",
                  "File version released externally",
                )
              : L("Interner Nachweis", "Internal evidence")}
          </Badge>
          <Link
            href={mediaBytes(
              mediaPath(base, viewing.ownerKind, viewing.ownerId),
              viewing.assignmentId,
              viewing.fileVersionId,
              "download",
            )}
            download
          >
            {L("Dateiversion herunterladen", "Download file version")}
          </Link>
        </div>
      )}
      <div className={styles.fields}>
        <TextField
          label={L("Dokumentreferenz", "Document reference")}
          value={value.reference}
          maxLength={160}
          onChange={(reference) => stage({ reference })}
        />
        <TextField
          label={L("Wiedervorlage", "Review date")}
          type="date"
          value={value.reviewOn ?? ""}
          onChange={(reviewOn) => stage({ reviewOn: reviewOn || null })}
        />
      </div>
      <h4>{L("Erklärte Artikelabdeckung", "Declared article coverage")}</h4>
      <p>
        {L(
          "Wähle die tatsächlich abgedeckten Artikel und Varianten. Neue Varianten müssen ausdrücklich hinzugefügt werden.",
          "Select the covered articles and variants explicitly. Each new variant needs its own coverage selection.",
        )}
      </p>
      <ul className={styles.records}>
        {value.coverage.map((id) => (
          <li key={id} className={styles.actions}>
            <span>{labels[id] ?? id}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`${L("Aus Abdeckung entfernen", "Remove from coverage")} ${labels[id] ?? id}`}
              onClick={() =>
                stage({
                  coverage: value.coverage.filter(
                    (targetId) => targetId !== id,
                  ),
                })
              }
            >
              {L("Entfernen", "Remove")}
            </Button>
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={value.coverage.includes(view.articleId)}
          onClick={() =>
            include(
              view.articleId,
              `${view.identity.name} · ${view.identity.sku}`,
            )
          }
        >
          {L("Diesen Artikel einbeziehen", "Include this article")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setPicker(true)}
        >
          {L("Weitere Artikel auswählen", "Choose other articles")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            draft.undo("declaration");
            onClose();
          }}
        >
          {L("Zuordnung verwerfen", "Discard this binding")}
        </Button>
      </div>
      {picker && (
        <CoveragePicker
          base={base}
          locale={locale}
          chosen={value.coverage}
          onClose={() => setPicker(false)}
          choose={(target) =>
            include(target.id, `${target.name} · ${target.sku}`)
          }
        />
      )}
    </div>
  );
}

export function DeclarationsEditor({
  view,
  ce,
  draft,
  base,
  projectId,
  locale,
  write,
  onCeChange,
  onShowDocuments,
}: {
  view: SafetyArticle;
  ce: SafetySettings["ce"];
  draft: SafetyDraft;
  base: string;
  projectId: string;
  locale: Locale;
  write: boolean;
  onCeChange: (value: SafetySettings["ce"]) => void;
  onShowDocuments: () => void;
}) {
  const L = safetyCopy(locale);
  const [creating, setCreating] = useState(false);
  const bindingDraft = draft.local?.edits.some(
    (edit) => edit.kind === "declaration",
  );
  return (
    <div className={styles.stack}>
      {write ? (
        <>
          <ApplicabilitySelect
            value={ce.state}
            locale={locale}
            onChange={(state) =>
              onCeChange({
                ...ce,
                state,
                marking: state === "applicable" ? ce.marking : null,
              })
            }
          />
          <TextField
            label={L(
              "Begründung und Quelle zur CE-Entscheidung",
              "Reason and source for the CE decision",
            )}
            multiline
            value={ce.reason ?? ""}
            maxLength={800}
            onChange={(reason) => onCeChange({ ...ce, reason: reason || null })}
          />
          {ce.state === "applicable" && (
            <TextField
              label={L(
                "Erfasste CE-Kennzeichnungsangaben",
                "Recorded CE marking information",
              )}
              value={ce.marking ?? ""}
              maxLength={800}
              onChange={(marking) =>
                onCeChange({ ...ce, marking: marking || null })
              }
            />
          )}
        </>
      ) : (
        <div className={styles.stack}>
          <ApplicabilityValue value={ce.state} locale={locale} />
          {ce.reason && <p>{ce.reason}</p>}
          {ce.marking && <p>{ce.marking}</p>}
        </div>
      )}
      <h4>{L("Konformitätserklärungen", "Declarations of conformity")}</h4>
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onShowDocuments}
        >
          {L("Dokumente und Freigaben öffnen", "Open documents and releases")}
        </Button>
      </div>
      {!view.declarations.length && (
        <p>
          {L(
            "Für diesen Artikel ist keine Erklärung zugeordnet.",
            "No declaration is bound to this article.",
          )}
        </p>
      )}
      {view.declarations.length > 0 && (
        <ul className={styles.records}>
          {view.declarations.map((row) => {
            const key = `archive:${row.id}`;
            const removing = draft.local?.edits.some(
              (edit) => edit.key === key,
            );
            const file = view.media.find(
              (choice) =>
                choice.assignmentId === row.assignmentId &&
                choice.fileVersionId === row.fileVersionId,
            );
            return (
              <li key={row.id} className={styles.stack}>
                <div className={styles.actions}>
                  <strong>{row.title || row.reference}</strong>
                  <Badge>{row.versionLabel}</Badge>
                  <Badge>
                    {row.archivedAt
                      ? L("Archiviert", "Archived")
                      : row.releaseId
                        ? L(
                            "Dateiversion extern freigegeben",
                            "File version released externally",
                          )
                        : L("Interner Nachweis", "Internal evidence")}
                  </Badge>
                </div>
                <dl className={styles.facts}>
                  <div>
                    <dt>{L("Dokumentreferenz", "Document reference")}</dt>
                    <dd>{row.reference}</dd>
                  </div>
                  <div>
                    <dt>{L("Aussteller", "Issuer")}</dt>
                    <dd>{row.issuer ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{L("Sprache", "Language")}</dt>
                    <dd>{row.language ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{L("Ausstellungsdatum", "Issue date")}</dt>
                    <dd>{row.issuedOn ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{L("Erklärte Gültigkeit", "Declared validity")}</dt>
                    <dd>
                      {[row.validFrom, row.validUntil]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{L("Wiedervorlage", "Review date")}</dt>
                    <dd>{row.reviewOn ?? "—"}</dd>
                  </div>
                </dl>
                <details>
                  <summary>
                    {L(
                      "Erklärte Artikelabdeckung",
                      "Declared article coverage",
                    )}{" "}
                    ({row.coverage.length})
                  </summary>
                  <ul>
                    {row.coverage.map((id) => (
                      <li key={id}>
                        <Link href={articleHref(projectId, id)}>
                          {id === view.articleId
                            ? `${view.identity.name} · ${view.identity.sku}`
                            : id}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </details>
                <div className={styles.actions}>
                  {file && (
                    <Link
                      href={mediaBytes(
                        mediaPath(base, file.ownerKind, file.ownerId),
                        row.assignmentId,
                        row.fileVersionId,
                        "download",
                      )}
                      download
                    >
                      {L("Dateiversion herunterladen", "Download file version")}
                    </Link>
                  )}
                  {row.ownerArticleId !== view.articleId && (
                    <Link href={articleHref(projectId, row.ownerArticleId)}>
                      {L("Ursprungsartikel öffnen", "Open source article")}
                    </Link>
                  )}
                  {write &&
                    row.ownerArticleId === view.articleId &&
                    !row.archivedAt && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          removing
                            ? draft.undo(key)
                            : draft.update(view.version, {
                                kind: "archive",
                                key,
                                id: row.id,
                              })
                        }
                      >
                        {removing
                          ? L(
                              "Vorgemerkte Archivierung widerrufen",
                              "Undo staged archive",
                            )
                          : L(
                              "Zuordnung zur Archivierung vormerken",
                              "Stage this binding for archive",
                            )}
                      </Button>
                    )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {write && view.media.length === 0 && (
        <Alert kind="info">
          {L(
            "Lege im Dokumentbereich zuerst eine Konformitätserklärung an.",
            "Add a declaration of conformity in Documents first.",
          )}
        </Alert>
      )}
      {write &&
        (creating || bindingDraft ? (
          <DeclarationForm
            view={view}
            draft={draft}
            base={base}
            locale={locale}
            onClose={() => setCreating(false)}
          />
        ) : (
          view.media.length > 0 && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setCreating(true)}
              >
                {L("Nachweis zuordnen", "Bind evidence")}
              </Button>
            </div>
          )
        ))}
    </div>
  );
}
