"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Puck,
  Render,
  type Data,
  type DndConfig,
  type Overrides,
  type Viewports,
} from "@puckeditor/core";
import "@puckeditor/core/no-external.css";
import { Alert, Loading } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type {
  StudioLayout,
  StudioMode,
} from "../../../../../packages/studio/src/layout";
import type { StudioDetail } from "./api";
import {
  fromPuckData,
  studioPuckConfig,
  studioPuckLibrary,
  toPuckData,
} from "./puck-adapter";
import { StudioPuckInspector, StudioPuckLibrary } from "./puck-controls";
import styles from "./studio.module.css";

const germanDictionary = {
  "header-undo": "Rückgängig",
  "header-redo": "Wiederholen",
  "header-toggle-leftsidebar": "Bibliothek ein- oder ausblenden",
  "header-toggle-rightsidebar": "Eigenschaften ein- oder ausblenden",
  "header-toggle-menubar": "Bearbeitungsmenü umschalten",
  "action-selectparent": "Übergeordnetes Element auswählen",
  "action-drag": "Zum Verschieben ziehen",
  "action-delete": "Löschen",
  "label-page": "Formular",
  "label-component": "Komponente",
  "outline-empty": "Keine Elemente",
  "outline-item-collapse": "Einklappen",
  "outline-item-expand": "Aufklappen",
  "outline-header-title": "Struktur",
  "outline-header-collapseall": "Alle einklappen",
  "outline-item-delete": "Löschen",
  "drawer-category-other": "Weitere",
  "canvas-noconfig": "Keine Konfiguration für {type}",
  "field-readonly": "Schreibgeschützt",
  "viewport-zoom-in": "Vergrößern",
  "viewport-zoom-out": "Verkleinern",
  "viewport-zoom-auto": "{zoom}% (Automatisch)",
  "viewport-toggle-menu": "Ansichtsmenü umschalten",
  "viewport-switch": "Zu {label} wechseln",
  "viewport-switch-default": "Ansicht wechseln",
  "plugin-blocks": "Komponentenbibliothek",
  "plugin-outline": "Struktur",
  "plugin-fields": "Eigenschaften",
  "plugin-components": "Komponenten",
  "layout-maximize": "Maximieren",
  "layout-minimize": "Minimieren",
  "loader-loading": "Wird geladen",
};
const viewports: Viewports = [
  { width: 390, height: "auto", icon: "Smartphone", label: "Smartphone" },
  { width: 768, height: "auto", icon: "Tablet", label: "Tablet" },
  { width: "100%", height: "auto", icon: "Monitor", label: "Desktop" },
];
const iframe = { enabled: true, syncHostStyles: true };
// Keep nested grids from reflowing while the pointer crosses their siblings.
const dnd = { behavior: "static", enableDragHandle: true } satisfies DndConfig;
const size = { leftSideBarWidth: 250, rightSideBarWidth: 265 };

function StudioFrame({
  children,
  document,
}: {
  children: ReactNode;
  document?: Document;
}) {
  useEffect(() => {
    if (!document) return;
    const host = window.document.documentElement;
    const sync = () => {
      const mode = host.getAttribute("data-appearance");
      if (mode) document.documentElement.setAttribute("data-appearance", mode);
      else document.documentElement.removeAttribute("data-appearance");
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(host, {
      attributes: true,
      attributeFilter: ["data-appearance"],
    });
    return () => observer.disconnect();
  }, [document]);
  return <>{children}</>;
}

/** Puck injects its CDN-backed default CSS unless the local stylesheet is loaded. */
function useLocalPuckStyles() {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  useEffect(() => {
    const started = performance.now();
    let frame = 0;
    function check() {
      if (
        getComputedStyle(document.documentElement)
          .getPropertyValue("--_puck-styles-loaded")
          .trim()
      ) {
        setStatus("ready");
      } else if (performance.now() - started > 5_000) {
        setStatus("failed");
      } else {
        frame = requestAnimationFrame(check);
      }
    }
    check();
    return () => cancelAnimationFrame(frame);
  }, []);
  return status;
}

export function StudioPuckEditor({
  detail,
  initialLayout,
  locale,
  onChange,
}: {
  detail: StudioDetail;
  initialLayout: StudioLayout;
  locale: Locale;
  onChange: (layout: StudioLayout) => void;
}) {
  const status = useLocalPuckStyles();
  const initialData = useState(() => toPuckData(initialLayout))[0];
  const config = useMemo(
    () => studioPuckConfig(detail.fields, detail.components, locale, "edit"),
    [detail.fields, detail.components, locale],
  );
  const overrides = useMemo<Partial<Overrides>>(() => {
    const library = studioPuckLibrary(detail, locale);
    return {
      drawer: () => <StudioPuckLibrary library={library} locale={locale} />,
      fields: ({ children }) => (
        <StudioPuckInspector fields={detail.fields} locale={locale}>
          {children}
        </StudioPuckInspector>
      ),
      iframe: StudioFrame,
      headerActions: () => <></>,
    };
  }, [detail, locale]);
  const de = locale === "de";
  if (status === "loading")
    return <Loading label={de ? "Editor wird geladen …" : "Loading editor…"} />;
  if (status === "failed") {
    return (
      <Alert kind="error">
        {de
          ? "Der Editor konnte seine lokalen Styles nicht laden. Lade die Seite erneut."
          : "The editor could not load its local styles. Reload the page."}
      </Alert>
    );
  }
  return (
    <div
      className={styles.puckFrame}
      aria-label={de ? "Layout-Editor" : "Layout editor"}
    >
      <Puck
        data={initialData}
        config={config}
        onChange={(data: Data) => onChange(fromPuckData(data, detail))}
        headerTitle={detail.view.label[locale]}
        iframe={iframe}
        dnd={dnd}
        ui={size}
        viewports={viewports}
        overrides={overrides}
        height="clamp(35rem, 72dvh, 60rem)"
        dictionary={de ? germanDictionary : undefined}
      />
    </div>
  );
}

export function StudioPuckPreview({
  detail,
  layout,
  locale,
  mode,
}: {
  detail: StudioDetail;
  layout: StudioLayout;
  locale: Locale;
  mode: StudioMode;
}) {
  const config = useMemo(
    () => studioPuckConfig(detail.fields, detail.components, locale, mode),
    [detail.fields, detail.components, locale, mode],
  );
  return <Render config={config} data={toPuckData(layout)} />;
}
