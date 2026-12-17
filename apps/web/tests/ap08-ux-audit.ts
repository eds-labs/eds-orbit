import { writeFile } from "node:fs/promises";
import type { BrowserContext, TestInfo } from "@playwright/test";

type AuditEntry =
  | { kind: "view"; page: string }
  | { kind: "click" | "modal"; page: string; label: string }
  | { kind: "key"; page: string; label: string }
  | { kind: "scroll"; page: string; area: string; x: number; y: number };

function auditSalesWorkspace() {
  const events = window as Window & {
    orbitAp08Audit?: (entry: AuditEntry) => Promise<void>;
  };
  if (location.hostname !== "localhost" && location.hostname !== "127.0.0.1")
    return;

  let current = "";
  const dialogs = new Set<Element>();
  const scrolls = new Map<Element, { x: number; y: number }>();
  const previous = new WeakMap<Element, { x: number; y: number }>();
  const distances = new WeakMap<Element, { x: number; y: number }>();
  let frame = 0;

  const workspace = () =>
    location.pathname.startsWith("/p/")
      ? location.pathname
          .replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu, ":id")
          .replace(/\/$/u, "")
      : "";

  const send = (entry: AuditEntry) =>
    void events.orbitAp08Audit?.(entry).catch(() => undefined);

  function label(element: Element) {
    return (
      element.getAttribute("aria-label") ??
      element.getAttribute("title") ??
      element.textContent ??
      ""
    )
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 100);
  }

  function flush() {
    frame = 0;
    const page = workspace();
    if (page !== current) {
      current = page;
      if (page) send({ kind: "view", page });
    }
    if (!page) return;

    const visible = new Set(
      Array.from(
        document.querySelectorAll(
          'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]',
        ),
      ).filter((element) => element.getClientRects().length > 0),
    );
    for (const element of visible) {
      if (dialogs.has(element)) continue;
      const titleId = element.getAttribute("aria-labelledby");
      const heading = titleId && document.getElementById(titleId);
      send({
        kind: "modal",
        page,
        label:
          (heading ? label(heading) : element.getAttribute("aria-label")) ?? "",
      });
    }
    dialogs.clear();
    for (const element of visible) dialogs.add(element);

    for (const [area, delta] of scrolls) {
      const areaLabel =
        area === document.scrollingElement
          ? "page"
          : (area.getAttribute("aria-label") ??
            area.getAttribute("role") ??
            "nested");
      send({ kind: "scroll", page, area: areaLabel, ...delta });
    }
    scrolls.clear();
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(flush);
  }

  document.addEventListener(
    "click",
    (event) => {
      const page = workspace();
      if (!page || !(event.target instanceof Element) || !event.isTrusted)
        return;
      const control = event.target.closest(
        'button, a, summary, select, input[type="checkbox"], input[type="radio"], [role="button"], [role="tab"], [role="menuitem"]',
      );
      if (control) send({ kind: "click", page, label: label(control) });
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (event) => {
      const page = workspace();
      if (
        page &&
        event.isTrusted &&
        /^(Enter|Tab|Escape|Arrow.+)$/u.test(event.key)
      )
        send({ kind: "key", page, label: event.key });
    },
    true,
  );

  document.addEventListener(
    "scroll",
    (event) => {
      const area =
        event.target instanceof Element
          ? event.target
          : document.scrollingElement;
      if (!area || !workspace()) return;
      const point = { x: area.scrollLeft, y: area.scrollTop };
      const last = previous.get(area) ?? { x: 0, y: 0 };
      previous.set(area, point);
      const total = distances.get(area) ?? { x: 0, y: 0 };
      total.x += Math.abs(point.x - last.x);
      total.y += Math.abs(point.y - last.y);
      distances.set(area, total);
      if (total.x + total.y >= 8) {
        const pending = scrolls.get(area) ?? { x: 0, y: 0 };
        scrolls.set(area, {
          x: pending.x + Math.round(total.x),
          y: pending.y + Math.round(total.y),
        });
        distances.delete(area);
        schedule();
      }
    },
    true,
  );

  window.addEventListener("pagehide", flush);
  new MutationObserver(schedule).observe(document, {
    attributes: true,
    subtree: true,
    childList: true,
    attributeFilter: ["aria-modal", "hidden", "open", "role"],
  });
  schedule();
}

export async function auditAp08Ux(context: BrowserContext, info: TestInfo) {
  const entries: AuditEntry[] = [];
  await context.exposeBinding("orbitAp08Audit", (_, entry: AuditEntry) => {
    entries.push(entry);
  });
  await context.addInitScript(auditSalesWorkspace);
  return async () => {
    const output = info.outputPath("ap08-ux-audit.json");
    await writeFile(output, JSON.stringify(entries, null, 2));
    await info.attach("AP08 UX browser audit", {
      path: output,
      contentType: "application/json",
    });
  };
}
