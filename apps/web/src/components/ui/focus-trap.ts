import type { KeyboardEvent } from "react";

const FOCUSABLE =
  'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

function namedRadio(node: Element | null): node is HTMLInputElement {
  return (
    node instanceof HTMLInputElement &&
    node.type === "radio" &&
    Boolean(node.name)
  );
}

function sameRadioGroup(first: Element | null, second: Element) {
  return (
    namedRadio(first) &&
    namedRadio(second) &&
    first.form === second.form &&
    first.name === second.name
  );
}

function tabStops(container: HTMLElement) {
  const stops = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter(
      (node) =>
        node.tabIndex >= 0 &&
        !node.matches(":disabled") &&
        !node.closest("[inert]") &&
        node.getClientRects().length > 0 &&
        getComputedStyle(node).visibility === "visible",
    )
    .sort(
      (left, right) =>
        (left.tabIndex || Number.MAX_SAFE_INTEGER) -
        (right.tabIndex || Number.MAX_SAFE_INTEGER),
    );
  // Native radio groups take one tab stop. With none checked, use the group's
  // first control and recognize any member a browser reaches in reverse order.
  const radios = new Map<
    HTMLFormElement | null,
    Map<string, HTMLInputElement>
  >();
  for (const stop of stops) {
    if (!namedRadio(stop)) continue;
    const group = radios.get(stop.form) ?? new Map<string, HTMLInputElement>();
    if (!group.has(stop.name) || stop.checked) group.set(stop.name, stop);
    radios.set(stop.form, group);
  }
  return stops.filter(
    (stop) =>
      !namedRadio(stop) || radios.get(stop.form)?.get(stop.name) === stop,
  );
}

export function keepTabFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    event.key !== "Tab" ||
    event.defaultPrevented ||
    event.nativeEvent.isComposing
  )
    return;
  const container = event.currentTarget;
  const stops = tabStops(container);
  const active = document.activeElement;
  const position = stops.findIndex(
    (stop) => stop === active || sameRadioGroup(active, stop),
  );

  if (!stops.length) {
    event.preventDefault();
    container.focus({ preventScroll: true });
  } else if (event.shiftKey ? position <= 0 : position === stops.length - 1) {
    event.preventDefault();
    const target = event.shiftKey ? stops.at(-1) : stops[0];
    target?.focus({ preventScroll: true });
  }
}
