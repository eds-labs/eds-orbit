import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button, Loading } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { articleListPath, type ArticleList } from "./api";
import { articleHref, inventoryHref } from "./article-navigation";
import {
  directoryHref,
  directoryPath,
  recordPath,
  type DirectoryChoice,
  type DirectoryKind,
  type DirectoryPage,
} from "./manufacturer-api";
import { TextField } from "./manufacturer-fields";
import type { ClassificationKind } from "./classification-api";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./manufacturer-workspace.module.css";

export function DirectoryPagination({
  page,
  pageSize,
  total,
  onPage,
  locale,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  locale: Locale;
}) {
  const de = locale === "de";
  const max = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className={styles.pagination}>
      <span role="status">
        {de ? `Seite ${page} von ${max}` : `Page ${page} of ${max}`}
      </span>
      {max > 1 && (
        <div className={styles.actions}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page === 1}
            onClick={() => onPage(page - 1)}
          >
            {de ? "Zurück" : "Previous"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={page >= max}
            onClick={() => onPage(page + 1)}
          >
            {de ? "Weiter" : "Next"}
          </Button>
        </div>
      )}
    </div>
  );
}

function PendingLink({
  id,
  base,
  kind,
  locale,
  onRemove,
}: {
  id: string;
  base: string;
  kind: DirectoryKind;
  locale: Locale;
  onRemove: () => void;
}) {
  const selected = useInventoryQuery<DirectoryChoice>(
    recordPath(base, kind, id),
  );
  return (
    <li>
      <span>
        {selected.data?.name ??
          (locale === "de" ? "Neue Zuordnung" : "New relationship")}
      </span>
      <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
        {locale === "de" ? "Entfernen" : "Remove"}
      </Button>
    </li>
  );
}

