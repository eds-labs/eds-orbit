"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  SalesOutput,
  SalesOutputKind,
  SalesOutputSend,
} from "../../../../../packages/schemas/src/sales-document-output";
import { financePath } from "./api";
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
type DispatchStatus = SalesOutputSend["status"];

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

const statusLabels = {
  planned: ["Geplant", "Planned", "blue"],
  sent: ["Gesendet", "Sent", "success"],
  failed: ["Fehlgeschlagen", "Failed", "danger"],
  unknown: ["Übertragung unklar", "Delivery unknown", "warning"],
  test: ["Lokaler Testbeleg", "Local test receipt", "neutral"],
} as const;

function DispatchHistory({
  sends,
  onReconcile,
  pending,
}: {
  sends: SalesOutputSend[];
  onReconcile?: (sendId: string) => void;
  pending?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone,
  });
  return sends.length ? (
    <ul className="work-stack m-0 list-none p-0">
      {sends.map((send) => {
        const [de, en, tone] = statusLabels[send.status];
        return (
          <li
            key={send.id}
            data-testid={`sales-document-send-${send.status}`}
            className="min-w-0 rounded-lg border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge tone={tone}>{locale === "de" ? de : en}</Badge>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {send.recipient}
              </span>
              <time dateTime={send.createdAt}>
                {date.format(new Date(send.createdAt))}
              </time>
            </div>
            {(send.messageId || send.resultRef || send.reconciledAt) && (
              <dl className="record-detail min-w-0">
                {(send.messageId || send.resultRef) && (
                  <div>
                    <dt>
                      {locale === "de"
                        ? "Versandreferenz"
                        : "Dispatch reference"}
                    </dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {send.messageId ?? send.resultRef}
                    </dd>
                  </div>
                )}
                {send.reconciledAt && (
                  <div>
                    <dt>
                      {locale === "de" ? "Zuletzt abgeglichen" : "Last checked"}
                    </dt>
                    <dd>
                      <time dateTime={send.reconciledAt}>
                        {date.format(new Date(send.reconciledAt))}
                      </time>
                    </dd>
                  </div>
                )}
              </dl>
            )}
            {send.status === "unknown" && (
              <p>
                {locale === "de"
                  ? "Der Versand bleibt gesperrt, bis der Ausgang geklärt ist."
                  : "Dispatch remains blocked until the outcome is known."}
              </p>
            )}
            {onReconcile &&
              (send.status === "unknown" ||
                send.status === "planned" ||
                send.status === "failed") && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  className="min-h-11 sm:min-h-9"
                  onClick={() => onReconcile(send.id)}
                >
                  {locale === "de"
                    ? "Versandstatus abgleichen"
                    : "Check delivery status"}
                </Button>
              )}
          </li>
        );
      })}
    </ul>
  ) : (
    <p>
      {locale === "de"
        ? "Für diesen Beleg gibt es noch keinen Versand."
        : "This document has no dispatch history yet."}
    </p>
  );
}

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
      <h3 id={heading} className="font-semibold">
        {locale === "de" ? "Versandstatus" : "Dispatch status"}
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
  reviewedEmail,
}: {
  document: DocumentOutput;
  locale: Locale;
  pdfHref: string;
  reviewedEmail?: string;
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
      {reviewedEmail && (
        <div>
          <dt>{L("E-Mail-Empfänger", "Email recipient")}</dt>
          <dd className="[overflow-wrap:anywhere]">{reviewedEmail}</dd>
        </div>
      )}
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
    </dl>
  );
}

type ReviewedSend = {
  state: "review" | "check" | "retry";
  document: DocumentOutput;
  idempotencyKey: string;
  recipient: string;
};

