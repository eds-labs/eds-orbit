"use client";

import { useState, type RefObject } from "react";
import { Button } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type {
  SalesArticleSearchView,
  SalesArticleReferenceView,
} from "../../../../../packages/schemas/src/sales-draft-search";
import { catalogChoices, getChoice, type Choice } from "./offer-draft";
import { offerReference, type Localize } from "./offer-suggestions";
import { SalesSearchPicker } from "./sales-search-picker";

export function useSalesArticleReference(
  base: string | null,
  source: string,
  L: Localize,
) {
  const reference = offerReference(source);
  const path =
    base && reference
      ? `${base}/line-catalog/references?${new URLSearchParams(reference)}`
      : null;
  const resource = useResource<SalesArticleReferenceView>(path);
  const result =
    path && resource.path === path && !resource.loading ? resource.data : null;
  const item =
    result?.availability === "ready" &&
    result.items.length === 1 &&
    !result.hasMore
      ? result.items[0]
      : undefined;
  return {
    choice: getChoice({ source }, catalogChoices(result, L)),
    hasMore: result?.hasMore ?? false,
    stock: item
      ? { quantity: item.available, unit: item.baseUnitCode ?? item.unit }
      : undefined,
  };
}

export function SalesArticlePicker({
  base,
  choice,
  currentLabel,
  numberOnly = false,
  label,
  intake,
  selectedOptionKeys,
  describedBy,
  onSelect,
  disabled,
  inputRef,
  L,
}: {
  base: string | null;
  choice?: Choice;
  currentLabel?: string;
  numberOnly?: boolean;
  label?: string;
  intake?: boolean;
  selectedOptionKeys?: ReadonlySet<string>;
  describedBy?: string;
  onSelect: (choice: Choice) => void;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  L: Localize;
}) {
  return (
    <SalesSearchPicker
      base={base && `${base}/line-catalog/search`}
      label={label ?? L("Artikel oder Leistung", "Item or service")}
      placeholder={L("Artikel suchen (F2)", "Search items (F2)")}
      selected={numberOnly ? choice?.sku ?? currentLabel : choice?.label ?? currentLabel}
      inputRef={inputRef}
      disabled={disabled}
      article
      intake={intake}
      selectedOptionKeys={selectedOptionKeys}
      describedBy={describedBy}
      L={L}
      empty={L("Keine passenden Artikel.", "No matching items.")}
      option={(row: SalesArticleSearchView["items"][number]) => {
        const markers = {
          stock: "",
          nonstock: L("Ohne Bestandsführung", "Nonstock"),
          service: L("Dienstleistung", "Service"),
          set: L("Handelsset", "Bundle"),
        };
        return {
          key: `${row.kind === "set" ? "bundle" : "article"}:${row.id}`,
          label: `${row.sku} · ${row.name}`,
          detail: [
            row.unit,
            row.isVariant && L("Variante", "Variant"),
            markers[row.kind],
            row.available !== null &&
              L(
                `Verfügbar: ${row.available} ${row.baseUnitCode ?? row.unit}`,
                `Available: ${row.available} ${row.baseUnitCode ?? row.unit}`,
              ),
          ]
            .filter(Boolean)
            .join(" · "),
        };
      }}
      onSelect={(row) =>
        onSelect({
          value: `${row.kind === "set" ? "bundle" : "article"}:${row.id}`,
          articleId: row.id,
          label: `${row.sku} · ${row.name}`,
          sku: row.sku,
          name: row.name,
          unit: row.unit,
          baseUnitCode: row.baseUnitCode,
          units: row.units,
          stockArticle: row.kind === "stock",
        })
      }
    />
  );
}

