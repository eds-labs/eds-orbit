"use client";

import { ChevronDown, CircleAlert, Ellipsis } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type Ref } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { MasterDetailControls } from "@/platform/ui/master-detail-workspace";
import { Button } from "@/components/ui/primitives";
import styles from "./document-header.module.css";

const kinds = {
  order: ["Auftrag", "Order"],
  delivery: ["Lieferschein", "Delivery note"],
  offer: ["Angebot", "Offer"],
  invoice: ["Rechnung", "Invoice"],
};
const sections = {
  edit: ["Bearbeiten", "Edit"],
  followup: ["Folgebelege", "Follow-up documents"],
  output: ["Ausgabe", "Output"],
  more: ["Weitere Aktionen", "More actions"],
};

type Props = {
  kind: keyof typeof kinds;
  reference: string;
  customer?: string | null;
  headingRef?: Ref<HTMLHeadingElement>;
  quick: boolean;
  badges?: ReactNode;
  facts: { label: string; value: ReactNode }[];
  primary?: ReactNode;
  blocker?: ReactNode;
  openRecord?: ReactNode;
  links?: ReactNode;
  groups?: { id: keyof typeof sections; content: ReactNode }[];
  studio?: ReactNode;
  initiallyExpanded?: boolean;
};

export function DocumentHeader({
  kind,
  reference,
  customer,
  headingRef,
  quick,
  badges,
  facts,
  primary,
  blocker,
  openRecord,
  links,
  groups,
  studio,
  initiallyExpanded = false,
}: Props) {
  const { locale } = useWorkspace();
  const lang = locale === "de" ? 0 : 1;
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const controls = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <header
      className={styles.header}
      data-testid="sales-document-header"
      data-kind={kind}
      data-quick={quick}
      aria-label={kinds[kind][lang]}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          expanded &&
          !event.defaultPrevented &&
          event.target instanceof Element &&
          !event.target.closest(
            'dialog, [role="dialog"], [role="listbox"], [role="menu"]',
          ) &&
          event.currentTarget.contains(event.target)
        ) {
          event.stopPropagation();
          setExpanded(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className={styles.top}>
        <div className={styles.identity}>
          <div className={styles.title}>
            <h2 ref={headingRef} tabIndex={-1}>
              {reference}
            </h2>
            {badges}
          </div>
          {customer && <div className={styles.customer}>{customer}</div>}
        </div>
        <div className={styles.actions}>
          <div className={styles.primary} data-testid="sales-document-primary">
            {primary}
          </div>
          {openRecord}
          <Button
            type="button"
            ref={trigger}
            className={styles.more}
            variant="outline"
            size="sm"
            aria-label={sections.more[lang]}
            aria-expanded={expanded}
            aria-controls={controls}
            data-testid="sales-document-more"
            onClick={() => setExpanded(!expanded)}
          >
            <span>{sections.more[lang]}</span>{" "}
            <ChevronDown className={styles.chevron} aria-hidden="true" />
            <Ellipsis className={styles.ellipsis} aria-hidden="true" />
          </Button>
          {quick && <MasterDetailControls />}
        </div>
      </div>
      <div className={styles.summary}>
        <dl className={styles.facts}>
          {facts.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
        {!links && <div className={styles.studio}>{studio}</div>}
      </div>
      {blocker && (
        <div
          role="status"
          data-testid="sales-document-blocker"
          className={styles.blocker}
        >
          <CircleAlert size={16} aria-hidden="true" />
          <div>{blocker}</div>
        </div>
      )}
      {/* Keep native dialogs, in-flight operations and retry controls mounted. */}
      <div id={controls} hidden={!expanded} className={styles.groups}>
        {groups?.map(({ id, content }) => (
          <div
            key={id}
            role="group"
            aria-label={sections[id][lang]}
            className={styles.group}
            data-action-group={id}
          >
            <span>{sections[id][lang]}</span>
            <div className={styles.items}>{content}</div>
          </div>
        ))}
      </div>
      {links && (
        <div className={styles.secondary}>
          {links}
          <div className={styles.studio}>{studio}</div>
        </div>
      )}
    </header>
  );
}
