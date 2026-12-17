import type { ReactNode, Ref } from "react";
import styles from "./followup-review.module.css";

/** Keep the review summary visible while longer source and position details fold away. */
export function FollowupReview({
  summary,
  details,
  detailsLabel,
  initiallyExpanded = false,
  detailsRef,
}: {
  summary: ReactNode;
  details: ReactNode;
  detailsLabel: string;
  initiallyExpanded?: boolean;
  detailsRef?: Ref<HTMLDetailsElement>;
}) {
  return (
    <div className={styles.review}>
      <div className={styles.summary}>{summary}</div>
      {details != null && (
        <details
          ref={detailsRef}
          open={initiallyExpanded || undefined}
          className={styles.details}
        >
          <summary>{detailsLabel}</summary>
          <div className={styles.content}>{details}</div>
        </details>
      )}
    </div>
  );
}

export function FollowupMetrics({
  items,
}: {
  items: ReadonlyArray<{ label: string; value: ReactNode }>;
}) {
  return (
    <dl className={styles.metrics}>
      {items.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
