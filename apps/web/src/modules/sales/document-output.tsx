"use client";

import { FormActions } from "@/platform/ui/layout-patterns";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
  Textarea,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { ApiError, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  SalesOutput,
  SalesOutputKind,
  SalesOutputSend,
  SalesOutputSendPreview,
  SalesOutputSendPreviewInput,
} from "../../../../../packages/schemas/src/sales-document-output";
import { financePath } from "./api";
import { DispatchHistory } from "./document-email-history";
import {
  SalesDocumentPdfAction,
  SalesDocumentPdfDownload,
  SalesDocumentPdfViewer,
  salesDocumentPdfError,
  salesDocumentPdfHref,
  type useSalesDocumentPdf,
} from "./document-pdf";

export { SalesDocumentPdfAction, useSalesDocumentPdf } from "./document-pdf";

type DocumentOutput = SalesOutput["document"];

export function useSalesDocumentOutput(kind: SalesOutputKind, id?: string) {
  const { project, revision } = useWorkspace();
  const path = id
    ? `${financePath(project.id)}/sales/output/${kind}/${encodeURIComponent(id)}`
    : null;
  const resource = useResource<SalesOutput>(path);
  const { refresh } = resource;
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (revision === lastRevision.current) return;
    lastRevision.current = revision;
    refresh();
  }, [revision, refresh]);
  return {
    path,
    response:
      resource.path === path && !resource.loading ? resource.data : null,
    error: resource.errorPath === path ? resource.error : null,
    refresh: resource.refresh,
  };
}

type OutputResource = ReturnType<typeof useSalesDocumentOutput>;

const localize = (locale: Locale) => (de: string, en: string) =>
  locale === "de" ? de : en;

export function SalesDocumentDispatchStatus({
  output,
}: {
  output: OutputResource;
}) {
  const { locale } = useWorkspace();
  const heading = useId();
  if (!output.path) return null;
  return (
    <section
      aria-labelledby={heading}
      className="work-stack min-w-0"
      data-testid="sales-document-dispatch-status"
    >
      <h3 id={heading} className="[font-weight:var(--ods-weight-semibold)]">
        {locale === "de" ? "E-Mail-Versandstatus" : "Email dispatch status"}
      </h3>
      {output.response ? (
        <DispatchHistory sends={output.response.sends} />
      ) : output.error ? (
        <p>
          {locale === "de"
            ? "Belegausgabe ist nicht verfügbar."
            : "Document output is unavailable."}
        </p>
      ) : (
        <Loading
          label={
            locale === "de"
              ? "Versandstatus wird geladen …"
              : "Loading dispatch status…"
          }
        />
      )}
    </section>
  );
}

