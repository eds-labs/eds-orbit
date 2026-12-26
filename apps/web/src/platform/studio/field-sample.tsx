import type { Ref } from "react";
import { cn } from "@/lib/utils";
import type { StudioSpan } from "../../../../../packages/studio/src/layout";
import styles from "./studio.module.css";

/** Present synthetic field text using Orbit's field appearance without adding a control. */
export function StudioFieldSample({
  label,
  value,
  helpText,
  required,
  span,
  className,
  ref,
}: {
  label: string;
  value: string;
  helpText?: string;
  required: boolean;
  span?: StudioSpan;
  className?: string;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      className={cn(styles.sampleField, className)}
      data-studio-field-sample=""
      data-span={span}
      ref={ref}
    >
      <span className="field-label">
        {label}
        {required ? " *" : ""}
      </span>
      <span className={cn("input", styles.sampleValue)}>{value}</span>
      {helpText && <span className={styles.sampleHelp}>{helpText}</span>}
    </div>
  );
}
