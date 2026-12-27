import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import styles from "./disclosure.module.css";

export function Disclosure({
  title,
  children,
  className,
  density = "default",
  ...details
}: Omit<ComponentPropsWithoutRef<"details">, "title" | "children"> & {
  title: ReactNode;
  children: ReactNode;
  density?: "default" | "compact";
}) {
  return (
    <details
      {...details}
      data-disclosure-style="custom"
      data-density={density === "compact" ? density : undefined}
      className={className ? `${styles.disclosure} ${className}` : styles.disclosure}
    >
      <summary>
        <span>{title}</span>
        <ChevronDown className={styles.disclosureChevron} aria-hidden="true" />
      </summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}
