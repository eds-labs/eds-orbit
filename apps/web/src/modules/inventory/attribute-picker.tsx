import { useId, useState } from "react";
import {
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { useWorkspace } from "@/components/workspace-context";
import {
  attributeQueryPath,
  labelFor,
  type AttributeDefinition,
  type AttributeDirectory,
} from "./attribute-api";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./attributes.module.css";

export function AttributePicker({
  base,
  locale,
  searchLabel,
  selectLabel,
  actionLabel,
  chosen,
  onChoose,
  exclude,
  filterable,
  disabled,
}: {
  base: string;
  locale: Locale;
  searchLabel?: string;
  selectLabel?: string;
  actionLabel?: string;
  chosen?: AttributeDefinition | null;
  onChoose: (definition: AttributeDefinition) => void;
  exclude?: readonly string[];
  filterable?: boolean;
  disabled?: boolean;
}) {
  const de = locale === "de";
  const fallbackLocale = useWorkspace().project.language;
  const id = useId();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState("");
  const result = useInventoryQuery<AttributeDirectory>(
    attributeQueryPath(base, {
      q: search.trim(),
      status: "active",
      sort: "name",
      page,
      pageSize: 25,
      filterable: filterable ? "true" : undefined,
    }),
  );
  const items = (result.data?.items ?? []).filter(
    (definition) =>
      !exclude?.includes(definition.id) &&
      (!filterable || definition.filterable),
  );
  const current = items.find((definition) => definition.id === selectedId);
  const pages = Math.ceil((result.data?.total ?? 0) / 25);
  function searchDefinitions() {
    setPage(1);
    setSearch(query);
    setSelectedId("");
  }
  return (
    <div className={styles.stack}>
      <div className={styles.actions}>
        <Field>
          <FieldLabel htmlFor={id + "-search"}>
            {searchLabel ?? (de ? "Merkmale suchen" : "Search attributes")}
          </FieldLabel>
          <Input
            id={id + "-search"}
            type="search"
            value={query}
            disabled={disabled}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setQuery(next);
              if (!next) {
                setSearch("");
                setPage(1);
                setSelectedId("");
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                searchDefinitions();
              }
            }}
          />
        </Field>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={searchDefinitions}
          disabled={disabled}
        >
          {de ? "Suchen" : "Search"}
        </Button>
        {pages > 1 && (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || page <= 1}
              onClick={() => {
                setPage((current) => current - 1);
                setSelectedId("");
              }}
            >
              {de ? "Zurück" : "Previous"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || page >= pages}
              onClick={() => {
                setPage((current) => current + 1);
                setSelectedId("");
              }}
            >
              {de ? "Weiter" : "Next"}
            </Button>
          </>
        )}
      </div>
      {result.loading && !result.data && (
        <Loading
          label={de ? "Merkmale werden geladen …" : "Loading attributes…"}
        />
      )}
      {result.error && (
        <InventoryRequestError
          error={result.error}
          retry={result.refresh}
          locale={locale}
        />
      )}
      {!result.error && (
        <div className={styles.actions}>
          <Field>
            <FieldLabel htmlFor={id}>
              {selectLabel ?? (de ? "Merkmal" : "Attribute")}
            </FieldLabel>
            <select
              id={id}
              className="input"
              disabled={disabled || result.loading}
              value={actionLabel ? selectedId : (chosen?.id ?? "")}
              onChange={(event) => {
                const next = items.find(
                  (definition) => definition.id === event.currentTarget.value,
                );
                if (actionLabel) setSelectedId(next?.id ?? "");
                else if (next) onChoose(next);
              }}
            >
              <option value="">
                {de ? "Merkmal auswählen" : "Choose an attribute"}
              </option>
              {chosen &&
                !items.some(({ id: itemId }) => itemId === chosen.id) && (
                  <option value={chosen.id}>
                    {labelFor(chosen, locale, fallbackLocale)}
                  </option>
                )}
              {items.map((definition) => (
                <option key={definition.id} value={definition.id}>
                  {labelFor(definition, locale, fallbackLocale)}
                </option>
              ))}
            </select>
          </Field>
          {actionLabel && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || !current}
              onClick={() => {
                if (!current) return;
                onChoose(current);
                setSelectedId("");
              }}
            >
              {actionLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
