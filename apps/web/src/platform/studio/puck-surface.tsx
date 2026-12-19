"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Puck,
  Render,
  useGetPuck,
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
  StudioNode,
  StudioPreviewContext,
} from "../../../../../packages/studio/src/layout";
import type { StudioDetail, StudioPersonalDetail } from "./api";
import {
  applyPersonalPuckControls,
  personalPuckOptions,
} from "./puck-personal";
import { studioPuckConfig } from "./puck-adapter";
import {
  fromPuckData,
  puckHierarchyValid,
  studioViewForDesigner,
  toPuckData,
} from "./puck-layout-data";
import {
  StudioClipboard,
  StudioPuckInspector,
  StudioPuckLibrary,
  StudioPuckOutline,
  StudioStructureControl,
} from "./puck-controls";
import { StudioLayoutRuntime } from "./layout-runtime";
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
// Puck's native Outline does not enforce the root drop zone's canvas allowlist.
// The shared placement controls retain keyboard and cross-region moves.
const advancedDnd = { ...dnd, disableOutlineDrag: true } satisfies DndConfig;
const size = { leftSideBarWidth: 250, rightSideBarWidth: 275 };
type PuckReader = ReturnType<typeof useGetPuck>;

function StudioPuckBridge({
  children,
  connect,
}: {
  children: ReactNode;
  connect: (reader: PuckReader) => void;
}) {
  const readPuck = useGetPuck();
  useEffect(() => connect(readPuck), [readPuck, connect]);
  return <>{children}</>;
}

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
  personal,
}: {
  detail: StudioDetail;
  initialLayout: StudioLayout;
  personal?: StudioPersonalDetail;
  locale: Locale;
  onChange: (layout: StudioLayout) => void;
}) {
  const status = useLocalPuckStyles();
  const initialData = useState(() => toPuckData(initialLayout))[0];
  const lastValidData = useRef(initialData);
  const reader = useRef<PuckReader>(null);
  const reconnect = useCallback((readPuck: PuckReader) => {
    reader.current = readPuck;
  }, []);
  const rollbackQueued = useRef(false);
  const [invalidDrop, setInvalidDrop] = useState(false);
  const [branch, setBranch] = useState<StudioNode | null>(null);
  const clipboard = useMemo(() => ({ branch, copy: setBranch }), [branch]);
  const version = initialLayout.schemaVersion;
  const structure = initialLayout.layoutType ?? null;
  const personalOptions = useMemo(
    () =>
      personal
        ? personalPuckOptions(detail, personal.detail.standardLayout, personal)
        : undefined,
    [detail, personal],
  );
  const config = useMemo(() => {
    const shared = studioPuckConfig(
      detail.fields,
      detail.components,
      locale,
      "edit",
      {
        definition: detail.definition,
        viewKey: detail.view.key,
        version,
        layoutType: structure,
      },
    );
    return personalOptions
      ? applyPersonalPuckControls(shared, personalOptions)
      : shared;
  }, [detail, locale, version, structure, personalOptions]);
  const overrides = useMemo<Partial<Overrides>>(
    () => ({
      drawer: () => (
        <StudioPuckLibrary
          detail={detail}
          locale={locale}
          personal={personalOptions}
        />
      ),
      fields: ({ children }) => (
        <StudioPuckInspector
          detail={detail}
          locale={locale}
          personal={personalOptions}
        >
          {children}
        </StudioPuckInspector>
      ),
      outline: ({ children }) => (
        <StudioPuckOutline detail={detail} locale={locale}>
          {children}
        </StudioPuckOutline>
      ),
      iframe: StudioFrame,
      headerActions: () => (
        <StudioStructureControl
          detail={detail}
          locale={locale}
          fixedType={Boolean(personalOptions)}
        />
      ),
      puck: ({ children }) => (
        <StudioPuckBridge connect={reconnect}>{children}</StudioPuckBridge>
      ),
    }),
    [detail, locale, reconnect, personalOptions],
  );

  function handleChange(data: Data) {
    if (!puckHierarchyValid(data, detail)) {
      if (rollbackQueued.current) return;
      rollbackQueued.current = true;
      queueMicrotask(() => {
        const puck = reader.current?.();
        if (puck) {
          const retained = puck.history.histories.filter(
            ({ state }) =>
              !state.data || puckHierarchyValid(state.data, detail),
          );
          puck.history.setHistories(retained);
          if (retained.length)
            puck.history.setHistoryIndex(retained.length - 1);
          puck.dispatch({
            type: "setData",
            data: () => lastValidData.current,
            recordHistory: false,
          });
        }
        rollbackQueued.current = false;
        setInvalidDrop(true);
      });
      return;
    }
    lastValidData.current = data;
    if (!rollbackQueued.current) setInvalidDrop(false);
    onChange(fromPuckData(data, detail));
  }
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
      data-studio-designer-editor=""
      role="region"
      className={styles.puckFrame}
      aria-label={de ? "Layout-Editor" : "Layout editor"}
    >
      {invalidDrop && (
        <Alert kind="warning">
          {de
            ? "Die Komponente kann nicht in diesem Bereich platziert werden."
            : "This component cannot be placed in that region."}
        </Alert>
      )}
      <StudioClipboard.Provider value={clipboard}>
        <Puck
          data={initialData}
          config={config}
          onChange={handleChange}
          headerTitle={detail.view.label[locale]}
          iframe={iframe}
          dnd={version === 2 ? advancedDnd : dnd}
          ui={size}
          viewports={viewports}
          overrides={overrides}
          height="clamp(35rem, 72dvh, 60rem)"
          dictionary={de ? germanDictionary : undefined}
        />
      </StudioClipboard.Provider>
    </div>
  );
}

export function StudioPuckPreview({
  detail,
  layout,
  locale,
  mode,
  sample,
}: {
  detail: StudioDetail;
  layout: StudioLayout;
  locale: Locale;
  mode: StudioMode;
  sample?: StudioPreviewContext;
}) {
  const config = useMemo(
    () => studioPuckConfig(detail.fields, detail.components, locale, mode, {
      viewKey: detail.view.key, definition: detail.definition, version: 1, layoutType: null,
    }),
    [detail.fields, detail.components, detail.view.key, detail.definition, locale, mode],
  );
  if (layout.schemaVersion === 1)
    return <Render config={config} data={toPuckData(layout)} />;
  return (
    <StudioLayoutRuntime
      key={sample?.id}
      layout={layout}
      view={studioViewForDesigner(detail)}
      locale={locale}
      mode={mode}
      conditionValues={
        sample?.values ?? detail.definition?.previewContexts?.[0]?.values ?? {}
      }
      canRead={() => true}
      canWrite={() => false}
      canReadComponent={() => true}
      renderField={(node, field) => (
        <div className={styles.sampleField}>
          <span className="field-label">
            {node.label ?? field.label[locale]}
            {field.requiredIn.includes(mode) ? " *" : ""}
          </span>
          <span className={`input ${styles.sampleValue}`}>
            {String(sample?.values[field.id] ?? field.sample) || "—"}
          </span>
          {(node.helpText ?? field.helpText?.[locale]) && (
            <small className={styles.sampleHelp}>
              {node.helpText ?? field.helpText?.[locale]}
            </small>
          )}
        </div>
      )}
      renderComponent={(_node, component) => (
        <section className={styles.sampleField}>
          <strong>{component.label[locale]}</strong>
          <span>
            {component.preview === "synthetic"
              ? component.description?.[locale]
              : component.preview[locale]}
          </span>
        </section>
      )}
    />
  );
}
