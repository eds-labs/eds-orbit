"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown, Ellipsis } from "lucide-react";
import { Button, IconButton } from "./button";
import { menuItems, moveMenuFocus } from "./menu-focus";
import { useAnchoredPopup } from "./anchored-popup";
import styles from "./popup.module.css";

export type DropdownMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  icon?: ReactNode;
};

export function DropdownMenu({
  label,
  items,
  icon,
  iconOnly = false,
}: {
  label: string;
  items: readonly DropdownMenuItem[];
  icon?: ReactNode;
  iconOnly?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<"first" | "last" | null>(null);
  const visible = Boolean(open && items.length);
  useAnchoredPopup(trigger, menu, visible, "below");

  useLayoutEffect(() => {
    if (!visible || !menu.current) return;
    const entries = menuItems(menu.current);
    const target = open === "last" ? entries.at(-1) : entries[0];
    target?.focus({ preventScroll: true });
  }, [open, visible]);

  useEffect(() => {
    if (!visible) return;
    function closeOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !trigger.current?.contains(event.target) &&
        !menu.current?.contains(event.target)
      )
        setOpen(null);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [visible]);

  function closeAndReturn() {
    setOpen(null);
    trigger.current?.focus({ preventScroll: true });
  }

  const triggerProps = {
    id,
    ref: trigger,
    "aria-haspopup": "menu" as const,
    "aria-expanded": visible,
    "aria-controls": `${id}-menu`,
    "aria-label": label,
    disabled: !items.length,
    onClick: () => setOpen((state) => (state ? null : "first")),
  };

  return (
    <div
      className={styles.trigger}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (event.target === trigger.current) {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(event.key === "ArrowUp" ? "last" : "first");
          }
        }
        if (event.key === "Escape" && visible) {
          event.preventDefault();
          event.stopPropagation();
          closeAndReturn();
        }
      }}
    >
      {iconOnly ? (
        <IconButton {...triggerProps} variant="ghost">
          {icon ?? <Ellipsis aria-hidden="true" />}
        </IconButton>
      ) : (
        <Button {...triggerProps} variant="secondary" type="button">
          {icon}
          {label}
          <ChevronDown aria-hidden="true" />
        </Button>
      )}
      <div
        id={`${id}-menu`}
        ref={menu}
        popover="manual"
        className={`${styles.popup} ${styles.menu}`}
        role="menu"
        aria-labelledby={id}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Tab") closeAndReturn();
          else moveMenuFocus(event);
        }}
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={styles.item}
            data-destructive={item.destructive || undefined}
            aria-disabled={item.disabled || undefined}
            onClick={() => {
              if (item.disabled) return;
              closeAndReturn();
              item.onSelect();
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
