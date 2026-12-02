import { useId, useMemo, useState, type DragEvent } from "react";
import {
  ChevronRight,
  Copy,
  Ellipsis,
  FolderInput,
  FolderPlus,
  Pencil,
  Power,
  SlidersHorizontal,
} from "lucide-react";
import { Button, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { ArticleCategory, ArticleList } from "./api";
import categoryStyles from "./category-management.module.css";
import styles from "./inventory.module.css";

type CategoryNode = ArticleCategory & { children: CategoryNode[] };
export type CategoryAction =
  "edit" | "move" | "duplicate" | "child" | "deactivate" | "reactivate" | "attributes";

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
  roots: CategoryNode[],
  matches: (node: CategoryNode) => boolean,
): CategoryNode[] {
  const ordered: CategoryNode[] = [];
  const stack = [...roots];
  while (stack.length) {
    const node = stack.pop()!;
    ordered.push(node);
    for (const child of node.children) stack.push(child);
  }
  const visible = new Map<string, CategoryNode>();
  for (let index = ordered.length - 1; index >= 0; index--) {
    const node = ordered[index]!;
    const children = node.children.flatMap(
      (child) => visible.get(child.id) ?? [],
    );
    if (children.length || matches(node))
      visible.set(node.id, { ...node, children });
  }
  return roots.flatMap((root) => visible.get(root.id) ?? []);
}

function categoryOptions(nodes: CategoryNode[], exclude: string | null = null) {
  const options: {
    id: string;
    label: string;
    count: number;
    effectiveActive: boolean;
  }[] = [];
  const remaining = [...nodes].reverse().map((node) => ({ node, path: "" }));
  while (remaining.length) {
    const { node, path } = remaining.pop()!;
    if (node.id === exclude) continue;
    const label = path ? `${path} / ${node.name}` : node.name;
    options.push({
      id: node.id,
      label,
      count: node.count,
      effectiveActive: node.effectiveActive,
    });
    for (const child of [...node.children].reverse())
      remaining.push({ node: child, path: label });
  }
  return options;
}

export function categoryParentOptions(
  categories: ArticleCategory[],
  exclude: string | null,
  locale: Locale,
) {
  return categoryOptions(categoryTree(categories, locale), exclude);
}

type Localize = (de: string, en: string) => string;

