import type { ComponentProps } from "react";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import { Disclosure } from "@/components/ui/disclosure";
import styles from "./inventory.module.css";

export function ArticleGroupFilters({
  filters,
  locale,
  groupClassName,
  children,
}: Omit<ComponentProps<typeof StudioNativeFilters>, "renderAdditional">) {
  return (
    <StudioNativeFilters
      filters={filters}
      locale={locale}
      renderAdditional={(controls, hasPrimary) =>
        hasPrimary ? (
          <Disclosure
            className={styles.optionalFilterFields}
            title={locale === "de" ? "Optionale Filterfelder" : "Optional filter fields"}
          >
            <div className={groupClassName}>{controls}</div>
          </Disclosure>
        ) : controls
      }
    >
      {children}
    </StudioNativeFilters>
  );
}