export function SalesDocumentOutputActions({
  output,
  write,
  pdf,
  viewInMenu = true,
}: {
  output: OutputResource;
  write: boolean;
  pdf: ReturnType<typeof useSalesDocumentPdf>;
  viewInMenu?: boolean;
}) {
  const { locale } = useWorkspace();
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [review, setReview] = useState<ReviewedSend | null>(null);
  const [working, setWorking] = useState(false);
  const lock = useRef(false);
  const [failure, setFailure] = useState(false);
  const [outcome, setOutcome] = useState<SalesOutputSend | null>(null);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  if (!output.path) return null;
  const { path, response, error, refresh } = output;
  const document = error ? undefined : (review?.document ?? response?.document);
  const canSend = write && response?.canSend === true;
  const pdfHref = document ? salesDocumentPdfHref(path, document.sha256) : null;
  const sends = response?.sends ?? [];
  const displaySends =
    outcome && !error && !sends.some(({ id }) => id === outcome.id)
      ? [outcome, ...sends]
      : sends;
  const title = L("Belegausgabe und Versand", "Document output and dispatch");

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!document || !canSend || lock.current || review) return;
    setFailure(false);
    setReview({
      state: "review",
      document,
      idempotencyKey: crypto.randomUUID(),
      recipient: recipient.trim(),
    });
  }

  async function send() {
    if (!review || !canSend || lock.current || review.state === "check") return;
    lock.current = true;
    setWorking(true);
    setFailure(false);
    try {
      const result = await post<SalesOutputSend>(`${path}/sends`, {
        idempotencyKey: review.idempotencyKey,
        recipient: review.recipient,
        sha256: review.document.sha256,
        confirmed: true,
      });
      setOutcome(result);
      setReview(null);
      setRecipient("");
      refresh();
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        error.status >= 500 ||
        error.status === 408
      ) {
        setReview({ ...review, state: "check" });
      } else {
        setFailure(true);
        setReview(null);
        refresh();
      }
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }

  async function reconcile(sendId: string, awaitingResponse?: ReviewedSend) {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    setFailure(false);
    try {
      const result = await post<SalesOutputSend>(
        `${path}/sends/${encodeURIComponent(sendId)}/reconcile`,
        {},
      );
      setOutcome(result);
      if (awaitingResponse) {
        setReview(null);
        setRecipient("");
      }
      refresh();
    } catch (error) {
      if (
        awaitingResponse &&
        error instanceof ApiError &&
        error.status === 404
      ) {
        setReview({ ...awaitingResponse, state: "retry" });
      } else {
        setFailure(true);
      }
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }

  return (
    <>
      {viewInMenu && <SalesDocumentPdfAction pdf={pdf} variant="outline" />}
      <SalesDocumentPdfDownload file={pdf.file} refresh={refresh} />
      <SalesDocumentPdfAction pdf={pdf} intent="print" variant="outline" />
      {error && (
        <p role="status" className="text-sm text-muted-foreground">
          {salesDocumentPdfError(error instanceof ApiError ? error.code : undefined, locale === "de")}
        </p>
      )}
      <SalesDocumentPdfViewer pdf={pdf} />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 sm:min-h-9"
        data-testid="sales-document-output"
        onClick={() => setOpen(true)}
      >
        {title}
      </Button>
      {open && (
        <Modal title={title} onClose={() => !lock.current && setOpen(false)}>
          <div className="work-stack min-w-0">
            {document && pdfHref ? (
              <DocumentDetails
                document={document}
                locale={locale}
                pdfHref={pdfHref}
                reviewedEmail={review?.recipient}
              />
            ) : error ? (
              <Alert kind="error">
                {salesDocumentPdfError(error instanceof ApiError ? error.code : undefined, locale === "de")}
              </Alert>
            ) : (
              <Loading label={L("Beleg wird geladen …", "Loading document…")} />
            )}
            {failure && (
              <Alert kind="error">
                {L(
                  "Die Aktion konnte nicht abgeschlossen werden. Bitte prüfe den Versandstatus.",
                  "The action could not be completed. Check the dispatch status.",
                )}
              </Alert>
            )}
            {review && !error ? (
              <div className="work-stack min-w-0">
                {review.state === "check" ? (
                  <>
                    <Alert kind="warning">
                      {L(
                        "Die Antwort auf den Versandauftrag fehlt. Gleiche zuerst den Status ab.",
                        "The dispatch response is missing. Check its status first.",
                      )}
                    </Alert>
                    <Button
                      type="button"
                      disabled={working || !write}
                      data-testid="sales-document-send-check"
                      onClick={() =>
                        void reconcile(review.idempotencyKey, review)
                      }
                    >
                      {L("Versandstatus abgleichen", "Check delivery status")}
                    </Button>
                  </>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {review.state === "review" && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={working}
                        onClick={() => setReview(null)}
                      >
                        {L("Empfänger ändern", "Change recipient")}
                      </Button>
                    )}
                    <Button
                      type="button"
                      data-testid="sales-document-send-confirm"
                      disabled={working || !canSend}
                      onClick={() => void send()}
                    >
                      {review.state === "retry"
                        ? L(
                            "Geprüften Auftrag erneut anfragen",
                            "Retry checked request",
                          )
                        : L("Versand bestätigen", "Confirm dispatch")}
                    </Button>
                  </div>
                )}
              </div>
            ) : canSend && document ? (
              <form
                className="work-stack min-w-0"
                onSubmit={prepare}
                aria-label={L("Versand vorbereiten", "Prepare dispatch")}
              >
                <Field>
                  <FieldLabel htmlFor={labelId}>
                    {L("E-Mail-Empfänger", "Email recipient")}
                  </FieldLabel>
                  <Input
                    id={labelId}
                    type="email"
                    autoComplete="off"
                    required
                    maxLength={320}
                    value={recipient}
                    onChange={(event) => setRecipient(event.target.value)}
                  />
                </Field>
                <div>
                  <Button type="submit">
                    {L("Versand prüfen", "Review dispatch")}
                  </Button>
                </div>
              </form>
            ) : (
              response && (
                <p>
                  {L(
                    "Versand ist hier nicht verfügbar.",
                    "Dispatch is unavailable here.",
                  )}
                </p>
              )
            )}
            <section
              className="work-stack min-w-0"
              aria-label={L("Versandverlauf", "Dispatch history")}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">
                  {L("Versandverlauf", "Dispatch history")}
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={working}
                  onClick={refresh}
                >
                  {L("Status aktualisieren", "Refresh status")}
                </Button>
              </div>
              <DispatchHistory
                sends={displaySends}
                pending={working}
                onReconcile={write ? (id) => void reconcile(id) : undefined}
              />
            </section>
          </div>
        </Modal>
      )}
    </>
  );
}
