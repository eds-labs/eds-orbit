import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import styles from "./disclosure.module.css";

export function Disclosure({
  title,
  children,
  className,
  ...details
}: Omit<ComponentPropsWithoutRef<"details">, "title" | "children"> & {
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <details {...details} data-disclosure-style="custom" className={className ? `${styles.disclosure} ${className}` : styles.disclosure}>
      <summary>
        <span>{title}</span>
        <ChevronDown className={styles.disclosureChevron} aria-hidden="true" />
      </summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}
