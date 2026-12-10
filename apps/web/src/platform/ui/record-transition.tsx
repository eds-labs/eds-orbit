"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Modal } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";

const navigationGuards = new Set<(next: () => void) => boolean>();

/** Register-driven protection for shell navigation initiated by a control. */
export function requestRecordNavigation(next: () => void) {
  for (const guard of navigationGuards) {
    if (guard(next)) return;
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
}: {
  dirty: boolean;
  saving: boolean;
  save: () => Promise<boolean>;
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
}) {
  const [next, setNext] = useState<(() => void) | null>(null);
  const lock = useRef(false);
  const replaying = useRef(false);

  function run(action: () => void) {
    if (dirty || saving) setNext(() => action);
    else action();
  }

  useEffect(() => {
    if (!dirty && !saving) return;
    const intercept = (action: () => void) => {
      if (replaying.current) return false;
      setNext(() => () => {
        replaying.current = true;
        try {
          action();
        } finally {
          replaying.current = false;
        }
      });
      return true;
    };
    function beforeUnload(event: BeforeUnloadEvent) {
      if (replaying.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    function routeClick(event: MouseEvent) {
      if (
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
        if (link.isConnected) link.click();
        else window.location.assign(destination.href);
      });
    }
    navigationGuards.add(intercept);
    document.addEventListener("click", routeClick, true);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      navigationGuards.delete(intercept);
      document.removeEventListener("click", routeClick, true);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty, saving, preserveDraftOnPath, preserveDraftOnHref, preserveDraftOnAuxiliaryPath]);

  async function saveAndContinue() {
    if (!next || saving || lock.current || saveBlockReason) return;
    lock.current = true;
    try {
      if (await save()) next();
    } finally {
      lock.current = false;
      setNext(null);
    }
  }

  function discardAndContinue() {
    if (!next || saving || lock.current) return;
    discard();
    setNext(null);
    next();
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
