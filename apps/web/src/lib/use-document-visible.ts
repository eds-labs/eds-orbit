"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function visible() {
  return document.visibilityState === "visible";
}

/** Sensitive panels can discard a read result and fetch again when the tab returns. */
export function useDocumentVisible() {
  return useSyncExternalStore(subscribe, visible, () => false);
}
