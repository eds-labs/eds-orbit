"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { businessGroupIcon } from "./navigation-icons";
import { labels, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { mediaQueries } from "@/platform/design-tokens/tokens.generated";
import {
  collapseStorageKey,
  readOpenGroups,
  writeOpenGroups,
  type NavCollapseScope,
} from "./nav-collapse";
import type { NavGroup } from "./nav-groups";
import type { NavigationCounts } from "./nav-counts";
import type { Route } from "./routes";
import "./sidebar-nav.css";

export type SidebarNavProps = {
  groups: readonly NavGroup[];
  activeKey: string | undefined;
  activeGroupId?: string;
  hrefOf: (route: Route) => string;
  badges?: Readonly<Record<string, number>>;
  navCounts?: NavigationCounts;
  urgent?: ReadonlySet<string>;
  locale: Locale;
  scope: NavCollapseScope;
  /** The actual location, including detail paths; polling is not navigation. */
  navigationKey: string;
  compact?: boolean;
  onNavigate?: () => void;
  idPrefix?: string;
};

export function NavBadge({
  count,
  urgent,
  locale,
}: {
  count: number;
  urgent: boolean;
  locale: Locale;
}) {
  if (count <= 0) return null;
  const text = labels[locale];
  return (
    <span className={cn("nav-badge", urgent && "nav-badge-warning")}>
      {urgent && (
        <span className="nav-badge-mark" aria-hidden="true">
          !
        </span>
      )}
      {count}
      <span className="sr-only">{` ${text.navToDo}${urgent ? `, ${text.navUrgent}` : ""}`}</span>
    </span>
  );
}

/** Business areas disclose real destination links; no nested module accordion. */
export function SidebarNav({
  groups,
  activeKey,
  activeGroupId,
  hrefOf,
  badges = {},
  navCounts,
  urgent = new Set(),
  locale,
  scope,
  navigationKey,
  compact = false,
  onNavigate,
  idPrefix = "workspace",
}: SidebarNavProps) {
  const scopeKey = collapseStorageKey(scope);
  const [stored, setStored] = useState(() => ({
    key: scopeKey,
    open: new Set(activeGroupId ? [activeGroupId] : []),
  }));
  const location = useRef<{
    scopeKey: string;
    navigationKey: string;
    activeGroupId?: string;
  } | null>(null);
  const [desktop, setDesktop] = useState(false);
  const [flyout, setFlyout] = useState<{
    id: string;
    top: number;
    left: number;
  } | null>(null);
  const nav = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const isCompact = compact && desktop;
  const openIds =
    stored.key === scopeKey
      ? stored.open
      : new Set(activeGroupId ? [activeGroupId] : []);

  useEffect(() => {
    const media = window.matchMedia(mediaQueries["orbit-shell-desktop"]);
    const update = () => setDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const previous = location.current;
    if (
      previous?.scopeKey === scopeKey &&
      previous.navigationKey === navigationKey &&
      (previous.activeGroupId || !activeGroupId)
    )
      return;
    location.current = { scopeKey, navigationKey, activeGroupId };
    setStored((old) => {
      const open =
        previous?.scopeKey === scopeKey && old.key === scopeKey
          ? new Set(old.open)
          : readOpenGroups(scope, activeGroupId);
      if (activeGroupId) open.add(activeGroupId);
      writeOpenGroups(scope, open);
      return { key: scopeKey, open };
    });
    setFlyout(null);
  }, [scopeKey, navigationKey, activeGroupId, scope]);

  useEffect(() => {
    setFlyout(null);
  }, [isCompact]);
  useEffect(() => {
    if (!flyout) return;
    panel.current?.querySelector<HTMLAnchorElement>("a[href]")?.focus();
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setFlyout(null);
    };
    const resize = () => setFlyout(null);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", resize);
    // Scrolling the rail must not leave the popup attached to the wrong icon.
    const sidebar = nav.current?.closest(".sidebar");
    sidebar?.addEventListener("scroll", resize);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", resize);
      sidebar?.removeEventListener("scroll", resize);
    };
  }, [flyout]);

  const closeFlyout = () => {
    setFlyout(null);
    trigger.current?.focus();
  };
  const panelKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      closeFlyout();
      return;
    }
    if (event.key !== "Tab") return;
    const links = [
      ...(panel.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? []),
    ];
    if (event.shiftKey && event.target === links[0]) {
      event.preventDefault();
      closeFlyout();
    } else if (!event.shiftKey && event.target === links.at(-1)) {
      event.preventDefault();
      const focusable = [
        ...document.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),select:not([disabled]),input:not([disabled]),[tabindex="0"]',
        ),
      ].filter(
        (el) => el.getClientRects().length && !panel.current?.contains(el),
      );
      const next = focusable[focusable.indexOf(trigger.current!) + 1];
      setFlyout(null);
      (next ?? trigger.current)?.focus();
    }
  };
  const navigate = () => {
    setFlyout(null);
    onNavigate?.();
  };
  const count = (route: Route) => {
    const definition = route.nav?.count,
      value = navCounts?.[route.key];
    if (!definition || !value || (value.complete && value.total === 0))
      return null;
    return (
      <span
        className="nav-badge nav-inventory-count"
        title={definition.label(value.total, value.complete, locale)}
      >
        <span aria-hidden="true">
          {value.complete ? value.total : value.total ? `${value.total}+` : "?"}
        </span>
        <span className="sr-only">{` ${definition.label(value.total, value.complete, locale)}`}</span>
      </span>
    );
  };
  const link = (route: Route, top = false, compactTop = false) => {
    const Icon = route.nav!.icon,
      active = route.key === activeKey;
    return (
      <Link
        key={route.key}
        href={hrefOf(route)}
        onClick={navigate}
        className={cn(
          top ? "nav-link" : "nav-sub-link",
          active && "nav-active",
        )}
        aria-current={active ? "page" : undefined}
        title={compactTop ? route.nav!.label[locale] : undefined}
      >
        {top && <Icon aria-hidden="true" />}
        <span className={cn("nav-entry-label", compactTop && "sr-only")}>
          {route.nav!.label[locale]}
        </span>
        <NavBadge
          count={badges[route.key] ?? 0}
          urgent={urgent.has(route.key)}
          locale={locale}
        />
        {count(route)}
      </Link>
    );
  };
  const currentFlyout = isCompact
    ? groups.find((group) => group.id === flyout?.id)
    : undefined;
  return (
    <>
      <nav
        ref={nav}
        aria-label={locale === "de" ? "Arbeitsbereich" : "Workspace"}
        className={cn("business-nav", isCompact && "business-nav-compact")}
      >
        {groups
          .filter((group) => group.entries.length)
          .map((group) => {
            if (group.id === "top")
              return (
                <div key="top" className="nav-top">
                  {group.entries.map((route) => link(route, true, isCompact))}
                </div>
              );
            const open = isCompact
              ? flyout?.id === group.id
              : openIds.has(group.id);
            const listId = `${idPrefix}-nav-group-${group.id}`;
            const Icon = businessGroupIcon(
              group.id,
              group.entries[0]!.nav!.icon,
            );
            const active = activeGroupId === group.id;
            // Different destinations can count different things. Never add them.
            const counted = group.entries.filter(
              (route) => (badges[route.key] ?? 0) > 0,
            );
            const attentionRoute =
              counted.length === 1 ? counted[0] : undefined;
            const attention = attentionRoute ? badges[attentionRoute.key]! : 0;
            return (
              <div
                key={group.id}
                className={cn("nav-group", active && "nav-group-current")}
              >
                <button
                  type="button"
                  className="nav-group-head"
                  aria-expanded={open}
                  aria-controls={listId}
                  title={
                    isCompact ? (group.label?.[locale] ?? group.id) : undefined
                  }
                  onKeyDown={(event) => {
                    if (isCompact && event.key === "Escape") {
                      event.preventDefault();
                      closeFlyout();
                    }
                    if (event.key === "ArrowRight" && !open) {
                      event.preventDefault();
                      event.currentTarget.click();
                    }
                  }}
                  onClick={(event) => {
                    if (isCompact) {
                      trigger.current = event.currentTarget;
                      const rect = event.currentTarget.getBoundingClientRect();
                      setFlyout(
                        open
                          ? null
                          : {
                              id: group.id,
                              top: Math.max(
                                12,
                                Math.min(rect.top, window.innerHeight - 280),
                              ),
                              left: rect.right + 12,
                            },
                      );
                    } else {
                      const next = new Set(openIds);
                      if (!next.delete(group.id)) next.add(group.id);
                      setStored({ key: scopeKey, open: next });
                      writeOpenGroups(scope, next);
                    }
                  }}
                >
                  <Icon aria-hidden="true" />
                  <span
                    className={cn("nav-group-label", isCompact && "sr-only")}
                  >
                    {group.label?.[locale] ?? group.id}
                  </span>
                  {!open && (
                    <NavBadge
                      count={attention}
                      urgent={Boolean(
                        attentionRoute && urgent.has(attentionRoute.key),
                      )}
                      locale={locale}
                    />
                  )}
                  {!isCompact && (
                    <ChevronDown
                      className="nav-group-chevron"
                      aria-hidden="true"
                    />
                  )}
                </button>
                {!isCompact && (
                  <ul id={listId} className="nav-group-list" hidden={!open}>
                    {open &&
                      group.entries.map((route) => (
                        <li key={route.key}>{link(route)}</li>
                      ))}
                  </ul>
                )}
                {isCompact && !open && <div id={listId} hidden />}
              </div>
            );
          })}
      </nav>
      {currentFlyout &&
        flyout &&
        createPortal(
          <div
            ref={panel}
            id={`${idPrefix}-nav-group-${currentFlyout.id}`}
            className="business-nav-flyout"
            style={{
              top: flyout.top,
              left: flyout.left,
              maxHeight: `calc(100dvh - ${flyout.top + 12}px)`,
            }}
            onKeyDown={panelKeys}
            onBlur={(event) => {
              if (
                event.relatedTarget instanceof Node &&
                !event.currentTarget.contains(event.relatedTarget) &&
                event.relatedTarget !== trigger.current
              )
                setFlyout(null);
            }}
          >
            <div className="business-nav-flyout-title">
              {currentFlyout.label?.[locale] ?? currentFlyout.id}
            </div>
            <ul className="nav-group-list">
              {currentFlyout.entries.map((route) => (
                <li key={route.key}>{link(route)}</li>
              ))}
            </ul>
          </div>,
          document.body,
        )}
    </>
  );
}
