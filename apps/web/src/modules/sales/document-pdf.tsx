"use client";

import { FormActions } from "@/platform/ui/layout-patterns";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Loading, Modal } from "@/components/ui/primitives";
import type { SalesOutput } from "../../../../../packages/schemas/src/sales-document-output";

type PdfDocument = SalesOutput["document"];
type Intent = "view" | "print";
type PdfSource = { path: string; document: PdfDocument };
type Selection = { intent: Intent; file: PdfSource };
type OutputResource = {
  path: string | null;
  response: SalesOutput | null;
  error: unknown;
  refresh: () => void;
};

export function salesDocumentPdfHref(
  path: string,
  sha256: string,
  attachment = false,
) {
  const params = new URLSearchParams({ sha256 });
  if (attachment) params.set("disposition", "attachment");
  return `/api${path}/pdf?${params}`;
}

export function useSalesDocumentPdf(output: OutputResource) {
  const [selected, setSelected] = useState<Selection | null>(null);
  const { path, response, error, refresh } = output;
  const file = path && response && !error ? { path, document: response.document } : null;
  return {
    file,
    selection: selected?.file.path === path && !error ? selected : null,
    error,
    refresh,
    open: (intent: Intent) => {
      if (file) setSelected({ file, intent });
    },
    close: () => setSelected(null),
  };
}

type Controller = ReturnType<typeof useSalesDocumentPdf>;

export function SalesDocumentPdfAction({
  pdf,
  variant = "default",
  intent = "view",
}: {
  pdf: Controller;
  variant?: "default" | "outline";
  intent?: Intent;
}) {
  const { locale } = useWorkspace();
  const de = locale === "de";
  return (
    <Button
      type="button"
      variant={variant}
      size="sm"
      className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
      data-testid={`sales-document-pdf-${intent}`}
      disabled={!pdf.file}
      onClick={() => pdf.open(intent)}
    >
      {intent === "view" ? (de ? "PDF anzeigen" : "View PDF") : (de ? "Drucken" : "Print")}
    </Button>
  );
}

type LoadedPdf = { url: string } | { error: string };