function CategoryActionMenu({
  category,
  L,
  onAction,
}: {
  category: ArticleCategory;
  L: Localize;
  onAction: (action: CategoryAction, category: ArticleCategory) => void;
}) {
  const actions: {
    action: CategoryAction;
    label: string;
    Icon: typeof Pencil;
  }[] = [
    {
      action: "edit",
      label: L("Kategorie bearbeiten", "Edit category"),
      Icon: Pencil,
    },
    {
      action: "attributes",
      label: L("Merkmale", "Attributes"),
      Icon: SlidersHorizontal,
    },
    {
      action: "child",
      label: L("Unterkategorie anlegen", "Create subcategory"),
      Icon: FolderPlus,
    },
    {
      action: "move",
      label: L("Kategorie verschieben", "Move category"),
      Icon: FolderInput,
    },
    {
      action: "duplicate",
      label: L("Kategorie duplizieren", "Duplicate category"),
      Icon: Copy,
    },
    category.active
      ? {
          action: "deactivate",
          label: L("Kategorie deaktivieren", "Deactivate category"),
          Icon: Power,
        }
      : {
          action: "reactivate",
          label: L("Kategorie reaktivieren", "Reactivate category"),
          Icon: Power,
        },
  ];
  const label = L(
    `Aktionen für ${category.name}`,
    `Actions for ${category.name}`,
  );
  return (
    <details
      className={categoryStyles.actions}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary
        className={categoryStyles.actionToggle}
        aria-label={label}
        title={label}
      >
        <Ellipsis aria-hidden="true" size={16} />
      </summary>
      <div className={categoryStyles.actionItems}>
        {actions.map(({ action, label: actionLabel, Icon }) => (
          <Button
            key={action}
            type="button"
            variant="ghost"
            size="sm"
            onClick={(event) => {
              const disclosure = event.currentTarget.closest("details");
              if (disclosure) {
                disclosure.open = false;
                disclosure.querySelector("summary")?.focus();
              }
              onAction(action, category);
            }}
          >
            <Icon aria-hidden="true" size={15} />
            {actionLabel}
          </Button>
        ))}
      </div>
    </details>
  );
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
  onCategoryAction?: (
    action: CategoryAction,
    category: ArticleCategory,
  ) => void;
  onCategoryDrop?: (categoryId: string, event: DragEvent<HTMLElement>) => void;
  categoryDragType?: string;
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
  onCategoryAction,
  onCategoryDrop,
  categoryDragType,
}: Props) {
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [searchExpansion, setSearchExpansion] = useState<
    Record<string, boolean>
  >({});
  const [previousSelection, setPreviousSelection] = useState(selected);
  const heading = useId();
  const searchId = useId();
  const pickerId = useId();
  const tree = useMemo(
    () => categoryTree(categories, locale),
    [categories, locale],
  );
  const query = search.trim().toLocaleLowerCase(locale);
  const byId = new Map(categories.map((category) => [category.id, category]));
  const selectedCategory = byId.get(selected);
  const selectedAncestors = new Set<string>();
  let parentId = selectedCategory?.parentId;
  while (parentId && !selectedAncestors.has(parentId)) {
    selectedAncestors.add(parentId);
    parentId = byId.get(parentId)?.parentId;
  }
  const matchesSearch = (category: ArticleCategory) =>
    !query ||
    category.name.toLocaleLowerCase(locale).includes(query) ||
    category.categoryNumber?.toLocaleLowerCase(locale).includes(query);
  const shown = showInactive
    ? tree
    : filterTree(tree, (node) => node.effectiveActive || node.id === selected);
  const visible = query
    ? filterTree(shown, (node) => Boolean(matchesSearch(node)))
    : shown;

  if (previousSelection !== selected) {
    setPreviousSelection(selected);
    if (selectedCategory) {
      // A category picked from the article editor must be reachable even when
      // its ancestors were collapsed or the tree retained an unrelated search.
      const closed = [...selectedAncestors].filter(
        (id) => expanded[id] === false,
      );
      if (closed.length)
        setExpanded({
          ...expanded,
          ...Object.fromEntries(closed.map((id) => [id, true])),
        });
      if (query && !matchesSearch(selectedCategory)) {
        setSearch("");
        setSearchExpansion({});
      }
    }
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
      effectiveActive: selectedCategory.effectiveActive,
    });

  function selectButton(
    id: string,
    name: string,
    count: number | undefined,
    category?: ArticleCategory,
  ) {
    const inactive = category?.effectiveActive === false;
    const info = inactive
      ? category.active
        ? L("Übergeordnete Kategorie inaktiv", "Parent category inactive")
        : L("Inaktiv", "Inactive")
      : null;
    return (
      <button
        type="button"
        className={styles.categorySelect}
        aria-current={selected === id ? "true" : undefined}
        aria-label={`${name} ${countText(count)}${info ? `, ${info}` : ""}`}
        aria-description={category?.categoryNumber}
        onClick={() => onSelect(id)}
      >
        <span>
          {name}
          {category && (
            <small className={categoryStyles.metadata}>
              {[category.categoryNumber, info].filter(Boolean).join(" · ")}
            </small>
          )}
        </span>
        <span className={styles.count}>{countText(count)}</span>
      </button>
    );
  }

  function categoryBranch(node: CategoryNode, depth: number) {
    const open = query
      ? (searchExpansion[node.id] ?? true)
      : (expanded[node.id] ?? selectedAncestors.has(node.id));
    const childId = `${heading}-${node.id}`;
    const acceptsDrop = (event: DragEvent<HTMLElement>) =>
      write &&
      node.effectiveActive &&
      Boolean(
        onCategoryDrop &&
        categoryDragType &&
        event.dataTransfer.types.includes(categoryDragType),
      );
    const actions = write && onCategoryAction;
    return (
      <li key={node.id}>
        <div
          className={`${styles.categoryRow} ${actions ? categoryStyles.withActions : ""}`}
          style={{ paddingInlineStart: Math.min(depth, 7) * 9 }}
          data-category-drop-target={node.id}
          data-drop-active={dropTarget === node.id || undefined}
          onDragOver={(event) => {
            if (!acceptsDrop(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDropTarget(node.id);
          }}
          onDragLeave={(event) => {
            if (
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            )
              return;
            setDropTarget((current) => (current === node.id ? null : current));
          }}
          onDrop={(event) => {
            setDropTarget(null);
            if (!acceptsDrop(event)) return;
            event.preventDefault();
            onCategoryDrop?.(node.id, event);
          }}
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
          {selectButton(node.id, node.name, node.count, node)}
          {actions && (
            <CategoryActionMenu category={node} L={L} onAction={actions} />
          )}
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
          {mobileOptions.map(({ id, label, count, effectiveActive }) => (
            <option key={id} value={id}>
              {label} ({countText(count)})
              {!effectiveActive ? ` · ${L("Inaktiv", "Inactive")}` : ""}
            </option>
          ))}
        </select>
        {selectedCategory && write && onCategoryAction && (
          <CategoryActionMenu
            category={selectedCategory}
            L={L}
            onAction={onCategoryAction}
          />
        )}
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
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={showInactive}
          onChange={(event) => setShowInactive(event.target.checked)}
        />
        {L("Inaktive Kategorien anzeigen", "Show inactive categories")}
      </label>
      {write && (
        <div className={styles.categoryActions}>
          <Button type="button" variant="outline" size="sm" onClick={onCreate}>
            <FolderPlus aria-hidden="true" />
            {L("Kategorie anlegen", "Create category")}
          </Button>
          {selectedCategory && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onEdit(selectedCategory)}
            >
              <Pencil aria-hidden="true" />
              {L("Kategorie bearbeiten", "Edit category")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
