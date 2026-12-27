"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import styles from "./disclosure.module.css";

type DisclosureOption = {
  id: string;
  label: string;
  status?: string;
  content: ReactNode;
};

export function DisclosureTabs({
  label,
  items,
  actions,
}: {
  label: string;
  items: readonly DisclosureOption[];
  actions?: ReactNode;
}) {
  const toolbarId = useId();
  const [active, setActive] = useState<string | null>(null);
  if (!items.length && !actions) return null;

  return (
    <div className={styles.listOptions}>
      <div className={styles.listOptionButtons} role="group" aria-label={label}>
        {items.map(({ id, label, status }) => (
          <button
            key={id}
            id={`${toolbarId}-${id}-trigger`}
            className={styles.listOptionButton}
            type="button"
            aria-expanded={active === id}
            aria-controls={`${toolbarId}-${id}`}
            onClick={() => setActive((current) => current === id ? null : id)}
          >
            {label}
            {status && <span className={styles.listOptionStatus}>{status}</span>}
            <ChevronDown className={styles.disclosureChevron} aria-hidden="true" />
          </button>
        ))}
        {actions && <div className={styles.listOptionActions}>{actions}</div>}
      </div>
      {items.map(({ id, content }) => (
        <div
          key={id}
          id={`${toolbarId}-${id}`}
          className={styles.listOptionPanel}
          role="region"
          aria-labelledby={`${toolbarId}-${id}-trigger`}
          hidden={active !== id}
        >
          {content}
        </div>
      ))}
    </div>
  );
}
