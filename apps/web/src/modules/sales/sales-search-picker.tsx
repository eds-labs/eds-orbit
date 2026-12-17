"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Button, Input } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Localize } from "./offer-suggestions";
import styles from "./sales-search-picker.module.css";

type SearchItem = {
  key: string;
  label: string;
  detail?: string;
};

type SearchPage<Row> = {
  items: readonly Row[];
  availability?: "ready" | "forbidden" | "unavailable";
  hasMore: boolean;
};

const pageSize = 20;

export function SalesSearchPicker<Row>({
  base,
  label,
  placeholder,
  selected,
  onSelect,
  option,
  empty,
  L,
  inputRef,
  id: explicitId,
  disabled,
  article = false,
  intake = false,
  selectedOptionKeys,
  required,
  invalid,
  describedBy,
}: {
  base: string | null;
  label: string;
  placeholder: string;
  selected?: string;
  onSelect: (row: Row) => void;
  option: (row: Row) => SearchItem;
  empty: string;
  L: Localize;
  inputRef?: RefObject<HTMLInputElement | null>;
  id?: string;
  disabled?: boolean;
  article?: boolean;
  intake?: boolean;
  selectedOptionKeys?: ReadonlySet<string>;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  const localId = useId();
  const id = explicitId ?? localId;
  const listId = `${localId}-options`;
  const panel = useRef<HTMLDivElement>(null);
  const localInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localInput;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(1);
  const [active, setActive] = useState(-1);
  const visible = open && !disabled && Boolean(base);
  const term = query.trim();
  const path =
    visible && term === debounced
      ? `${base}${base?.includes("?") ? "&" : "?"}${new URLSearchParams({
          q: term,
          page: String(page),
          pageSize: String(pageSize),
        })}`
      : null;
  const resource = useResource<SearchPage<Row>>(path);
  const result =
    path && resource.path === path && !resource.loading ? resource.data : null;
  const error = path && resource.errorPath === path ? resource.error : null;
  const forbidden =
    result?.availability === "forbidden" ||
    error?.status === 401 ||
    error?.status === 403;
  const unavailable =
    !forbidden &&
    (result?.availability === "unavailable" || error?.status === 404);
  const rows = result && !forbidden && !unavailable ? result.items : [];
  const options = rows.map(option);
  const highlighted = options[active];

  useEffect(() => {
    if (term === debounced) return;
    const timer = window.setTimeout(() => setDebounced(term), 180);
    return () => window.clearTimeout(timer);
  }, [term, debounced]);

  useLayoutEffect(() => {
    const popup = panel.current;
    const anchor = input.current;
    if (!popup || !anchor || !visible) return;

    const header = document.querySelector(".topbar");
    const bottomNavigation = document.querySelector(".mobile-nav");
    const visual = window.visualViewport;

    function position(revealAnchor = false) {
      if (!popup || !anchor) return;
      const viewportWidth = visual?.width ?? window.innerWidth;
      const offsetX = visual?.offsetLeft ?? 0;
      const offsetY = visual?.offsetTop ?? 0;
      const viewportBottom = offsetY + (visual?.height ?? window.innerHeight);
      const navigation = bottomNavigation?.getBoundingClientRect();
      const top =
        Math.max(offsetY, header?.getBoundingClientRect().bottom ?? 0) + 8;
      const bottom =
        Math.min(
          viewportBottom,
          navigation?.height ? navigation.top : viewportBottom,
        ) - 8;
      let rect = anchor.getBoundingClientRect();
      if (revealAnchor && (rect.top < top || rect.bottom > bottom)) {
        anchor.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        });
        rect = anchor.getBoundingClientRect();
      }
      const width = Math.min(Math.max(rect.width, 320), viewportWidth - 16);
      const left = Math.max(
        offsetX + 8,
        Math.min(rect.left, offsetX + viewportWidth - width - 8),
      );
      const above = Math.max(0, rect.top - top - 4);
      const below = Math.max(0, bottom - rect.bottom - 4);

      popup.style.inlineSize = `${width}px`;
      const contentHeight = Math.min(320, popup.scrollHeight + 2);
      const openAbove = below < contentHeight && above > below;
      const height = Math.min(320, openAbove ? above : below);
      popup.style.left = `${left}px`;
      popup.style.maxBlockSize = `${height}px`;
      popup.style.top = `${openAbove ? Math.max(top, rect.top - Math.min(height, contentHeight) - 4) : Math.max(top, rect.bottom + 4)}px`;
    }

    popup.showPopover();
    position(true);
    function reposition() {
      position();
    }
    function viewportResized() {
      position(true);
    }
    const observer = new ResizeObserver(() => {
      position(document.activeElement === anchor);
    });
    for (const element of [
      anchor,
      popup,
      anchor.form,
      anchor.closest("main"),
      header,
      bottomNavigation,
    ]) {
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", viewportResized);
    window.addEventListener("scroll", reposition, true);
    visual?.addEventListener("resize", viewportResized);
    visual?.addEventListener("scroll", reposition);
    return () => {
      observer.disconnect();
      popup.hidePopover();
      window.removeEventListener("resize", viewportResized);
      window.removeEventListener("scroll", reposition, true);
      visual?.removeEventListener("resize", viewportResized);
      visual?.removeEventListener("scroll", reposition);
    };
  }, [input, visible]);

  useLayoutEffect(() => {
    if (visible && highlighted)
      document
        .getElementById(`${listId}-${active}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, highlighted?.key, listId, visible]);

  function close() {
    setOpen(false);
    setQuery("");
    setDebounced("");
    setPage(1);
    setActive(-1);
  }

  function select(index: number) {
    const row = rows[index];
    if (!row) return;
    onSelect(row);
    if (!selectedOptionKeys) close();
  }

  function changePage(next: number) {
    input.current?.focus();
    setPage(next);
    setActive(-1);
  }

  return (
    <div
      className={styles.picker}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !visible || event.nativeEvent.isComposing)
          return;
        event.preventDefault();
        event.stopPropagation();
        input.current?.focus();
        close();
      }}
    >
      <label htmlFor={id}>{label}</label>
      <Input
        data-position-intake-search={intake || undefined}
        data-position-cell={article && !intake ? "article" : undefined}
        data-position-search={article && !intake ? "" : undefined}
        aria-keyshortcuts={article ? "F2" : undefined}
        id={id}
        ref={input}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        maxLength={160}
        disabled={disabled}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={visible ? listId : undefined}
        aria-activedescendant={
          visible && highlighted ? `${listId}-${active}` : undefined
        }
        placeholder={placeholder}
        value={visible ? query : (selected ?? "")}
        onFocus={(event) => {
          if (selected && !open) event.currentTarget.select();
        }}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setOpen(true);
          setQuery(event.currentTarget.value);
          setPage(1);
          setActive(-1);
        }}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey
          )
            return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (options.length) {
              setActive((previous) =>
                event.key === "ArrowDown"
                  ? Math.min(previous + 1, options.length - 1)
                  : previous < 0
                    ? options.length - 1
                    : Math.max(0, previous - 1),
              );
            }
          } else if (article && event.key === "F2") {
            event.preventDefault();
            setOpen(true);
          } else if ((visible || intake) && event.key === "Enter") {
            event.preventDefault();
            if (intake && event.repeat) return;
            if (!visible) setOpen(true);
            else if (!intake || active >= 0 || term)
              select(Math.max(active, 0));
          } else if (visible && event.key === "PageDown" && result?.hasMore) {
            event.preventDefault();
            changePage(page + 1);
          } else if (visible && event.key === "PageUp" && page > 1) {
            event.preventDefault();
            changePage(page - 1);
          }
        }}
      />
      <div className={styles.popup} popover="manual" ref={panel}>
        <p
          className={styles.status}
          role="status"
          hidden={Boolean(options.length && !error)}
        >
          {forbidden
            ? L(
                "Du hast keine Berechtigung für diese Suche.",
                "You do not have permission to use this search.",
              )
            : unavailable
              ? L(
                  "Diese Suche ist in diesem Projekt nicht verfügbar.",
                  "This search is unavailable in this project.",
                )
              : error
                ? L(
                    "Die Suche konnte nicht geladen werden.",
                    "Could not load search results.",
                  )
                : result
                  ? empty
                  : L("Suche läuft …", "Searching…")}
        </p>
        <ul
          className={styles.options}
          id={listId}
          role="listbox"
          aria-label={label}
          aria-multiselectable={selectedOptionKeys ? true : undefined}
          aria-busy={!result && !error}
        >
          {options.map(({ key, label: title, detail }, index) => (
            <li
              key={key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={selectedOptionKeys?.has(key) ?? index === active}
              data-active={index === active || undefined}
              data-choice-id={key}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => select(index)}
            >
              <strong>{title}</strong>
              {detail && <span>{detail}</span>}
              {selectedOptionKeys?.has(key) && (
                <span aria-hidden="true">{L("Ausgewählt", "Selected")}</span>
              )}
            </li>
          ))}
        </ul>
        {((error && !forbidden && !unavailable) ||
          page > 1 ||
          result?.hasMore) && (
          <div className={styles.actions}>
            {error && !forbidden && !unavailable && (
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => {
                  input.current?.focus();
                  resource.refresh();
                }}
              >
                {L("Erneut versuchen", "Retry")}
              </Button>
            )}
            {page > 1 && (
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => changePage(page - 1)}
              >
                {L("Zurück", "Previous")}
              </Button>
            )}
            {result?.hasMore && (
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => changePage(page + 1)}
              >
                {L("Weiter", "Next")}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
