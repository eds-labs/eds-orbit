"use client";

import { useState } from "react";
import { Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import type { OfferRelationSuggestions } from "../../../../../packages/schemas/src/inventory-relations";
import styles from "./offer-editor.module.css";

export type OfferReference = { itemId: string } | { articleId: string };
export type Localize = (de: string, en: string) => string;
type Suggestion = OfferRelationSuggestions["items"][number];
type Option = Suggestion["options"][number];

export type SuggestedSelection = {
  source: string;
  location: string;
  label: string;
  sku?: string;
  unit: string;
};

export function offerReference(source: string): OfferReference | null {
  const [kind, id] = source.split(":");
  if (!id) return null;
  return kind === "stock" ? { itemId: id } : { articleId: id };
}

export function offerReferenceQuery(
  reference: OfferReference,
  language: string,
) {
  return new URLSearchParams({
    ...reference,
    ...(language ? { contentLanguage: language } : {}),
  });
}

function selectedItem(item: Suggestion, option: Option): SuggestedSelection {
  const { itemId, articleId, location } = option;
  return {
    source: itemId
      ? `stock:${itemId}`
      : `${location === null ? "article" : "bundle"}:${articleId}`,
    location: location ?? "",
    label: `${item.sku} · ${item.name}`,
    unit: item.unit,
  };
}

const relationLabels = {
  accessory: ["Zubehör", "Accessory"],
  spare_part: ["Ersatzteil", "Spare part"],
  alternative: ["Alternative", "Alternative"],
  cross_sell: ["Zusätzliche Empfehlung", "Additional recommendation"],
  up_sell: ["Höher positionierte Empfehlung", "Higher-tier recommendation"],
  compatible: ["Kompatibilität hinterlegt", "Compatibility recorded"],
} as const;

function SuggestionRow({
  item,
  added,
  disabled,
  addDisabled,
  add,
  replace,
  L,
}: {
  item: Suggestion;
  added: (selection: SuggestedSelection) => boolean;
  disabled: boolean;
  addDisabled: boolean;
  add: (selection: SuggestedSelection) => void;
  replace: (selection: SuggestedSelection) => void;
  L: Localize;
}) {
  const [selected, setSelected] = useState("");
  const choice =
    item.options.length === 1
      ? item.options[0]
      : item.options[Number(selected) - 1];
  const selection = choice ? selectedItem(item, choice) : null;
  const canAdd = item.reasons.some(
    ({ kind }) =>
      kind === "accessory" || kind === "spare_part" || kind === "cross_sell",
  );
  const canReplace = item.reasons.some(
    ({ kind }) => kind === "alternative" || kind === "up_sell",
  );
  const alreadyAdded = selection && added(selection);
  return (
    <li className={styles.suggestion}>
      <div>
        <strong>{item.name}</strong> · {item.sku}
        <p>
          {item.reasons
            .map(
              ({ kind, origin }) =>
                L(relationLabels[kind][0], relationLabels[kind][1]) +
                (origin === "group"
                  ? ` (${L("Variantengruppe", "variant group")})`
                  : ""),
            )
            .join(" · ")}
        </p>
      </div>
      {(canAdd || canReplace) &&
        (item.options.length ? (
          <div className={styles.actions}>
            {item.options.length > 1 ? (
              <label>
                {L(`Lager für ${item.name}`, `Location for ${item.name}`)}
                <select
                  className="input"
                  value={selected}
                  disabled={disabled}
                  onChange={(event) => setSelected(event.currentTarget.value)}
                >
                  <option value="">
                    {L("Lager wählen", "Choose a location")}
                  </option>
                  {item.options.map((option, index) => (
                    <option
                      key={`${option.itemId ?? option.articleId}:${option.location}`}
                      value={String(index + 1)}
                    >
                      {option.location ??
                        L("Ohne Lagerposition", "Without stock position")}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              choice?.location && <span>{choice.location}</span>
            )}
            {canAdd && (
              <Button
                type="button"
                variant="outline"
                aria-label={L(`${item.name} hinzufügen`, `Add ${item.name}`)}
                disabled={
                  disabled || addDisabled || !selection || Boolean(alreadyAdded)
                }
                onClick={() => selection && add(selection)}
              >
                {alreadyAdded
                  ? L("Hinzugefügt", "Added")
                  : L("Hinzufügen", "Add")}
              </Button>
            )}
            {canReplace && (
              <Button
                type="button"
                variant="outline"
                aria-label={L(
                  `Ersetzung durch ${item.name} prüfen`,
                  `Review replacement with ${item.name}`,
                )}
                disabled={disabled || !selection}
                onClick={() => selection && replace(selection)}
              >
                {L("Ersetzung prüfen", "Review replacement")}
              </Button>
            )}
          </div>
        ) : (
          <p>
            {L(
              "Derzeit nicht für dieses Angebot auswählbar.",
              "Currently unavailable for selection in this offer.",
            )}
          </p>
        ))}
    </li>
  );
}

export function OfferSuggestions({
  base,
  reference,
  language,
  disabled,
  addDisabled,
  added,
  add,
  replace,
  L,
}: {
  base: string;
  reference: OfferReference;
  language: string;
  disabled: boolean;
  addDisabled: boolean;
  added: (selection: SuggestedSelection) => boolean;
  add: (selection: SuggestedSelection) => void;
  replace: (selection: SuggestedSelection) => void;
  L: Localize;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const query = offerReferenceQuery(reference, language);
  if (page > 1) query.set("page", String(page));
  const path = open ? `${base}/offer-relations?${query}` : null;
  const suggestions = useResource<OfferRelationSuggestions>(path);
  const current = suggestions.path === path ? suggestions.data : null;
  return (
    <details
      className={styles.suggestions}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{L("Artikelvorschläge", "Related items")}</summary>
      {open &&
        (current ? (
          current.items.length ? (
            <ul className={styles.suggestionsList}>
              {current.items.map((item) => (
                <SuggestionRow
                  key={`${path}:${item.articleId}:${item.options.map(({ itemId, location }) => `${itemId}:${location}`).join(",")}`}
                  {...{ item, added, disabled, addDisabled, add, replace, L }}
                />
              ))}
            </ul>
          ) : (
            <p>
              {L(
                "Keine Artikelvorschläge für diese Position.",
                "No related items for this line.",
              )}
            </p>
          )
        ) : suggestions.error && suggestions.errorPath === path ? (
          <ResourceError
            error={suggestions.error}
            retry={suggestions.refresh}
          />
        ) : (
          <Loading />
        ))}
      {open && (page > 1 || (current && current.pageSize < current.total)) && (
        <div
          className={styles.actions}
          role="group"
          aria-label={L("Seiten der Artikelvorschläge", "Related item pages")}
        >
          <Button
            type="button"
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage((value) => value - 1)}
          >
            {L("Zurück", "Previous")}
          </Button>
          <span aria-live="polite">{L(`Seite ${page}`, `Page ${page}`)}</span>
          <Button
            type="button"
            variant="outline"
            disabled={!current || page * current.pageSize >= current.total}
            onClick={() => setPage((value) => value + 1)}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
    </details>
  );
}