function DocumentDetails({
  document,
  locale,
  pdfHref,
}: {
  document: DocumentOutput;
  locale: Locale;
  pdfHref: string;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  return (
    <dl
      className="record-detail min-w-0"
      data-testid="sales-document-output-preview"
    >
      <div>
        <dt>{L("Belegfassung", "Document version")}</dt>
        <dd className="[overflow-wrap:anywhere]">
          {document.reference}
          {document.revision !== null &&
            ` · ${L("Fassung", "Revision")} ${document.revision}`}
        </dd>
      </div>
      <div>
        <dt>{L("Empfänger im Beleg", "Recipient in document")}</dt>
        <dd className="[overflow-wrap:anywhere]">{document.recipient}</dd>
      </div>
      <div>
        <dt>{L("Belegsprache", "Document language")}</dt>
        <dd>{document.language}</dd>
      </div>
      <div>
        <dt>{L("Anhang", "Attachment")}</dt>
        <dd className="[overflow-wrap:anywhere]">
          <span>{document.filename}</span>
          {" · "}
          <a
            className="text-link"
            href={pdfHref}
            target="_blank"
            rel="noopener"
          >
            {L("PDF-Vorschau öffnen", "Open PDF preview")}
          </a>
        </dd>
      </div>
      <div>
        <dt>SHA-256</dt>
        <dd className="[overflow-wrap:anywhere]">{document.sha256}</dd>
      </div>
    </dl>
  );
}

type EmailDraft = Omit<SalesOutputSendPreviewInput, "sha256">;
const emptyDraft: EmailDraft = {
  senderId: "",
  recipient: "",
  subject: "",
  text: "",
  sendAgain: false,
};

function pendingDispatch(storageKey: string) {
  try {
    return sessionStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function persistDispatch(storageKey: string, key: string | null) {
  try {
    if (key) sessionStorage.setItem(storageKey, key);
    else sessionStorage.removeItem(storageKey);
  } catch {
    // The pending request can still be checked in this dialog.
  }
}

function unavailableReason(
  code: string | undefined,
  L: ReturnType<typeof localize>,
) {
  switch (code) {
    case "EMAIL_NOT_ENABLED":
      return L(
        "E-Mail ist für dieses Projekt nicht verfügbar.",
        "Email is unavailable for this project.",
      );
    case "EMAIL_NOT_CONNECTED":
      return L(
        "Für den Versand fehlt ein berechtigtes, verbundenes Postfach.",
        "Connect an authorized mailbox to send email.",
      );
    case "FORBIDDEN":
      return L(
        "Du hast keine Berechtigung für den E-Mail-Versand.",
        "You do not have permission to send email.",
      );
    default:
      return L(
        "E-Mail-Versand ist hier nicht verfügbar.",
        "Email dispatch is unavailable here.",
      );
  }
}

function dispatchError(error: unknown, L: ReturnType<typeof localize>) {
  const code = error instanceof ApiError ? error.code : undefined;
  switch (code) {
    case "SALES_OUTPUT_CHANGED":
    case "SALES_DISPATCH_REVIEW_CHANGED":
    case "SALES_DISPATCH_REVIEW_REQUIRED":
      return L(
        "Die Versanddaten oder der Beleg haben sich geändert. Prüfe die E-Mail erneut.",
        "The email or document changed. Review the email again.",
      );
    case "SALES_DISPATCH_REQUEST_CONFLICT":
      return L(
        "Dieser Auftrag gehört zu anderen Versanddaten. Prüfe den E-Mail-Versandverlauf.",
        "This request belongs to different email details. Check the email dispatch history.",
      );
    case "SALES_DISPATCH_ALREADY_ACTIVE":
      return L(
        "Für diesen Empfänger läuft bereits ein E-Mail-Auftrag. Prüfe den E-Mail-Versandverlauf.",
        "There is already an email request for this recipient. Check the email dispatch history.",
      );
    case "SALES_DISPATCH_RESEND_UNAVAILABLE":
      return L(
        "Ein erneuter Versand ist für diesen Status nicht verfügbar.",
        "Sending again is unavailable for this status.",
      );
    case "EMAIL_SENDER_UNAVAILABLE":
      return L(
        "Dieses Absenderpostfach ist nicht mehr berechtigt. Wähle ein verfügbares Postfach.",
        "This sender is no longer authorized. Select an available mailbox.",
      );
    case "EMAIL_NOT_CONNECTED":
      return unavailableReason(code, L);
    default:
      return L(
        "Der Auftrag konnte nicht abgeschlossen werden. Prüfe die Eingaben und den E-Mail-Versandverlauf.",
        "The request could not be completed. Check the email details and dispatch history.",
      );
  }
}

type OutputActionsProps = {
  output: OutputResource;
  write: boolean;
  pdf: ReturnType<typeof useSalesDocumentPdf>;
  viewInMenu?: boolean;
};

export function SalesDocumentOutputActions(props: OutputActionsProps) {
  const { identity } = useWorkspace();
  return (
    <ScopedOutputActions
      key={`${identity.user.id}:${props.output.path}`}
      {...props}
    />
  );
}

function ScopedOutputActions({
  output,
  write,
  pdf,
  viewInMenu = true,
}: OutputActionsProps) {
  const { locale, identity, isOwner } = useWorkspace();
  const { connectionsHref } = useShell();
  const labelId = useId();
  const [dialog, setDialog] = useState<"compose" | "history" | null>(null);
  const [draft, setDraft] = useState<EmailDraft>(emptyDraft);
  const [original, setOriginal] = useState<EmailDraft>(emptyDraft);
  const [approval, setApproval] = useState<SalesOutputSendPreview | null>(null);
  const [working, setWorking] = useState(false);
  const lock = useRef(false);
  const [discardPrompt, setDiscardPrompt] = useState(false);
  const [unresolved, setUnresolved] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SalesOutputSend | null>(null);
  const L = localize(locale);
  if (!output.path) return null;
  const { path, response, error, refresh } = output;
  const storageKey = `orbit:sales-dispatch:${identity.user.id}:${path}`;
  const composer = response?.composer;
  const document = error
    ? undefined
    : (approval?.document ?? response?.document);
  const canSend = write && response?.canSend === true && Boolean(composer);
  const sends = response?.sends ?? [];
  const displaySends =
    outcome && !error && !sends.some(({ id }) => id === outcome.id)
      ? [outcome, ...sends]
      : sends;
  const pdfHref = document ? salesDocumentPdfHref(path, document.sha256) : null;
  const allowEdit = canSend && (!unresolved || checked);
  const reviewVisible = Boolean(approval && allowEdit);
  const repeat = sends.some(
    (send) =>
      (send.status === "sent" || send.status === "test") &&
      send.recipient.toLowerCase() === draft.recipient.trim().toLowerCase(),
  );
  const composerTitle = L("Per E-Mail senden", "Send by email");
  const historyTitle = L("E-Mail-Versandverlauf", "Email dispatch history");

  function openCompose(checkCompleted = false) {
    const next = {
      recipient: composer?.recipient ?? "",
      subject: composer?.subject ?? "",
      text: composer?.text ?? "",
      senderId: composer?.senders[0]?.id ?? "",
      sendAgain: false,
    };
    setOriginal(next);
    setDraft(next);
    setApproval(null);
    setFailure(null);
    setDiscardPrompt(false);
    setUnresolved(pendingDispatch(storageKey) ?? unresolved);
    setChecked(checkCompleted);
    setDialog("compose");
  }

  function openHistory() {
    setFailure(null);
    setUnresolved(pendingDispatch(storageKey) ?? unresolved);
    setChecked(false);
    setDialog("history");
  }

  function closeCompose() {
    if (lock.current) return;
    if (!unresolved && JSON.stringify(original) !== JSON.stringify(draft)) {
      setDiscardPrompt(true);
      return;
    }
    setDialog(null);
  }

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    setFailure(null);
    try {
      await action();
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowEdit || !document || approval) return;
    const input = {
      ...draft,
      recipient: draft.recipient.trim(),
      sha256: document.sha256,
    };
    await run(async () => {
      try {
        setApproval(
          await post<SalesOutputSendPreview>(`${path}/sends/preview`, input),
        );
      } catch (issue) {
        setFailure(dispatchError(issue, L));
        refresh();
      }
    });
  }

  function recordOutcome(result: SalesOutputSend, key?: string) {
    setOutcome(result);
    if (key) {
      persistDispatch(storageKey, null);
      setUnresolved(null);
      setApproval(null);
      setChecked(false);
      setDialog("history");
    }
    refresh();
  }

  async function send() {
    if (
      !approval ||
      !allowEdit ||
      approval.document.sha256 !== response?.document.sha256
    )
      return;
    const key = unresolved ?? crypto.randomUUID();
    await run(async () => {
      persistDispatch(storageKey, key);
      try {
        const result = await post<SalesOutputSend>(`${path}/sends`, {
          idempotencyKey: key,
          confirmed: true,
          sha256: approval.document.sha256,
          senderId: approval.sender.id,
          recipient: approval.recipient,
          subject: approval.subject,
          text: approval.text,
          approvalHash: approval.approvalHash,
          ...(approval.sendAgain && { sendAgain: true }),
        });
        recordOutcome(result, key);
      } catch (issue) {
        if (
          !(issue instanceof ApiError) ||
          issue.status >= 500 ||
          issue.status === 408
        ) {
          setUnresolved(key);
          setChecked(false);
          return;
        }
        // Keep a checked request's key until its outcome becomes known. A rejected
        // new request cannot have enqueued email inside the server transaction.
        if (!unresolved) persistDispatch(storageKey, null);
        setFailure(dispatchError(issue, L));
        setApproval(null);
        refresh();
      }
    });
  }

  async function reconcile(id: string, pending = false) {
    await run(async () => {
      try {
        const result = await post<SalesOutputSend>(
          `${path}/sends/${encodeURIComponent(id)}/reconcile`,
          {},
        );
        recordOutcome(result, pending ? id : undefined);
      } catch (issue) {
        if (pending && issue instanceof ApiError && issue.status === 404) {
          setChecked(true);
        } else {
          setFailure(dispatchError(issue, L));
        }
      }
    });
  }

  function change<K extends keyof EmailDraft>(name: K, value: EmailDraft[K]) {
    setDraft((current) => ({ ...current, [name]: value }));
    setApproval(null);
  }

  return (
    <>
      {viewInMenu && <SalesDocumentPdfAction pdf={pdf} variant="outline" />}
      <SalesDocumentPdfDownload file={pdf.file} refresh={refresh} />
      <SalesDocumentPdfAction pdf={pdf} intent="print" variant="outline" />
      {error && (
        <p role="status" className="text-ods-label text-ods-muted-text">
          {salesDocumentPdfError(
            error instanceof ApiError ? error.code : undefined,
            locale === "de",
          )}
        </p>
      )}
      <SalesDocumentPdfViewer pdf={pdf} />
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="sales-document-output"
        disabled={!response && !error}
        onClick={() => openCompose()}
      >
        {composerTitle}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="sales-document-history-open"
        onClick={openHistory}
      >
        {historyTitle}
      </Button>
      {dialog === "compose" && (
        <Modal title={composerTitle} wide onClose={closeCompose}>
          <div className="work-stack min-w-0">
            {document && pdfHref ? (
              reviewVisible ? null : (
                <DocumentDetails
                  document={document}
                  locale={locale}
                  pdfHref={pdfHref}
                />
              )
            ) : error ? (
              <Alert kind="error">
                {salesDocumentPdfError(
                  error instanceof ApiError ? error.code : undefined,
                  locale === "de",
                )}
              </Alert>
            ) : (
              <Loading label={L("Beleg wird geladen …", "Loading document…")} />
            )}
            {failure && <Alert kind="error">{failure}</Alert>}
            {working && (
              <Loading
                label={L(
                  "E-Mail-Auftrag wird geprüft …",
                  "Checking the email request…",
                )}
              />
            )}
            {discardPrompt && (
              <Alert kind="warning">
                <p>
                  {L(
                    "Bearbeitete E-Mail verwerfen?",
                    "Discard the edited email?",
                  )}
                </p>
                <FormActions>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDiscardPrompt(false)}
                  >
                    {L("Weiter bearbeiten", "Keep editing")}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => setDialog(null)}
                  >
                    {L("Verwerfen", "Discard")}
                  </Button>
                </FormActions>
              </Alert>
            )}
            {unresolved && !checked && (
              <Alert kind="warning">
                <p>
                  {L(
                    "Die Antwort auf den E-Mail-Auftrag fehlt. Gleiche zuerst den Status ab.",
                    "The email request response is missing. Check its status first.",
                  )}
                </p>
                <Button
                  type="button"
                  disabled={working || !write}
                  data-testid="sales-document-send-check"
                  onClick={() => void reconcile(unresolved, true)}
                >
                  {L("E-Mail-Versandstatus abgleichen", "Check email status")}
                </Button>
              </Alert>
            )}
            {unresolved && checked && (
              <Alert kind="warning">
                {L(
                  "Es wurde kein Versandbeleg gefunden. Ein bestätigter erneuter Versuch verwendet dieselbe Auftragskennung.",
                  "No dispatch receipt was found. A confirmed retry uses the same request ID.",
                )}
              </Alert>
            )}
            {!canSend && response && (
              <Alert>
                <p>{unavailableReason(composer?.unavailableReason, L)}</p>
                {isOwner &&
                  identity.connections &&
                  composer?.unavailableReason === "EMAIL_NOT_CONNECTED" && (
                    <a className="text-link" href={connectionsHref()}>
                      {L("Verbindungen verwalten", "Manage connections")}
                    </a>
                  )}
              </Alert>
            )}
            {approval && allowEdit ? (
              <section
                className="work-stack min-w-0"
                data-testid="sales-document-email-review"
                aria-label={L("E-Mail prüfen", "Review email")}
              >
                <DocumentDetails
                  document={approval.document}
                  locale={locale}
                  pdfHref={salesDocumentPdfHref(path, approval.document.sha256)}
                />
                <dl className="record-detail min-w-0">
                  {[
                    [L("Absender", "Sender"), approval.sender.address],
                    [
                      L("E-Mail-Empfänger", "Email recipient"),
                      approval.recipient,
                    ],
                    [L("Betreff", "Subject"), approval.subject],
                    [L("Nachricht", "Message"), approval.text],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
                {response?.document.sha256 &&
                  response.document.sha256 !== approval.document.sha256 && (
                    <Alert kind="warning">
                      {L(
                        "Die Belegfassung hat sich geändert. Prüfe die E-Mail erneut.",
                        "The document version changed. Review the email again.",
                      )}
                    </Alert>
                  )}
                {approval.sendAgain && (
                  <Alert kind="warning">
                    {L(
                      "Damit sendest du eine weitere E-Mail mit diesem Beleg.",
                      "This sends another email with the same document.",
                    )}
                  </Alert>
                )}
                <FormActions>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={working}
                    onClick={() => setApproval(null)}
                  >
                    {L("E-Mail bearbeiten", "Edit email")}
                  </Button>
                  <Button
                    type="button"
                    data-testid="sales-document-send-confirm"
                    disabled={
                      working ||
                      approval.document.sha256 !== response?.document.sha256
                    }
                    onClick={() => void send()}
                  >
                    {unresolved
                      ? L(
                          "Geprüften Auftrag erneut anfragen",
                          "Retry checked request",
                        )
                      : L("E-Mail jetzt senden", "Send email now")}
                  </Button>
                </FormActions>
              </section>
            ) : (
              allowEdit &&
              composer && (
                <form
                  className="work-stack min-w-0"
                  onSubmit={(event) => void prepare(event)}
                  aria-label={L("E-Mail vorbereiten", "Prepare email")}
                >
                  <Field>
                    <FieldLabel htmlFor={`${labelId}-sender`}>
                      {L("Absender", "Sender")}
                    </FieldLabel>
                    <Select
                      density="compact"
                      id={`${labelId}-sender`}
                      required
                      value={draft.senderId}
                      disabled={working}
                      onChange={(event) =>
                        change("senderId", event.target.value)
                      }
                    >
                      <option value="">
                        {L("Postfach auswählen", "Select mailbox")}
                      </option>
                      {composer.senders.map((sender) => (
                        <option key={sender.id} value={sender.id}>
                          {sender.label
                            ? `${sender.label} · ${sender.address}`
                            : sender.address}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${labelId}-recipient`}>
                      {L("E-Mail-Empfänger", "Email recipient")}
                    </FieldLabel>
                    <Input
                      id={`${labelId}-recipient`}
                      type="email"
                      autoComplete="off"
                      required
                      maxLength={320}
                      disabled={working}
                      value={draft.recipient}
                      onChange={(event) => {
                        change("recipient", event.target.value);
                        change("sendAgain", false);
                      }}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${labelId}-subject`}>
                      {L("Betreff", "Subject")}
                    </FieldLabel>
                    <Input
                      id={`${labelId}-subject`}
                      required
                      maxLength={200}
                      disabled={working}
                      value={draft.subject}
                      onChange={(event) =>
                        change("subject", event.target.value)
                      }
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${labelId}-text`}>
                      {L("Nachricht", "Message")}
                    </FieldLabel>
                    <Textarea
                      id={`${labelId}-text`}
                      rows={6}
                      required
                      maxLength={100_000}
                      disabled={working}
                      value={draft.text}
                      onChange={(event) => change("text", event.target.value)}
                    />
                  </Field>
                  {repeat && (
                    <label className="flex items-start gap-ods-8">
                      <input
                        type="checkbox"
                        checked={draft.sendAgain ?? false}
                        disabled={working}
                        onChange={(event) =>
                          change("sendAgain", event.target.checked)
                        }
                      />
                      {L(
                        "An diesen Empfänger wurde bereits gesendet. Bewusst erneut senden.",
                        "A previous email to this recipient was handed off or tested. Send again intentionally.",
                      )}
                    </label>
                  )}
                  <FormActions>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={working}
                      onClick={closeCompose}
                    >
                      {L("Abbrechen", "Cancel")}
                    </Button>
                    <Button type="submit" disabled={working}>
                      {L("E-Mail prüfen", "Review email")}
                    </Button>
                  </FormActions>
                </form>
              )
            )}
          </div>
        </Modal>
      )}
      {dialog === "history" && (
        <Modal
          title={historyTitle}
          wide
          onClose={() => !lock.current && setDialog(null)}
        >
          <div className="work-stack min-w-0">
            {failure && <Alert kind="error">{failure}</Alert>}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={working}
              onClick={refresh}
            >
              {L("Status aktualisieren", "Refresh status")}
            </Button>
            {unresolved && (
              <Alert kind="warning">
                <p>
                  {checked
                    ? L(
                        "Es wurde kein Versandbeleg gefunden. Öffne den E-Mail-Dialog, um den Auftrag zu prüfen.",
                        "No dispatch receipt was found. Open the email dialog to review the request.",
                      )
                    : L(
                        "Der Ausgang eines E-Mail-Auftrags ist unklar.",
                        "An email request has an unknown outcome.",
                      )}
                </p>
                {checked ? (
                  <Button type="button" onClick={() => openCompose(true)}>
                    {composerTitle}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    disabled={working || !write}
                    onClick={() => void reconcile(unresolved, true)}
                  >
                    {L("E-Mail-Versandstatus abgleichen", "Check email status")}
                  </Button>
                )}
              </Alert>
            )}
            {response || (outcome && !error) ? (
              <DispatchHistory
                sends={displaySends}
                pending={working}
                onReconcile={write ? (id) => void reconcile(id) : undefined}
              />
            ) : error ? (
              <Alert kind="error">
                {L(
                  "Der E-Mail-Versandverlauf konnte nicht geladen werden.",
                  "Email dispatch history could not be loaded.",
                )}
              </Alert>
            ) : (
              <Loading
                label={L(
                  "E-Mail-Versandverlauf wird geladen …",
                  "Loading email dispatch history…",
                )}
              />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
