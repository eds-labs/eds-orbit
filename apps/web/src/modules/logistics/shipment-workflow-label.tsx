"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Loading, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";

export function shipmentWorkflowLabelHref(
  shippingBase: string,
  shipmentId: string,
  labelFileId: string,
) {
  return `/api${shippingBase}/${shipmentId}/label?${new URLSearchParams({ labelFileId })}`;
}

export function ShipmentWorkflowLabelDialog({
  href,
  print,
  close,
}: {
  href: string;
  print: boolean;
  close: () => void;
}) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [pdf, setPdf] = useState<{ url: string } | { error: true }>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      try {
        const response = await fetch(href, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/pdf" },
        });
        if (
          !response.ok ||
          response.headers.get("content-type")?.split(";")[0] !==
            "application/pdf"
        ) {
          throw new Error("LABEL_UNAVAILABLE");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPdf({ url });
      } catch {
        if (!controller.signal.aborted) setPdf({ error: true });
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [href]);

  const embedded =
    typeof navigator !== "undefined" && navigator.pdfViewerEnabled;
  return (
    <Modal
      title={
        print
          ? L("Versandetikett drucken", "Print shipping label")
          : L("Versandetikett anzeigen", "View shipping label")
      }
      closeLabel={L("Vorschau schließen", "Close preview")}
      wide
      onClose={close}
    >
      <div className="work-stack min-w-0">
        {!pdf ? (
          <Loading label={L("Etikett wird geladen …", "Loading label…")} />
        ) : "error" in pdf ? (
          <Alert kind="error">
            {L(
              "Das Etikett ist nicht mehr verfügbar. Lade den Versandstatus neu.",
              "This label is no longer available. Refresh the shipping status.",
            )}
          </Alert>
        ) : (
          <>
            {embedded && (
              <iframe
                src={pdf.url}
                className="h-[50vh] min-h-[var(--ods-size-shipping-label-preview-minimum)] w-full rounded-ods-control border"
                title={L("Versandetikett als PDF", "Shipping label PDF")}
              />
            )}
            {print && (
              <p>
                {embedded
                  ? L(
                      "Wähle Drucken im PDF-Viewer.",
                      "Select Print in the PDF viewer.",
                    )
                  : L(
                      "Lade das Etikett herunter und drucke es in deinem PDF-Viewer.",
                      "Download the label and print it in your PDF viewer.",
                    )}
              </p>
            )}
            <div className="flex flex-wrap gap-ods-8">
              {embedded && (
                <Button asChild size="sm" variant="outline">
                  <a href={pdf.url} target="_blank" rel="noopener noreferrer">
                    {L("PDF in neuem Tab öffnen", "Open PDF in new tab")}
                  </a>
                </Button>
              )}
              <Button asChild size="sm" variant="outline">
                <a href={pdf.url} download="shipping-label.pdf">
                  {L("Etikett herunterladen", "Download label")}
                </a>
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
