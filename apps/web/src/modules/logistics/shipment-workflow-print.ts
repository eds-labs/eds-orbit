"use client";

import type { ShipmentWorkflowBatchEntry } from "../../../../../packages/schemas/src/logistics-shipment-batch";
import { shipmentWorkflowLabelHref } from "./shipment-workflow-label";

const printScale = 300 / 72;
const maxPagePixels = 16_000_000;
const maxBatchPixels = 64_000_000;
const maxLabelPages = 8;
const maxBatchPages = 75;

type LabelPage = { width: number; height: number; imageUrl: string };
type PrintOutcome = { failed: string[]; printed: number };

export async function printShipmentBatch(
  shippingBase: string,
  entries: readonly ShipmentWorkflowBatchEntry[],
  title: string,
  signal: AbortSignal,
): Promise<PrintOutcome> {
  const { getDocument, GlobalWorkerOptions } =
    await import("pdfjs-dist/legacy/build/pdf.mjs");
  GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();

  const pages: LabelPage[] = [];
  const failed: string[] = [];
  let printed = 0;
  let batchPixels = 0;
  let frame: HTMLIFrameElement | undefined;

  try {
    for (const entry of entries) {
      if (entry.status !== "succeeded" || !entry.labelFileId) continue;
      signal.throwIfAborted();
      const parcelPages: LabelPage[] = [];
      let parcelPixels = 0;
      try {
        const response = await fetch(
          shipmentWorkflowLabelHref(
            shippingBase,
            entry.shipmentId,
            entry.labelFileId,
          ),
          {
            credentials: "same-origin",
            cache: "no-store",
            headers: { Accept: "application/pdf" },
            signal,
          },
        );
        if (
          !response.ok ||
          response.headers.get("content-type")?.split(";")[0] !==
            "application/pdf"
        ) {
          throw new Error("LABEL_UNAVAILABLE");
        }
        const bytes = await response.arrayBuffer();
        signal.throwIfAborted();
        const loading = getDocument({
          data: bytes,
          enableXfa: false,
          stopAtErrors: true,
        });
        try {
          const label = await loading.promise;
          if (
            label.numPages > maxLabelPages ||
            pages.length + label.numPages > maxBatchPages
          ) {
            throw new Error("PRINT_PAGE_LIMIT");
          }
          for (let number = 1; number <= label.numPages; number += 1) {
            signal.throwIfAborted();
            const page = await label.getPage(number);
            const originalSize = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: printScale });
            const canvas = document.createElement("canvas");
            const width = Math.round(viewport.width);
            const height = Math.round(viewport.height);
            if (width <= 0 || height <= 0 || width * height > maxPagePixels) {
              throw new Error("PRINT_SIZE_LIMIT");
            }
            parcelPixels += width * height;
            if (batchPixels + parcelPixels > maxBatchPixels) {
              throw new Error("PRINT_BATCH_SIZE_LIMIT");
            }
            canvas.width = width;
            canvas.height = height;
            try {
              await page.render({
                canvas,
                viewport,
                intent: "print",
                background: "#ffffff",
              }).promise;
              const blob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, "image/png"),
              );
              if (!blob) throw new Error("PRINT_RENDER_FAILED");
              parcelPages.push({
                width: originalSize.width,
                height: originalSize.height,
                imageUrl: URL.createObjectURL(blob),
              });
            } finally {
              canvas.width = 0;
              canvas.height = 0;
              page.cleanup();
            }
          }
        } finally {
          await loading.destroy();
        }
        printed += 1;
        batchPixels += parcelPixels;
        pages.push(...parcelPages);
      } catch {
        for (const page of parcelPages) URL.revokeObjectURL(page.imageUrl);
        signal.throwIfAborted();
        failed.push(entry.shipmentId);
      }
    }
    if (!pages.length) return { failed, printed };

    frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText =
      "position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0;";
    frame.title = title;
    document.body.append(frame);
    const printWindow = frame.contentWindow;
    const printDocument = frame.contentDocument;
    if (!printWindow || !printDocument) throw new Error("PRINT_UNAVAILABLE");
    printDocument.title = title;
    const css = printDocument.createElement("style");
    const pageRules = pages.map(
      ({ width, height }, index) =>
        `@page label_${index} { size: ${width}pt ${height}pt; margin: 0; }
       .label_${index} { page: label_${index}; width: ${width}pt; height: ${height}pt; }`,
    );
    css.textContent = [
      "@page { margin: 0; }",
      "html, body { margin: 0; padding: 0; }",
      "section { margin: 0; break-after: page; break-inside: avoid; }",
      "section:last-child { break-after: auto; }",
      "img { display: block; width: 100%; height: 100%; }",
      ...pageRules,
    ].join("\n");
    printDocument.head.append(css);
    const decoded = pages.map(({ imageUrl }, index) => {
      const section = printDocument.createElement("section");
      section.className = "label_" + index;
      const image = printDocument.createElement("img");
      image.alt = "";
      image.src = imageUrl;
      section.append(image);
      printDocument.body.append(section);
      return image.decode();
    });
    await Promise.all(decoded);
    signal.throwIfAborted();
    // Some browsers return before their print dialog has finished reading the frame.
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener("abort", finish);
        printWindow.removeEventListener("afterprint", finish);
        window.clearTimeout(timeout);
      };
      const finish = () => {
        cleanup();
        resolve();
      };
      const timeout = window.setTimeout(finish, 60_000);
      signal.addEventListener("abort", finish, { once: true });
      printWindow.addEventListener("afterprint", finish, { once: true });
      try {
        printWindow.print();
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
    return { failed, printed };
  } finally {
    frame?.remove();
    for (const page of pages) URL.revokeObjectURL(page.imageUrl);
  }
}
