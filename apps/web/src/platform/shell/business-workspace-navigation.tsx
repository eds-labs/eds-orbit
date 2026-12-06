"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { BUSINESS_WORKSPACES } from "../../../../../packages/module-contracts/src/catalog";
import { useWorkspace } from "@/components/workspace-context";
import { businessWorkspaceEntries } from "./nav-groups";
import { useShell } from "./shell-context";
import styles from "./business-workspace-navigation.module.css";

export function BusinessWorkspaceNavigation({
  activeKey,
}: {
  activeKey: string;
}) {
  const { locale } = useWorkspace();
  const { modules, hrefOf } = useShell();
  const routes = modules
    .filter((module) => module.enabled)
    .flatMap((module) => module.nav);
  const active = routes.find((route) => route.key === activeKey)?.nav;
  if (!active?.workspace) return null;
  const choices = businessWorkspaceEntries(routes, active.workspace.id);
  if (choices.length < 2) return null;

  const name = BUSINESS_WORKSPACES[active.workspace.id].label[locale];
  const links = choices.map((route) => (
    <li key={route.key}>
      <Link
        href={hrefOf(route.key)}
        aria-current={route.key === activeKey ? "page" : undefined}
      >
        {route.nav?.label[locale]}
      </Link>
    </li>
  ));
  return (
    <nav className={styles.navigation} aria-label={name}>
      <ul className={styles.desktop}>{links}</ul>
      <details className={styles.mobile}>
        <summary>
          {active.label[locale]}
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ul>{links}</ul>
      </details>
    </nav>
  );
}
