import { Children, isValidElement, type ReactNode } from "react";
import type { Locale } from "@/lib/i18n";
import type { StudioTableFilterState } from "../../../../../packages/studio/src/table";

/** Place existing, keyed domain controls without changing their form or query contracts. */
export function StudioNativeFilters({ filters, locale, groupClassName, renderAdditional, children }: {
  filters?: readonly StudioTableFilterState[];
  locale: Locale;
  groupClassName?: string;
  renderAdditional?: (controls: ReactNode[], hasPrimary: boolean) => ReactNode;
  children: ReactNode;
}) {
  if (!filters) return children;
  const ids = new Set(filters.map(({ id }) => id));
  const controls = new Map<string, ReactNode>();
  const rest: ReactNode[] = [];
  Children.forEach(children, (child) => {
    if (isValidElement(child) && typeof child.key === "string" && ids.has(child.key)) {
      controls.set(child.key, child);
    } else rest.push(child);
  });
  const primary: ReactNode[] = [];
  const additional: ReactNode[] = [];
  for (const { id, visible } of filters) {
    const control = controls.get(id);
    if (!control) continue;
    (visible ? primary : additional).push(control);
  }
  const additionalControls = additional.length === 0
    ? null
    : renderAdditional
      ? renderAdditional(additional, primary.length > 0)
      : (
        <details className="col-span-full min-w-0">
          <summary>{locale === "de" ? "Weitere Filter" : "More filters"}</summary>
          <div className={groupClassName}>{additional}</div>
        </details>
      );
  return (
    <>
      {primary}
      {additionalControls}
      {Children.toArray(rest)}
    </>
  );
}
