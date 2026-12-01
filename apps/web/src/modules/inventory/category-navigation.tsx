import { useId, useMemo, useState } from "react";
import { ChevronRight, FolderPlus, Pencil } from "lucide-react";
import { Button, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { ArticleCategory, ArticleList } from "./api";
import styles from "./inventory.module.css";

type CategoryNode = ArticleCategory & { children: CategoryNode[] };

function categoryTree(categories: ArticleCategory[], locale: Locale) {
  const nodes = new Map(
    categories.map((item) => [
      item.id,
      { ...item, children: [] as CategoryNode[] },
    ]),
  );
  const roots: CategoryNode[] = [];
  const sorted = Array.from(nodes.values()).sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      a.name.localeCompare(b.name, locale) ||
      a.id.localeCompare(b.id),
  );
  for (const node of sorted) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

function filterTree(
  nodes: CategoryNode[],
  query: string,
  locale: Locale,
): CategoryNode[] {
  if (!query) return nodes;
  return nodes.flatMap((node) => {
    const children = filterTree(node.children, query, locale);
    return children.length ||
      node.name.toLocaleLowerCase(locale).includes(query)
      ? [{ ...node, children }]
      : [];
  });
}

function categoryOptions(
  nodes: CategoryNode[],
  parents: string[] = [],
): Array<{
  id: string;
  label: string;
  count: number;
}> {
  return nodes.flatMap((node) => {
    const path = [...parents, node.name];
    return [
      { id: node.id, label: path.join(" / "), count: node.count },
      ...categoryOptions(node.children, path),
    ];
  });
}

export function categoryParentOptions(
  categories: ArticleCategory[],
  exclude: string | null,
  locale: Locale,
) {
  const excludeBranch = (nodes: CategoryNode[]): CategoryNode[] =>
    nodes
      .filter((node) => node.id !== exclude)
      .map((node) => ({
        ...node,
        children: excludeBranch(node.children),
      }));
  return categoryOptions(excludeBranch(categoryTree(categories, locale)));
}

type Props = {
  categories: ArticleCategory[];
  counts?: ArticleList["counts"];
  selected: string;
  descendants: boolean;
  locale: Locale;
  write: boolean;
  onSelect: (id: string) => void;
  onDescendants: (value: boolean) => void;
  onCreate: () => void;
  onEdit: (category: ArticleCategory) => void;
};

export function CategoryNavigation({
  categories,
  counts,
  selected,
  descendants,
  locale,
  write,
  onSelect,
  onDescendants,
  onCreate,
  onEdit,
}: Props) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [searchExpansion, setSearchExpansion] = useState<
    Record<string, boolean>
  >({});
  const heading = useId();
  const searchId = useId();
  const pickerId = useId();
  const tree = useMemo(
    () => categoryTree(categories, locale),
    [categories, locale],
  );
  const query = search.trim().toLocaleLowerCase(locale);
  const visible = filterTree(tree, query, locale);
  const selectedCategory = categories.find(({ id }) => id === selected);
  const selectedAncestors = new Set<string>();
  const byId = new Map(categories.map((category) => [category.id, category]));
  let parentId = selectedCategory?.parentId;
  while (parentId && !selectedAncestors.has(parentId)) {
    selectedAncestors.add(parentId);
    parentId = byId.get(parentId)?.parentId;
  }
  const number = new Intl.NumberFormat(locale);
  const countText = (count: number | undefined) =>
    !counts || count === undefined ? "—" : number.format(count);
  const fixed = [
    { id: "all", name: L("Alle Artikel", "All articles"), count: counts?.all },
    {
      id: "uncategorized",
      name: L("Ohne Kategorie", "Uncategorized"),
      count: counts?.uncategorized,
    },
  ];
  const mobileOptions = categoryOptions(visible);
  if (selectedCategory && !mobileOptions.some(({ id }) => id === selected))
    mobileOptions.unshift({
      id: selected,
      label: selectedCategory.name,
      count: selectedCategory.count,
    });

  function selectButton(id: string, name: string, count: number | undefined) {
    return (
      <button
        type="button"
        className={styles.categorySelect}
        aria-current={selected === id ? "true" : undefined}
        onClick={() => onSelect(id)}
      >
        <span>{name}</span>
        <span className={styles.count}>{countText(count)}</span>
      </button>
    );
  }

  function categoryBranch(node: CategoryNode, depth: number) {
    const open = query
      ? (searchExpansion[node.id] ?? true)
      : (expanded[node.id] ?? selectedAncestors.has(node.id));
    const childId = `${heading}-${node.id}`;
    return (
      <li key={node.id}>
        <div
          className={styles.categoryRow}
          style={{ paddingInlineStart: Math.min(depth, 7) * 9 }}
        >
          {node.children.length ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className={styles.categoryToggle}
              aria-label={
                open
                  ? L(`${node.name} zuklappen`, `Collapse ${node.name}`)
                  : L(`${node.name} aufklappen`, `Expand ${node.name}`)
              }
              aria-expanded={open}
              aria-controls={childId}
              onClick={() => {
                const update = query ? setSearchExpansion : setExpanded;
                update((current) => ({ ...current, [node.id]: !open }));
              }}
            >
              <ChevronRight
                className={open ? styles.expanded : undefined}
                aria-hidden="true"
              />
            </Button>
          ) : (
            <span aria-hidden="true" className={styles.toggleSpacer} />
          )}
          {selectButton(node.id, node.name, node.count)}
        </div>
        {!!node.children.length && (
          <ul id={childId} className={styles.categoryItems} hidden={!open}>
            {open &&
              node.children.map((child) => categoryBranch(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <section className={`panel ${styles.categories}`} aria-labelledby={heading}>
      <div className={styles.categoryHeader}>
        <h2 id={heading}>{L("Kategorien", "Categories")}</h2>
        <label className="field-label" htmlFor={searchId}>
          {L("Kategoriesuche", "Search categories")}
        </label>
        <Input
          id={searchId}
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setSearchExpansion({});
          }}
        />
      </div>
      <nav
        className={styles.categoryTree}
        aria-label={L("Kategoriebaum", "Category tree")}
      >
        <ul className={styles.categoryItems}>
          {fixed.map((item) => (
            <li key={item.id}>
              {selectButton(item.id, item.name, item.count)}
            </li>
          ))}
          {visible.map((node) => categoryBranch(node, 0))}
        </ul>
      </nav>
      <div className={styles.categoryPicker}>
        <label className="field-label" htmlFor={pickerId}>
          {L("Kategorie auswählen", "Choose category")}
        </label>
        <select
          id={pickerId}
          className="input"
          value={selected}
          onChange={(event) => onSelect(event.target.value)}
        >
          {fixed.map(({ id, name, count }) => (
            <option key={id} value={id}>
              {name} ({countText(count)})
            </option>
          ))}
          {mobileOptions.map(({ id, label, count }) => (
            <option key={id} value={id}>
              {label} ({countText(count)})
            </option>
          ))}
        </select>
      </div>
      {query && !visible.length && (
        <p className={styles.categoryEmpty} role="status">
          {L("Keine passende Kategorie.", "No matching category.")}
        </p>
      )}
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={descendants}
          onChange={(event) => onDescendants(event.target.checked)}
        />
        {L("Unterkategorien einbeziehen", "Include subcategories")}
      </label>
      {write && (
        <div className={styles.categoryActions}>
          <Button type="button" variant="outline" size="sm" onClick={onCreate}>
            <FolderPlus aria-hidden="true" />{" "}
            {L("Kategorie anlegen", "Create category")}
          </Button>
          {selectedCategory && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onEdit(selectedCategory)}
            >
              <Pencil aria-hidden="true" />{" "}
              {L("Kategorie bearbeiten", "Edit category")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
