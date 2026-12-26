import type { KeyboardEvent } from "react";

export function menuItems(menu: HTMLElement) {
  return Array.from(
    menu.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)',
    ),
  );
}

export function moveMenuFocus(event: KeyboardEvent<HTMLElement>) {
  const { key } = event;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
  const items = menuItems(event.currentTarget);
  const current = items.indexOf(document.activeElement as HTMLElement);
  if (current < 0) return;

  event.preventDefault();
  if (key === "Home") items[0]?.focus();
  else if (key === "End") items.at(-1)?.focus();
  else {
    const offset = key === "ArrowDown" ? 1 : -1;
    items[(current + offset + items.length) % items.length]?.focus();
  }
}
