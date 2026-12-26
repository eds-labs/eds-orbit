"use client";

import {
  cloneElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { useAnchoredPopup } from "./anchored-popup";
import styles from "./popup.module.css";

export function Tooltip({
  content,
  children,
}: {
  content: string;
  children: ReactElement<{ "aria-describedby"?: string }>;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (hovered || focused);
  useAnchoredPopup(anchor, popup, open, "above");

  useEffect(() => {
    if (!open) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
    }
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [open]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <span
      className={styles.trigger}
      ref={anchor}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch") return;
        if (timer.current !== null) clearTimeout(timer.current);
        if (!hovered) setDismissed(false);
        setHovered(true);
      }}
      onPointerLeave={() => {
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => setHovered(false), 120);
      }}
      onFocus={() => {
        setDismissed(false);
        setFocused(true);
      }}
      onBlur={() => setFocused(false)}
    >
      {cloneElement(children, {
        "aria-describedby": [children.props["aria-describedby"], id]
          .filter(Boolean)
          .join(" "),
      })}
      <span
        ref={popup}
        id={id}
        role="tooltip"
        popover="manual"
        className={`${styles.popup} ${styles.tooltip}`}
      >
        {content}
      </span>
    </span>
  );
}
