"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import type { SalesLineTotalsView } from "../../../../../packages/schemas/src/sales-line";
import type { Choice } from "./offer-draft";
import type { Localize } from "./offer-suggestions";
import { focusSalesPositionQuantity } from "./sales-position-editor";
import { SalesPositionIntake } from "./sales-position-intake";

export const salesDraftSaveKeys = "Control+S Meta+S";

export function handleSalesDraftSaveShortcut(
  event: KeyboardEvent<HTMLElement>,
  form: HTMLFormElement | null,
  submitter: HTMLButtonElement | null,
) {
  if (
    !form ||
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    event.altKey ||
    event.shiftKey ||
    event.key.toLowerCase() !== "s" ||
    !(event.target instanceof Element) ||
    event.target.closest("form") !== form
  )
    return;
  const dialog = event.target.closest("dialog, [role=dialog]");
  if (dialog && form.contains(dialog)) return;
  event.preventDefault();
  if (
    !event.repeat &&
    submitter?.form === form &&
    !submitter.matches(":disabled")
  )
    form.requestSubmit(submitter);
}

type PositionIdentity = { id: string; source: string };

export function useSalesDraftIntake<Row extends PositionIdentity>({
  base,
  rows,
  limit,
  initialPlaceholder,
  disabled,
  createLine,
  changeLines,
  quote,
  L,
}: {
  base: string | null;
  rows: Row[];
  limit: number;
  initialPlaceholder: boolean;
  disabled: boolean;
  createLine: (choice: Choice) => Row;
  changeLines: (lines: Row[]) => void;
  quote?: SalesLineTotalsView | null;
  L: Localize;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState(() => new Map<string, Choice>());
  const remaining = limit - rows.length + Number(initialPlaceholder);

  function insertArticles(selected: readonly Choice[]) {
    if (disabled || selected.length > remaining) return;
    const added = selected.map(createLine);
    const [first] = added;
    if (!first) return;
    setPicked((previous) => {
      const current = new Map(selected.map((choice) => [choice.value, choice]));
      for (const { source } of rows) {
        const choice = previous.get(source);
        if (choice && !current.has(source)) current.set(source, choice);
      }
      return current;
    });
    changeLines(initialPlaceholder ? added : [...rows, ...added]);
    focusSalesPositionQuantity(searchRef.current, first.id);
  }

  return {
    picked,
    fastEntry: {
      searchRef,
      toolbar: (
        <SalesPositionIntake
          base={base}
          remaining={remaining}
          disabled={disabled}
          onInsert={insertArticles}
          inputRef={searchRef}
          L={L}
        />
      ),
      secondaryAmount: (_line: Row, index: number) => {
        const amount = quote?.lines[index]?.tax;
        return amount === undefined ? null : (
          <span>
            {L("Steuer", "Tax")}: {amount} {quote?.currency}
          </span>
        );
      },
    },
  };
}