async function readVerifiedPdf(
  href: string,
  sha256: string,
  signal?: AbortSignal,
): Promise<{ blob: Blob } | { error: string }> {
  try {
    const response = await fetch(href, {
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
    if (!response.ok) {
      const problem = (await response.json()) as { error?: { code?: string } } | null;
      return { error: problem?.error?.code ?? "unavailable" };
    }
    const type = response.headers.get("content-type")?.split(";", 1)[0]?.toLowerCase();
    if (type !== "application/pdf" || response.headers.get("etag") !== `"${sha256}"`)
      return { error: "unavailable" };
    const blob = await response.blob();
    return blob.size > 0 ? { blob } : { error: "unavailable" };
  } catch {
    return { error: "unavailable" };
  }
}

export function salesDocumentPdfError(code: string | undefined, de: boolean) {
  switch (code) {
    case "SALES_DOCUMENT_OUTPUT_CHANGED":
      return de
        ? "Die Belegfassung hat sich geändert. Lade die Ausgabe erneut."
        : "The document version changed. Reload the output.";
    case "SALES_DOCUMENT_OUTPUT_CHARACTER_UNSUPPORTED":
      return de
        ? "Die Belegfassung enthält Zeichen, die der PDF-Renderer nicht darstellen kann."
        : "The document contains characters the PDF renderer cannot display.";
    case "SALES_DOCUMENT_OUTPUT_UNAVAILABLE":
      return de
        ? "Die gespeicherten Belegdaten reichen für die PDF-Ausgabe nicht aus."
        : "The stored document data is insufficient for PDF output.";
    case "SALES_DOCUMENT_OUTPUT_INTEGRITY_FAILED":
      return de
        ? "Die Integrität der archivierten PDF-Datei konnte nicht bestätigt werden."
        : "The archived PDF could not be verified.";
    case "OFFER_NOT_RELEASED":
      return de ? "Das Angebot ist noch nicht freigegeben." : "The offer has not been released.";
    default:
      return de ? "Die PDF-Datei konnte nicht geladen werden." : "The PDF could not be loaded.";
  }
}

export function SalesDocumentPdfDownload({
  file,
  refresh,
}: {
  file: PdfSource | null;
  refresh?: () => void;
}) {
  const { locale } = useWorkspace();
  const de = locale === "de";
  const label = de ? "PDF herunterladen" : "Download PDF";
  if (!file) return (
    <Button disabled type="button" variant="outline" size="sm">
      {label}
    </Button>
  );
  return <PdfDownloadLink key={`${file.path}:${file.document.sha256}`} file={file} label={label} de={de} refresh={refresh} />;
}

function PdfDownloadLink({
  file, label, de, refresh,
}: {
  file: PdfSource;
  label: string;
  de: boolean;
  refresh?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const href = salesDocumentPdfHref(file.path, file.document.sha256, true);

  async function download() {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setPending(true);
    setError(null);
    const result = await readVerifiedPdf(href, file.document.sha256, request.signal);
    if (request.signal.aborted) return;
    controller.current = null;
    setPending(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.document.filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      <Button asChild size="sm" variant="outline" className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]">
        <a
          download
          href={href}
          aria-busy={pending}
          data-testid="sales-document-pdf-download"
          onClick={(event) => {
            event.preventDefault();
            void download();
          }}
        >
          {label}
        </a>
      </Button>
      {error && (
        <Alert kind="error">
          <p>{salesDocumentPdfError(error, de)}</p>
          {refresh && (
            <Button type="button" size="sm" variant="outline" onClick={refresh}>
              {de ? "Ausgabe neu laden" : "Reload output"}
            </Button>
          )}
        </Alert>
      )}
    </>
  );
}

export function SalesDocumentPdfViewer({ pdf }: { pdf: Controller }) {
  const selection = pdf.selection;
  return selection
    ? createPortal(
        <PdfViewer
          key={`${selection.file.path}:${selection.file.document.sha256}:${selection.intent}`}
          selection={selection}
          close={pdf.close}
          reload={() => {
            pdf.close();
            pdf.refresh();
          }}
        />,
        document.body,
      )
    : null;
}

function PdfViewer({
  selection,
  close,
  reload,
}: {
  selection: Selection;
  close: () => void;
  reload: () => void;
}) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const { file, intent } = selection;
  const { document } = file;
  const [loaded, setLoaded] = useState<LoadedPdf | null>(null);
  const href = salesDocumentPdfHref(file.path, document.sha256);
  const print = intent === "print";
  const embedded = loaded !== null && navigator.pdfViewerEnabled === true;

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    async function read() {
      const result = await readVerifiedPdf(href, document.sha256, controller.signal);
      if (controller.signal.aborted) return;
      if ("error" in result) {
        setLoaded(result);
        return;
      }
      objectUrl = URL.createObjectURL(result.blob);
      setLoaded({ url: objectUrl });
    }
    void read();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [href, document.sha256]);

  return (
    <Modal title={print ? L("PDF drucken", "Print PDF") : L("PDF-Vorschau", "PDF preview")} wide onClose={close}>
      <div className="work-stack min-w-0" data-testid="sales-document-pdf-dialog">
        <dl className="grid gap-ods-12 text-ods-label orbit-shipment-parcel-wide:grid-cols-3">
          <div className="min-w-0">
            <dt>{L("Belegfassung", "Document version")}</dt>
            <dd className="[overflow-wrap:anywhere]">
              {document.reference}
              {document.revision !== null && ` · ${L("Fassung", "Revision")} ${document.revision}`}
            </dd>
          </div>
          <div>
            <dt>{L("Belegsprache", "Document language")}</dt>
            <dd>{document.language}</dd>
          </div>
          {document.documentDate && (
            <div>
              <dt>{L("Belegdatum", "Document date")}</dt>
              <dd><time dateTime={document.documentDate}>{document.documentDate}</time></dd>
            </div>
          )}
        </dl>
        {loaded && "error" in loaded ? (
          <Alert kind="error">
            <p>{salesDocumentPdfError(loaded.error, locale === "de")}</p>
            <Button type="button" size="sm" variant="outline" onClick={reload}>
              {L("Ausgabe neu laden", "Reload output")}
            </Button>
          </Alert>
        ) : !loaded ? (
          <Loading label={L("PDF-Datei wird geladen …", "Loading PDF…")} />
        ) : (
          <>
            {embedded && (
              <iframe
                src={loaded.url}
                className="h-[50vh] min-h-40 w-full rounded-ods-control border"
                title={L("Beleg-PDF", "Document PDF")}
                data-testid="sales-document-pdf-frame"
              />
            )}
            {print ? (
              <p>{embedded
                ? L(
                    "Öffne die PDF-Datei und wähle im PDF-Viewer Drucken. Drucker, Papier und Anzahl legst du im Druckdialog fest.",
                    "Open the PDF and select Print in the PDF viewer. Choose the printer, paper and number of copies in the print dialog.",
                  )
                : L(
                    "Öffne die heruntergeladene PDF-Datei im PDF-Viewer, um sie zu drucken.",
                    "Open the downloaded PDF in your PDF viewer to print.",
                  )}</p>
            ) : !embedded && (
              <p>{L(
                "Dieser Browser unterstützt keine eingebettete PDF-Vorschau.",
                "This browser does not support embedded PDF preview.",
              )}</p>
            )}
            <FormActions>
              <Button asChild size="sm" variant={print ? "default" : "outline"}>
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {print ? L("Im PDF-Viewer drucken", "Print in PDF viewer") : L("PDF in neuem Tab öffnen", "Open PDF in new tab")}
                </a>
              </Button>
              {(!print || !embedded) && <SalesDocumentPdfDownload file={file} refresh={reload} />}
            </FormActions>
          </>
        )}
      </div>
    </Modal>
  );
}
