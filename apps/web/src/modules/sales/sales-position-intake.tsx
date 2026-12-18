"use client";

import { ListChecks, Plus, X } from "lucide-react";
import { useId, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/primitives";
import type { Choice } from "./offer-draft";
import type { Localize } from "./offer-suggestions";
import { SalesArticlePicker } from "./sales-article-picker";
import styles from "./sales-position-intake.module.css";

export function SalesPositionIntake({
  base,
  remaining,
  disabled,
  onInsert,
  inputRef,
  L,
}: {
  base: string | null;
  remaining: number;
  disabled?: boolean;
  onInsert: (choices: readonly Choice[]) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  L: Localize;
}) {
  const localInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localInput;
  const modeButton = useRef<HTMLButtonElement>(null);
  const [multiple, setMultiple] = useState(false);
  const [staged, setStaged] = useState<Choice[]>([]);
  const selectedKeys = new Set(staged.map(({ value }) => value));
  const statusId = useId();
  const unavailable = disabled || !base;
  const exceedsLimit = staged.length > remaining;
  const full = remaining <= 0 || (multiple && staged.length >= remaining);
  const searchLabel = multiple
    ? L("Artikel für die Auswahl suchen", "Search items to select")
    : L("Artikel suchen und hinzufügen", "Search and add item");
  const selectionStatus = exceedsLimit
    ? L(
        `${staged.length} Artikel ausgewählt. ${staged.length - remaining} aus der Auswahl entfernen.`,
        `${staged.length} selected. Remove ${staged.length - remaining} to insert.`,
      )
    : L(
        `${staged.length} Artikel ausgewählt. ${remaining - staged.length} weitere möglich.`,
        `${staged.length} selected. Room for ${remaining - staged.length} more.`,
      );

  function select(choice: Choice) {
    if (unavailable) return;
    if (!multiple) {
      if (remaining > 0) onInsert([choice]);
      return;
    }
    setStaged((current) =>
      current.some(({ value }) => value === choice.value)
        ? current.filter(({ value }) => value !== choice.value)
        : current.length < remaining
          ? [...current, choice]
          : current,
    );
  }

  function changeMode() {
    setStaged([]);
    setMultiple((current) => !current);
    input.current?.focus();
  }

  function insertSelection() {
    if (unavailable || !staged.length || exceedsLimit) return;
    onInsert(staged);
    setStaged([]);
    setMultiple(false);
  }

  return (
    <div
      className={styles.intake}
      data-testid="sales-position-intake"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !multiple
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        modeButton.current?.focus();
      }}
    >
      <div className={styles.controls}>
        <SalesArticlePicker
          base={base}
          label={searchLabel}
          inputRef={input}
          disabled={unavailable || remaining <= 0}
          intake
          selectedOptionKeys={multiple ? selectedKeys : undefined}
          describedBy={full || multiple ? statusId : undefined}
          onSelect={select}
          L={L}
        />
        <Button
          ref={modeButton}
          type="button"
          variant="outline"
          size="sm"
          disabled={unavailable || (remaining <= 0 && !multiple)}
          onClick={changeMode}
        >
          {multiple ? (
            <X size={16} aria-hidden="true" />
          ) : (
            <ListChecks size={16} aria-hidden="true" />
          )}
          {multiple
            ? L("Auswahl abbrechen", "Cancel selection")
            : L("Mehrere Artikel auswählen", "Select multiple items")}
        </Button>
        {multiple && (
          <Button
            type="button"
            size="sm"
            onClick={insertSelection}
            disabled={unavailable || exceedsLimit || staged.length === 0}
          >
            <Plus size={16} aria-hidden="true" />
            {L("Ausgewählte Artikel einfügen", "Insert selected items")}
          </Button>
        )}
      </div>
      {(multiple || full) && (
        <p id={statusId} role="status" className={styles.status}>
          {multiple
            ? selectionStatus
            : L("Alle Positionen belegt.", "The line limit has been reached.")}
        </p>
      )}
      {multiple && staged.length > 0 && (
        <ul
          className={styles.selection}
          aria-label={L("Ausgewählte Artikel", "Selected items")}
        >
          {staged.map(({ value, label }) => (
            <li key={value} className={styles.item}>
              <span>{label}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={L(
                  `${label} aus Auswahl entfernen`,
                  `Remove ${label} from selection`,
                )}
                onClick={() => {
                  setStaged((current) =>
                    current.filter((entry) => entry.value !== value),
                  );
                  input.current?.focus();
                }}
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
