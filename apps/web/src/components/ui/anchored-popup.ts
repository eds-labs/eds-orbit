"use client";

import { useLayoutEffect, type RefObject } from "react";

export function useAnchoredPopup(
  anchor: RefObject<HTMLElement | null>,
  popup: RefObject<HTMLElement | null>,
  open: boolean,
  place: "above" | "below",
) {
  useLayoutEffect(() => {
    const element = anchor.current;
    const overlay = popup.current;
    if (!open || !element || !overlay) return;

    overlay.showPopover();

    function placeOverlay() {
      if (!element || !overlay) return;
      const rect = element.getBoundingClientRect();
      const visual = window.visualViewport;
      const left = visual?.offsetLeft ?? 0;
      const top = visual?.offsetTop ?? 0;
      const right =
        left + (visual?.width ?? document.documentElement.clientWidth);
      const bottom =
        top + (visual?.height ?? document.documentElement.clientHeight);
      const gap = Number.parseFloat(
        window.getComputedStyle(overlay).scrollMarginTop,
      );
      const topRoom = Math.max(0, rect.top - top - gap);
      const bottomRoom = Math.max(0, bottom - rect.bottom - gap);
      const height = overlay.scrollHeight;
      const above =
        place === "above"
          ? topRoom >= height || topRoom > bottomRoom
          : bottomRoom < height && topRoom > bottomRoom;
      overlay.style.maxBlockSize = `${above ? topRoom : bottomRoom}px`;
      const popupRect = overlay.getBoundingClientRect();
      const anchorX =
        place === "above"
          ? rect.left + (rect.width - popupRect.width) / 2
          : rect.right - popupRect.width;
      const x = Math.max(
        left + gap,
        Math.min(anchorX, right - gap - popupRect.width),
      );
      const y = above ? rect.top - popupRect.height : rect.bottom;
      overlay.style.left = `${x}px`;
      overlay.style.top = `${y}px`;
    }

    placeOverlay();
    const observer = new ResizeObserver(placeOverlay);
    observer.observe(element);
    observer.observe(overlay);
    window.addEventListener("scroll", placeOverlay, true);
    window.addEventListener("resize", placeOverlay);
    const visual = window.visualViewport;
    visual?.addEventListener("resize", placeOverlay);
    visual?.addEventListener("scroll", placeOverlay);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", placeOverlay, true);
      window.removeEventListener("resize", placeOverlay);
      visual?.removeEventListener("resize", placeOverlay);
      visual?.removeEventListener("scroll", placeOverlay);
      if (overlay.matches(":popover-open")) overlay.hidePopover();
    };
  }, [anchor, popup, open, place]);
}