export function DirectoryLinks({
  base,
  projectId,
  recordId,
  target,
  ids,
  persisted,
  locale,
  write,
  onChange,
}: {
  base: string;
  projectId: string;
  recordId: string;
  target: DirectoryKind;
  ids: string[];
  persisted: string[];
  locale: Locale;
  write: boolean;
  onChange: (ids: string[]) => void;
}) {
  const de = locale === "de";
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [optionPage, setOptionPage] = useState(1);
  const assigned = useInventoryQuery<DirectoryPage<DirectoryChoice>>(
    directoryPath(base, target, { linked: recordId, page, pageSize: 12 }),
  );
  const candidates = useInventoryQuery<DirectoryPage<DirectoryChoice>>(
    write
      ? directoryPath(base, target, {
          q: query.trim(),
          active: "true",
          page: optionPage,
          pageSize: 8,
        })
      : null,
  );
  const pending = ids.filter((id) => !persisted.includes(id));
  const options = candidates.data?.items ?? [];
  const visible =
    assigned.data?.items.filter(({ id }) => ids.includes(id)) ?? [];
  const remove = (id: string) => onChange(ids.filter((item) => item !== id));
  const max = assigned.data
    ? Math.max(1, Math.ceil(assigned.data.total / assigned.data.pageSize))
    : 1;

  return (
    <section className={styles.stack}>
      <p>{de ? `${ids.length} zugeordnet` : `${ids.length} assigned`}</p>
      {assigned.error && (
        <InventoryRequestError
          error={assigned.error}
          retry={assigned.refresh}
          locale={locale}
        />
      )}
      {assigned.loading && (
        <Loading
          label={de ? "Zuordnungen werden geladen …" : "Loading relationships…"}
        />
      )}
      {visible.length > 0 || pending.length > 0 ? (
        <ul className={styles.relationList}>
          {visible.map((row) => (
            <li key={row.id}>
              <Link href={directoryHref(projectId, target, row.id)}>
                {row.name}
                {!row.active && (de ? " · Inaktiv" : " · Inactive")}
              </Link>
              {write && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={
                    de ? `${row.name} entfernen` : `Remove ${row.name}`
                  }
                  onClick={() => remove(row.id)}
                >
                  {de ? "Entfernen" : "Remove"}
                </Button>
              )}
            </li>
          ))}
          {pending.map((id) => (
            <PendingLink
              key={id}
              id={id}
              base={base}
              kind={target}
              locale={locale}
              onRemove={() => remove(id)}
            />
          ))}
        </ul>
      ) : !assigned.loading && !assigned.error && page <= max ? (
        <p>
          {de
            ? "Auf dieser Seite sind keine Zuordnungen sichtbar."
            : "No relationships are shown on this page."}
        </p>
      ) : null}
      {assigned.data && (
        <DirectoryPagination
          {...assigned.data}
          onPage={setPage}
          locale={locale}
        />
      )}
      {page > max && !assigned.loading && !assigned.error && (
        <Button type="button" variant="outline" onClick={() => setPage(max)}>
          {de ? "Zur letzten Seite" : "Go to last page"}
        </Button>
      )}
      {write && (
        <div className={styles.subsection}>
          <TextField
            label={
              target === "brands"
                ? de
                  ? "Marken suchen"
                  : "Search brands"
                : de
                  ? "Hersteller suchen"
                  : "Search manufacturers"
            }
            value={query}
            limit={160}
            type="search"
            onChange={(value) => {
              setQuery(value);
              setOptionPage(1);
            }}
          />
          {candidates.error && (
            <InventoryRequestError
              error={candidates.error}
              retry={candidates.refresh}
              locale={locale}
            />
          )}
          {candidates.loading && (
            <Loading
              label={de ? "Auswahl wird geladen …" : "Loading choices…"}
            />
          )}
          {options.length > 0 && (
            <ul className={styles.relationList}>
              {options.map((row) => (
                <li key={row.id}>
                  <span>{row.name}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={ids.includes(row.id) || ids.length >= 250}
                    aria-label={
                      de ? `${row.name} hinzufügen` : `Add ${row.name}`
                    }
                    onClick={() => onChange([...ids, row.id])}
                  >
                    {ids.includes(row.id)
                      ? de
                        ? "Zugeordnet"
                        : "Assigned"
                      : de
                        ? "Hinzufügen"
                        : "Add"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {candidates.data && (
            <DirectoryPagination
              {...candidates.data}
              onPage={setOptionPage}
              locale={locale}
            />
          )}
        </div>
      )}
    </section>
  );
}

export function LinkedArticles({
  base,
  projectId,
  kind,
  id,
  locale,
}: {
  base: string;
  projectId: string;
  kind: DirectoryKind | ClassificationKind;
  id: string;
  locale: Locale;
}) {
  const de = locale === "de";
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const filterName = {
    manufacturers: "manufacturerId",
    brands: "brandId",
    "item-groups": "itemGroupId",
    "article-tags": "tagIds",
  } as const;
  const filter = filterName[kind];
  const path = articleListPath(base, {
    ...(filter === "tagIds" ? { tagIds: [id] } : { [filter]: id }),
    q: search.trim(),
    category: "all",
    descendants: true,
    location: "",
    sort: "sku",
    direction: "asc",
    page,
    pageSize: 12,
  });
  const result = useInventoryQuery<ArticleList>(path);

  return (
    <section className={styles.stack}>
      <div className={styles.filters}>
        <TextField
          type="search"
          limit={500}
          label={de ? "Zugeordnete Artikel suchen" : "Search linked articles"}
          value={search}
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
        />
        <Button asChild size="sm" variant="outline">
          <Link
            href={`${inventoryHref(projectId)}?${new URLSearchParams([[filter, id]])}`}
          >
            {de
              ? "Gefilterte Artikelübersicht öffnen"
              : "Open filtered article list"}
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </Button>
      </div>
      {result.error && (
        <InventoryRequestError
          error={result.error}
          retry={result.refresh}
          locale={locale}
        />
      )}
      {result.loading && (
        <Loading label={de ? "Artikel werden geladen …" : "Loading items…"} />
      )}
      {result.data && (
        <>
          <p role="status">
            {de ? `${result.data.total} Artikel` : `${result.data.total} items`}
          </p>
          <ul className={styles.relationList}>
            {result.data.items.map((row) => (
              <li key={row.id}>
                <Link href={articleHref(projectId, row.id)}>{row.name}</Link>
                <span>
                  {row.sku}
                  {row.manufacturerPartNumber
                    ? ` · ${row.manufacturerPartNumber}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
          <DirectoryPagination
            {...result.data}
            onPage={setPage}
            locale={locale}
          />
        </>
      )}
    </section>
  );
}
