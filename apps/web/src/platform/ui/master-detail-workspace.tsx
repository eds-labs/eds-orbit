"use client";

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import { ChevronDown, ChevronUp, Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { controlSizes, mediaQueries } from "@/platform/design-tokens/tokens.generated";
import { RecordPaneDivider } from "./record-workspace";
import {
  defaultPanePreference,
  isWorkspaceTabId,
  maximumQuickHeight,
  minimumQuickHeight,
  parsePanePreference,
  workspacePreferenceKey,
  type PanePreference,
  type WorkspacePreferenceScope,
} from "./workspace-preferences";
import styles from "./master-detail-workspace.module.css";

export type { WorkspacePreferenceScope } from "./workspace-preferences";

const preferenceEvent = "orbit-workspace-preference";
const serverPreference = () => null;
const subscribeToNothing = () => () => {};

const narrowScreen = mediaQueries["orbit-shell-mobile"];
const serverNarrowScreen = () => false;

function subscribeToNarrowScreen(onChange: () => void) {
  const media = window.matchMedia(narrowScreen);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function useStoredPreference(storageKey: string | null) {
  const [unavailable, setUnavailable] = useState<{
    key: string | null;
    value: string;
  } | null>(null);
  const stored = useSyncExternalStore(
    storageKey ? subscribeToPreferences : subscribeToNothing,
    () => {
      if (!storageKey) return null;
      try {
        return window.localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    },
    serverPreference,
  );

  function save(value: string) {
    if (!storageKey) {
      setUnavailable({ key: null, value });
      return;
    }
    try {
      window.localStorage.setItem(storageKey, value);
      setUnavailable(null);
      window.dispatchEvent(new Event(preferenceEvent));
    } catch {
      setUnavailable({ key: storageKey, value });
    }
  }

  return [
    unavailable?.key === storageKey ? unavailable.value : stored,
    save,
  ] as const;
}

function subscribeToPreferences(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(preferenceEvent, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(preferenceEvent, onChange);
  };
}

export function useWorkspaceTabPreference<Id extends string>(
  scope: WorkspacePreferenceScope | null,
  defaultTab: Id,
  allowedTabs?: readonly Id[],
) {
  const [stored, save] = useStoredPreference(
    workspacePreferenceKey("tab", scope),
  );
  const isAllowed = (id: string | null): id is Id =>
    isWorkspaceTabId(id) &&
    (!allowedTabs || allowedTabs.some((allowed) => allowed === id));
  return [
    isAllowed(stored) ? stored : defaultTab,
    (id: Id) => {
      if (isAllowed(id)) save(id);
    },
  ] as const;
}

export function useWorkspaceContextPreference(scope: WorkspacePreferenceScope | null) {
  const [stored, save] = useStoredPreference(workspacePreferenceKey("context", scope));
  const open = stored === "expanded" ? true : stored === "collapsed" ? false : undefined;
  return [open, (next: boolean) => save(next ? "expanded" : "collapsed")] as const;
}

const labels = {
  en: {
    resize: "Resize quick details",
    collapse: "Collapse quick details",
    expand: "Expand quick details",
    maximize: "Maximize quick details",
    restore: "Restore split view",
  },
  de: {
    resize: "Höhe der Schnellbearbeitung ändern",
    collapse: "Schnellbearbeitung einklappen",
    expand: "Schnellbearbeitung ausklappen",
    maximize: "Schnellbearbeitung maximieren",
    restore: "Geteilte Ansicht wiederherstellen",
  },
} satisfies Record<Locale, Record<string, string>>;

const DetailControlsContext = createContext<ReactNode>(null);

/** Place the pane controls in an existing record toolbar when the workspace opts in. */
export function MasterDetailControls() {
  const controls = useContext(DetailControlsContext);
  return (
    controls && (
      <div className={styles.controls} data-detail-controls>
        {controls}
      </div>
    )
  );
}

type Attention = object | number | string | null;

export function MasterDetailWorkspace({
  scope,
  locale,
  master,
  masterLabel,
  masterRef,
  detail,
  detailLabel,
  detailTitle,
  detailActive,
  detailRef,
  detailAttention = null,
  dividerLabel,
  resizeOnMobile = false,
  mobileDefaultHeight,
  controlsInDetail = false,
  density = "default",
}: {
  /** Use null for an ephemeral workspace without preference storage. */
  scope: WorkspacePreferenceScope | null;
  locale: Locale;
  master: ReactNode;
  masterLabel?: string;
  masterRef?: Ref<HTMLDivElement>;
  detail: ReactNode;
  detailLabel: string;
  detailTitle?: ReactNode;
  detailActive: boolean;
  detailRef?: Ref<HTMLElement>;
  detailAttention?: Attention;
  dividerLabel?: string;
  resizeOnMobile?: boolean;
  mobileDefaultHeight?: number;
  controlsInDetail?: boolean;
  density?: "default" | "compact";
}) {
  const scopeKey = workspacePreferenceKey("pane", scope);
  const [storedPreference, savePreference] = useStoredPreference(scopeKey);
  const narrow = useSyncExternalStore(
    mobileDefaultHeight ? subscribeToNarrowScreen : subscribeToNothing,
    () =>
      Boolean(mobileDefaultHeight && window.matchMedia(narrowScreen).matches),
    serverNarrowScreen,
  );
  const baseHeight = density === "compact" ? controlSizes.erpQuickPaneDefault : defaultPanePreference.height;
  const preference = parsePanePreference(storedPreference, {
    ...defaultPanePreference,
    height: narrow && mobileDefaultHeight ? mobileDefaultHeight : baseHeight,
  });
  const [display, setDisplay] = useState({
    scopeKey,
    maximized: false,
    attention: detailAttention,
    openedForAttention: detailAttention != null,
  });
  const workspace = useRef<HTMLDivElement>(null);
  const previewHeight = useCallback((height: number | null) => {
    const style = workspace.current?.style;
    if (height === null) style?.removeProperty("--preview-height");
    else style?.setProperty("--preview-height", `${height}px`);
  }, []);
  const detailBodyId = useId();
  const ui = labels[locale];
  const sameScope = display.scopeKey === scopeKey;

  // Make new validation feedback visible in the same commit, before children focus it.
  if (!sameScope || !Object.is(display.attention, detailAttention)) {
    setDisplay({
      scopeKey,
      maximized: sameScope && display.maximized,
      attention: detailAttention,
      openedForAttention:
        detailAttention != null || (sameScope && display.openedForAttention),
    });
  }

  const maximized = detailActive && sameScope && display.maximized;
  const collapsed =
    detailActive &&
    preference.collapsed &&
    !display.openedForAttention &&
    !maximized;
  const split = detailActive && !collapsed && !maximized;
  const mode = maximized ? "maximized" : split ? "split" : "stacked";
  const expandLabel = collapsed ? ui.expand : ui.collapse;
  const maximizeLabel = maximized ? ui.restore : ui.maximize;
  const CollapseIcon = collapsed ? ChevronDown : ChevronUp;
  const MaximizeIcon = maximized ? Minimize2 : Maximize2;

  function updatePreference(next: PanePreference) {
    savePreference(JSON.stringify(next));
  }

  const controls = detailActive && (
    <>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label={expandLabel}
        title={expandLabel}
        data-detail-toggle
        aria-expanded={!collapsed}
        aria-controls={detailBodyId}
        onClick={() => {
          setDisplay({
            ...display,
            maximized: false,
            openedForAttention: false,
          });
          updatePreference({ ...preference, collapsed: !collapsed });
          if (controlsInDetail) {
            requestAnimationFrame(() => {
              const focused = document.activeElement;
              if (focused && focused !== document.body && focused.getClientRects().length)
                return;
              const toggles =
                workspace.current?.querySelectorAll<HTMLButtonElement>(
                  "[data-detail-toggle]",
                );
              Array.from(toggles ?? [])
                .find((button) => button.getClientRects().length)
                ?.focus({ preventScroll: true });
            });
          }
        }}
      >
        <CollapseIcon size={16} aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label={maximizeLabel}
        title={maximizeLabel}
        onClick={() => setDisplay({ ...display, maximized: !maximized })}
      >
        <MaximizeIcon size={16} aria-hidden="true" />
      </Button>
    </>
  );

  return (
    <div
      ref={workspace}
      className={styles.workspace}
      data-mode={mode}
      data-density={density === "compact" ? density : undefined}
      data-mobile-resize={resizeOnMobile || undefined}
      style={{ "--detail-height": `${preference.height}px` } as CSSProperties}
    >
      <div
        className={styles.master}
        ref={masterRef}
        role={masterLabel ? "region" : undefined}
        aria-label={masterLabel}
        hidden={maximized}
        tabIndex={masterLabel && split && density !== "compact" ? 0 : undefined}
      >
        {master}
      </div>
      {split && (
        <RecordPaneDivider
          key={scopeKey}
          label={dividerLabel ?? ui.resize}
          controls={detailBodyId}
          height={preference.height}
          minimum={minimumQuickHeight}
          maximum={maximumQuickHeight}
          onChange={(height) => updatePreference({ ...preference, height })}
          onPreview={previewHeight}
          expandOnUp
        />
      )}
      <section
        ref={detailRef}
        className={styles.detail}
        tabIndex={-1}
        aria-label={detailLabel}
        hidden={detail == null}
      >
        <header
          className={styles.header}
          data-controls-in-detail={controlsInDetail || undefined}
        >
          <div className={styles.title}>{detailTitle ?? detailLabel}</div>
          {controls && <div className={styles.controls}>{controls}</div>}
        </header>
        <div
          id={detailBodyId}
          className={styles.detailBody}
          tabIndex={split || maximized ? 0 : undefined}
          role="group"
          aria-label={detailLabel}
          hidden={collapsed}
        >
          <DetailControlsContext.Provider
            value={controlsInDetail && !collapsed ? controls : null}
          >
            {detail}
          </DetailControlsContext.Provider>
        </div>
      </section>
    </div>
  );
}