export function SalesStockPositionPicker({
  base,
  choice,
  onSelect,
  disabled,
  L,
}: {
  base: string;
  choice: Choice;
  onSelect: (choice: Choice) => void;
  disabled?: boolean;
  L: Localize;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const path = open
    ? `${base}/line-catalog/references?${new URLSearchParams({
        articleId: choice.articleId ?? "",
        page: String(page),
      })}`
    : null;
  const resource = useResource<SalesArticleReferenceView>(path);
  const result =
    path && resource.path === path && !resource.loading ? resource.data : null;
  const error = path && resource.errorPath === path ? resource.error : null;
  const choices = catalogChoices(result, L);
  const master = choices.find(
    ({ stockArticle, stockLocation }) => stockArticle && !stockLocation,
  );
  const positions = result?.items ?? [];
  if (!open)
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {L("Lagerposition wählen", "Choose stock position")}
      </Button>
    );
  return (
    <div className="grid gap-2 min-w-0">
      <label className="grid gap-1">
        {L("Lagerposition", "Stock position")}
        <select
          className="input"
          value={choice.stockLocation ? choice.value : ""}
          disabled={disabled || result?.availability !== "ready"}
          onChange={(event) => {
            const value = event.currentTarget.value;
            const selected = value
              ? choices.find((row) => row.value === value)
              : master;
            if (selected) onSelect(selected);
          }}
        >
          <option value="">
            {L("Lager später zuordnen", "Assign location later")}
          </option>
          {choice.stockLocation &&
            !positions.some(({ id }) => choice.value === `stock:${id}`) && (
              <option value={choice.value}>{choice.stockLocation}</option>
            )}
          {positions.map(({ id, location, available, baseUnitCode, unit }) => (
            <option key={id} value={`stock:${id}`}>
              {location}
              {L(
                ` · Verfügbar: ${available} ${baseUnitCode ?? unit}`,
                ` · Available: ${available} ${baseUnitCode ?? unit}`,
              )}
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <div role="status">
          {L(
            "Lagerpositionen konnten nicht geladen werden.",
            "Could not load stock positions.",
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={resource.refresh}
          >
            {L("Erneut versuchen", "Retry")}
          </Button>
        </div>
      ) : (
        <span className="field-hint" role="status">
          {result?.availability === "forbidden"
            ? L(
                "Du hast keine Berechtigung für Lagerpositionen.",
                "You do not have permission to access stock positions.",
              )
            : result?.availability === "unavailable"
              ? L(
                  "Lagerpositionen sind nicht verfügbar.",
                  "Stock positions are unavailable.",
                )
              : !result
                ? L(
                    "Lagerpositionen werden geladen …",
                    "Loading stock positions…",
                  )
                : positions.length === 0
                  ? L("Keine Lagerposition vorhanden.", "No stock positions.")
                  : ""}
        </span>
      )}
      <LocationPaging {...{ page, setPage, L }} hasMore={result?.hasMore} />
    </div>
  );
}

export function SalesBundleLocationPicker({
  base,
  choice,
  value,
  onChange,
  firstPageHasMore,
  label,
  L,
  disabled,
  id,
  invalid,
}: {
  base: string;
  choice: Choice;
  value: string;
  onChange: (location: string) => void;
  firstPageHasMore: boolean;
  label: string;
  L: Localize;
  disabled?: boolean;
  id?: string;
  invalid?: boolean;
}) {
  const [page, setPage] = useState(1);
  const path =
    page > 1 && choice.articleId
      ? `${base}/line-catalog/references?${new URLSearchParams({ articleId: choice.articleId, page: String(page) })}`
      : null;
  const resource = useResource<SalesArticleReferenceView>(path);
  const result =
    path && resource.path === path && !resource.loading ? resource.data : null;
  const error = path && resource.errorPath === path ? resource.error : null;
  const locations =
    page === 1 ? choice.locations : result?.setArticles[0]?.locations;
  const options = [
    ...new Set([...(locations ?? []), ...(value ? [value] : [])]),
  ];
  if (!options.length && page === 1 && !firstPageHasMore) return null;
  return (
    <div className="grid gap-2 min-w-0">
      <label className="grid gap-1">
        {label}
        <select
          className="input"
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          disabled={disabled || (page > 1 && result?.availability !== "ready")}
          id={id}
          aria-invalid={invalid || undefined}
          data-position-cell="bundle-location"
        >
          <option value="">
            {L("Lager später zuordnen", "Assign location later")}
          </option>
          {options.map((location) => (
            <option key={location} value={location}>
              {location}
            </option>
          ))}
        </select>
      </label>
      {page > 1 && result?.availability !== "ready" && (
        <p className="field-hint" role="status">
          {error || result
            ? L(
                "Standorte konnten nicht geladen werden.",
                "Could not load bundle locations.",
              )
            : L("Standorte werden geladen …", "Loading bundle locations…")}
          {error && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={resource.refresh}
            >
              {L("Erneut versuchen", "Retry")}
            </Button>
          )}
        </p>
      )}
      <LocationPaging
        {...{ page, setPage, L }}
        hasMore={page === 1 ? firstPageHasMore : result?.hasMore}
      />
    </div>
  );
}

function LocationPaging({
  page,
  hasMore,
  setPage,
  L,
}: {
  page: number;
  hasMore?: boolean;
  setPage: (page: number) => void;
  L: Localize;
}) {
  if (page === 1 && !hasMore) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {page > 1 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setPage(page - 1)}
        >
          {L("Zurück", "Previous")}
        </Button>
      )}
      {hasMore && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setPage(page + 1)}
        >
          {L("Weiter", "Next")}
        </Button>
      )}
    </div>
  );
}
