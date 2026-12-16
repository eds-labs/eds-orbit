"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";

type TransitionPurpose = "in-place";
type TransitionGuard = (
  next: () => void,
  purpose?: TransitionPurpose,
) => boolean;
const navigationGuards = new Set<TransitionGuard>();
const workspaceExitGuards = new Set<TransitionGuard>();
let replayingWorkspaceExit = false;

/** Register-driven protection for shell navigation initiated by a control. */
export function requestRecordNavigation(
  next: () => void,
  intent?: "workspace-exit" | TransitionPurpose,
) {
  if (intent === "workspace-exit") {
    for (const guard of workspaceExitGuards) {
      if (guard(next)) return;
    }
  }
  for (const guard of navigationGuards) {
    if (guard(next, intent === "in-place" ? intent : undefined)) return;
  }
  next();
}

export function useRecordTransition({
  dirty,
  saving,
  save,
  discard,
  locale,
  preserveDraftOnPath,
  preserveDraftOnHref,
  preserveDraftOnAuxiliaryPath,
  saveBlockReason,
  workspacePath,
}: {
  dirty: boolean;
  saving: boolean;
  save: (purpose?: TransitionPurpose) => Promise<boolean>;
  discard: () => void;
  locale: Locale;
  /** A sibling editor that reads the same in-memory draft. */
  preserveDraftOnPath?: string;
  /** A sibling workspace whose query string is part of the selection context. */
  preserveDraftOnHref?: string;
  /** A layout editor that returns to the same record workspace. */
  preserveDraftOnAuxiliaryPath?: string;
  /** An independent editor still requires its own explicit save. */
  saveBlockReason?: string;
  /** Guard departure from this workspace while preserving draft-bearing sibling routes. */
  workspacePath?: string;
}) {
  const [next, setNext] = useState<{
    run: () => void;
    purpose?: TransitionPurpose;
  } | null>(null);
  const lock = useRef(false);
  const replaying = useRef(false);

  function run(action: () => void, confirm = dirty || saving) {
    if (confirm) setNext({ run: action });
    else action();
  }

  useEffect(() => {
    if (!dirty && !saving) return;
    const intercept: TransitionGuard = (action, purpose) => {
      if (replaying.current) return false;
      setNext({
        purpose,
        run() {
          replaying.current = true;
          try {
            action();
          } finally {
            replaying.current = false;
          }
        },
      });
      return true;
    };
    function beforeUnload(event: BeforeUnloadEvent) {
      if (replaying.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    function routeClick(event: Event) {
      if (
        !(event instanceof MouseEvent) ||
        replayingWorkspaceExit ||
        replaying.current ||
        event.button ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest("a[href]");
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.hasAttribute("download") ||
        (link.target && link.target !== "_self")
      )
        return;
      const destination = new URL(link.href, location.href);
      if (
        destination.origin !== location.origin ||
        (workspacePath &&
          (destination.pathname === workspacePath ||
            destination.pathname.startsWith(workspacePath + "/"))) ||
        destination.pathname === preserveDraftOnPath ||
        destination.pathname + destination.search === preserveDraftOnHref ||
        destination.pathname === preserveDraftOnAuxiliaryPath ||
        (destination.pathname === location.pathname &&
          destination.search === location.search &&
          link.dataset.recordNavigation !== "reset")
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      intercept(() => {
        if (workspacePath) replayingWorkspaceExit = true;
        try {
          if (link.isConnected) link.click();
          else window.location.assign(destination.href);
        } finally {
          if (workspacePath) replayingWorkspaceExit = false;
        }
      });
    }
    const guards = workspacePath ? workspaceExitGuards : navigationGuards;
    const eventRoot = workspacePath ? window : document;
    guards.add(intercept);
    eventRoot.addEventListener("click", routeClick, true);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      guards.delete(intercept);
      eventRoot.removeEventListener("click", routeClick, true);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [
    dirty,
    saving,
    preserveDraftOnPath,
    preserveDraftOnHref,
    preserveDraftOnAuxiliaryPath,
    workspacePath,
  ]);

  async function saveAndContinue() {
    if (!next || saving || lock.current || saveBlockReason) return;
    lock.current = true;
    try {
      if (await save(next.purpose)) next.run();
    } finally {
      lock.current = false;
      setNext(null);
    }
  }

  function discardAndContinue() {
    if (!next || saving || lock.current) return;
    discard();
    setNext(null);
    next.run();
  }

  const L = (de: string, en: string) => (locale === "de" ? de : en);
  return {
    run,
    dialog: next && (
      <Modal
        title={L("Ungespeicherte Änderungen", "Unsaved changes")}
        description={
          saveBlockReason ??
          L(
            "Wie möchtest du mit diesem Entwurf fortfahren?",
            "What would you like to do with this draft?",
          )
        }
        onClose={() => {
          if (!saving && !lock.current) setNext(null);
        }}
      >
        <div className="settings-actions">
          <Button
            type="button"
            disabled={saving || Boolean(saveBlockReason)}
            onClick={() => void saveAndContinue()}
          >
            {L("Speichern und wechseln", "Save and continue")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={discardAndContinue}
          >
            {L("Verwerfen", "Discard")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={() => setNext(null)}
          >
            {L("Weiter bearbeiten", "Keep editing")}
          </Button>
        </div>
      </Modal>
    ),
  };
}
