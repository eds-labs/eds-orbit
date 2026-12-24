import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import styles from "./inventory.module.css";

export function ArticleListDisclosure({
  title,
  children,
}: {
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className={styles.listDisclosure}>
      <summary>
        <span>{title}</span>
        <ChevronDown className={styles.disclosureChevron} aria-hidden="true" />
      </summary>
      <div className={styles.disclosureBody}>{children}</div>
    </details>
  );
}
