"use client";

import Link from "next/link";
import { ChevronDown, Settings } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import type { NavGroup } from "./nav-groups";
import type { Route } from "./routes";
import { NavBadge } from "./sidebar-nav";
import "./module-navigation.css";

/** Links use the feature-specific routes chosen by the shell, including expert views. */
export function ModuleNavigation({
  group,
  activeKey,
  hrefOf,
  locale,
  counts,
  urgent,
}: {
  group: NavGroup;
  activeKey?: string;
  hrefOf: (route: Route) => string;
  locale: Locale;
  counts: Readonly<Record<string, number>>;
  urgent: ReadonlySet<string>;
}) {
  const name = group.label?.[locale] ?? group.id;
  const settings = group.settingsHref && (
    <Link className="module-settings-link" href={group.settingsHref}>
      <Settings size={16} aria-hidden="true" />
      {locale === "de" ? `Einstellungen für ${name}` : `${name} settings`}
    </Link>
  );
  function entryLink(entry: Route) {
    return (
      <Link
        key={entry.key}
        href={hrefOf(entry)}
        aria-current={entry.key === activeKey ? "page" : undefined}
      >
        {entry.nav!.label[locale]}
        <NavBadge
          count={counts[entry.key] ?? 0}
          urgent={urgent.has(entry.key)}
          locale={locale}
        />
      </Link>
    );
  }
  const direct: Route[] = [];
  const sections = new Map<string, { label: string; entries: Route[] }>();
  for (const entry of group.entries) {
    const section = entry.nav?.section;
    if (!section) {
      direct.push(entry);
      continue;
    }
    const node = sections.get(section.id) ?? {
      label: section.label[locale],
      entries: [],
    };
    node.entries.push(entry);
    sections.set(section.id, node);
  }
  const links = (
    <>
      {direct.map(entryLink)}
      {Array.from(sections, ([key, section]) => (
        <details
          key={key}
          className="module-nav-section"
          open={section.entries.some((entry) => entry.key === activeKey)}
        >
          <summary>
            {section.label}
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="module-nav-section-links">
            {section.entries.map(entryLink)}
          </div>
        </details>
      ))}
    </>
  );
  const current = group.entries.find((r) => r.key === activeKey)?.nav?.label[
    locale
  ];
  const title =
    locale === "de" ? `Modulnavigation: ${name}` : `Module navigation: ${name}`;
  return (
    <nav className="module-navigation" aria-label={title}>
      <div className="module-nav-list">
        {links}
        {settings}
      </div>
      {group.entries.length > 0 && (
        <details className="module-nav-disclosure">
          <summary>
            {name}
            {current && name !== current ? ` · ${current}` : ""}
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="module-nav-links">
            {links}
            {settings}
          </div>
        </details>
      )}
    </nav>
  );
}
