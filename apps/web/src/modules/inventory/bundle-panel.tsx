import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import {
  articleListPath,
  articlePath,
  type ArticleDetail,
  type ArticleList,
  type UnitCatalog,
} from "./api";
import { articleHref } from "./article-navigation";
import { masterValueLabel } from "./article-master-api";
import {
  bundleStatusLabel,
  type BomUsage,
  type BomVersion,
} from "./bundle-api";
import type { BundleDraft, ComponentEdit } from "./bundle-draft";
import { InventoryRequestError } from "./inventory-request-error";
import { unitLabel } from "./unit-label";
import { useInventoryQuery } from "./use-inventory-query";
import detailStyles from "./article-details.module.css";
import styles from "./bundle-panel.module.css";

type Localize = (de: string, en: string) => string;
const localize =
  (locale: Locale): Localize =>
  (de, en) =>
    locale === "de" ? de : en;

function quantity(value: string, locale: Locale) {
  return locale === "de" ? value.replace(".", ",") : value;
}

function ComponentTable({
  label,
  headings,
  children,
}: {
  label: string;
  headings: string[];
  children: ReactNode;
}) {
  return (
    <div
      className={`table-wrap ${styles.scroll}`}
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className={`table-plain-head ${styles.table}`} aria-label={label}>
        <thead>
          <tr>
            {headings.map((heading) => (
              <th scope="col" key={heading}>
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function BundleOverview({
  draft,
  locale,
  projectId,
  compact = false,
}: {
  draft: BundleDraft;
  locale: Locale;
  projectId: string;
  compact?: boolean;
}) {
  const L = localize(locale);
  const id = useId();
  const bom = draft.query.data;
  if (draft.query.error)
    return (
      <InventoryRequestError
        error={draft.query.error}
        locale={locale}
        retry={draft.query.refresh}
      />
    );
  if (!bom)
    return (
      <Loading
        label={L("Stückliste wird geladen …", "Loading bill of materials…")}
      />
    );
  const { active } = draft;
  const availability = bom.availability;
  const limiting =
    active?.components.filter((row) =>
      availability?.limitingArticleIds.includes(row.articleId),
    ) ?? [];
  const costMissing = new Set(bom.cost.missingArticleIds);
  const stocks = new Map(
    availability?.components.map((row) => [row.articleId, row]),
  );
  const display = new Intl.NumberFormat(locale);
  return (
    <section className={detailStyles.stack} aria-labelledby={id + "-title"}>
      <h3 id={id + "-title"}>
        {L("Berechnete Setverfügbarkeit", "Calculated bundle availability")}
      </h3>
      <dl className={detailStyles.facts}>
        <div>
          <dt>{L("Verfügbare Sets", "Available bundles")}</dt>
          <dd>{availability ? display.format(availability.quantity) : "—"}</dd>
        </div>
        <div>
          <dt>{L("Komponenten", "Components")}</dt>
          <dd>
            {active?.components.length ??
              draft.currentDraft?.components.length ??
              "—"}
          </dd>
        </div>
        <div>
          <dt>{L("Stücklistenstatus", "Bill of materials status")}</dt>
          <dd>
            {bundleStatusLabel(
              active
                ? "active"
                : draft.currentDraft
                  ? "draft"
                  : bom.versions.length
                    ? "historical"
                    : "missing",
              locale,
            )}
          </dd>
        </div>
        <div>
          <dt>{L("Aktive Version", "Active version")}</dt>
          <dd>{active?.version ?? "—"}</dd>
        </div>
        <div>
          <dt>{L("Limitierende Komponenten", "Limiting components")}</dt>
          <dd>
            {limiting.length ? limiting.map((row) => row.sku).join(", ") : "—"}
          </dd>
        </div>
        <div>
          <dt>{L("Komponentenkosten", "Component costs")}</dt>
          <dd>{active ? L("Unvollständig", "Incomplete") : "—"}</dd>
        </div>
      </dl>
      {active ? (
        <>
          <div className={styles.location}>
            <Field>
              <FieldLabel htmlFor={id + "-location"}>
                {L("Lagerkontext", "Stock location context")}
              </FieldLabel>
              <select
                id={id + "-location"}
                className="input"
                value={bom.location ?? ""}
                onChange={(event) =>
                  draft.setLocation(event.currentTarget.value)
                }
              >
                {!bom.location && (
                  <option value="">
                    {L("Lagerort auswählen", "Select stock location")}
                  </option>
                )}
                {bom.locations.map((location) => (
                  <option key={location} value={location}>
                    {location}
                  </option>
                ))}
              </select>
            </Field>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={draft.query.loading}
              onClick={() => draft.query.refresh()}
            >
              {L("Bestand aktualisieren", "Refresh stock")}
            </Button>
          </div>
          {!bom.location && (
            <p className="field-hint">
              {L(
                "Die Verfügbarkeit gilt für einen einzelnen Lagerort.",
                "Availability applies to a single stock location.",
              )}
            </p>
          )}
          {costMissing.size > 0 && (
            <p className="field-hint">
              {L("Kostenwerte fehlen für", "Cost values are missing for")}{" "}
              {active.components
                .filter((row) => costMissing.has(row.articleId))
                .map((row) => row.sku)
                .join(", ")}
              .
            </p>
          )}
          {!compact && (
            <ComponentTable
              label={L("Komponentenbestand", "Component stock")}
              headings={[
                L("Komponentennummer", "Component SKU"),
                L("Artikelname", "Item name"),
                L("Menge je Set", "Quantity per bundle"),
                L("Einheit", "Unit"),
                L("Physischer Bestand", "On hand"),
                L("Reserviert", "Reserved"),
                L("Verfügbar", "Available"),
                L("Mögliche Sets", "Possible bundles"),
                L("Einheitskosten", "Unit cost"),
                L("Gesamtkosten", "Total cost"),
              ]}
            >
              {active.components.map((row) => {
                const stock = stocks.get(row.articleId);
                const isLimiting = availability?.limitingArticleIds.includes(
                  row.articleId,
                );
                return (
                  <tr key={row.id}>
                    <th scope="row">
                      <Link href={articleHref(projectId, row.articleId)}>
                        {row.sku}
                      </Link>
                    </th>
                    <td>
                      {row.name}{" "}
                      {isLimiting && (
                        <Badge tone="warning">
                          {L("Limitierend", "Limiting")}
                        </Badge>
                      )}
                    </td>
                    <td>{quantity(row.quantity, locale)}</td>
                    <td>{row.unitCode}</td>
                    <td>
                      {stock
                        ? `${display.format(stock.onHand)} ${row.baseUnitCode}`
                        : "—"}
                    </td>
                    <td>
                      {stock
                        ? `${display.format(stock.reserved)} ${row.baseUnitCode}`
                        : "—"}
                    </td>
                    <td>
                      {stock
                        ? `${display.format(stock.available)} ${row.baseUnitCode}`
                        : "—"}
                    </td>
                    <td>{stock ? display.format(stock.possibleSets) : "—"}</td>
                    <td>
                      {costMissing.has(row.articleId)
                        ? L("Fehlt", "Missing")
                        : "—"}
                    </td>
                    <td>—</td>
                  </tr>
                );
              })}
            </ComponentTable>
          )}
        </>
      ) : (
        <p>
          {L(
            "Aktiviere eine Stücklistenversion, um die Setverfügbarkeit zu berechnen.",
            "Activate a bill of materials version to calculate bundle availability.",
          )}
        </p>
      )}
    </section>
  );
}

export function BundleUsage({
  articleId,
  base,
  locale,
  projectId,
}: {
  articleId: string;
  base: string;
  locale: Locale;
  projectId: string;
}) {
  const L = localize(locale);
  const query = useInventoryQuery<BomUsage>(
    articlePath(base, articleId) + "/bom-usage",
  );
  if (query.error)
    return (
      <InventoryRequestError
        error={query.error}
        locale={locale}
        retry={query.refresh}
      />
    );
  if (!query.data)
    return (
      <Loading
        label={L(
          "Stücklistenverwendung wird geladen …",
          "Loading bill of materials usage…",
        )}
      />
    );
  if (!query.data.items.length)
    return (
      <p>
        {L(
          "Dieser Artikel wird in keiner aktiven Stückliste verwendet.",
          "This item is used in no active bills of materials.",
        )}
      </p>
    );
  return (
    <ComponentTable
      label={L("Verwendung in Stücklisten", "Bill of materials usage")}
      headings={[
        L("Setartikel", "Bundle item"),
        L("Menge je Set", "Quantity per bundle"),
        L("Aktive Version", "Active version"),
        L("Artikelstatus", "Item status"),
      ]}
    >
      {query.data.items.map((row) => (
        <tr key={row.articleId}>
          <th scope="row">
            <Link href={articleHref(projectId, row.articleId)}>
              {row.sku} · {row.name}
            </Link>
          </th>
          <td>
            {quantity(row.quantity, locale)} {row.unitCode}
          </td>
          <td>{row.version}</td>
          <td>{masterValueLabel(row.lifecycle, locale)}</td>
        </tr>
      ))}
    </ComponentTable>
  );
}

function ComponentPicker({
  base,
  locale,
  exclude,
  onSelect,
}: {
  base: string;
  locale: Locale;
  exclude: Set<string>;
  onSelect: (row: ComponentEdit) => void;
}) {
  const L = localize(locale);
  const id = useId();
  const [submitted, setSubmitted] = useState<{ q: string; page: number }>();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const results = useInventoryQuery<ArticleList>(
    submitted
      ? articleListPath(base, {
          ...submitted,
          category: "all",
          descendants: true,
          location: "",
          sort: "sku",
          direction: "asc",
          pageSize: 12,
          bundleComponent: true,
        })
      : null,
  );
  const selection = useInventoryQuery<ArticleDetail>(
    selectedId ? articlePath(base, selectedId) : null,
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    setSubmitted({ q, page: 1 });
    setSelectedId(null);
  }

  return (
    <div className={detailStyles.stack}>
      <form className={styles.search} onSubmit={submit}>
        <Field>
          <FieldLabel htmlFor={id}>
            {L("Komponenten suchen", "Find components")}
          </FieldLabel>
          <Input
            id={id}
            type="search"
            name="q"
            maxLength={160}
            placeholder={L("Artikelnummer oder Name", "SKU or name")}
          />
        </Field>
        <Button type="submit" variant="outline">
          {L("Suchen", "Search")}
        </Button>
      </form>
      {results.loading && (
        <Loading label={L("Artikel werden gesucht …", "Finding items…")} />
      )}
      {results.error && (
        <InventoryRequestError
          error={results.error}
          locale={locale}
          retry={results.refresh}
        />
      )}
      {results.data && (
        <div className={detailStyles.stack}>
          {results.data.items.length ? (
            <ul className={styles.searchResults}>
              {results.data.items.map((row) => (
                <li key={row.id}>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={selectedId === row.id}
                    disabled={exclude.has(row.id)}
                    onClick={() => setSelectedId(row.id)}
                  >
                    {row.sku} · {row.name}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {L(
                "Keine passenden Komponenten gefunden.",
                "No matching components found.",
              )}
            </p>
          )}
          {submitted && results.data.total > results.data.pageSize && (
            <nav
              className={detailStyles.actions}
              aria-label={L("Suchergebnisseiten", "Search result pages")}
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitted.page <= 1}
                onClick={() =>
                  setSubmitted({ ...submitted, page: submitted.page - 1 })
                }
              >
                {L("Zurück", "Previous")}
              </Button>
              <span>
                {submitted.page} /{" "}
                {Math.ceil(results.data.total / results.data.pageSize)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  submitted.page * results.data.pageSize >= results.data.total
                }
                onClick={() =>
                  setSubmitted({ ...submitted, page: submitted.page + 1 })
                }
              >
                {L("Weiter", "Next")}
              </Button>
            </nav>
          )}
        </div>
      )}
      {selection.loading && (
        <Loading label={L("Komponente wird geladen …", "Loading component…")} />
      )}
      {selection.error && (
        <InventoryRequestError
          error={selection.error}
          locale={locale}
          retry={selection.refresh}
        />
      )}
      {selection.data && (
        <Button
          type="button"
          size="sm"
          disabled={
            !selection.data.baseUnitCode || exclude.has(selection.data.id)
          }
          onClick={() => {
            const row = selection.data;
            if (!row?.baseUnitCode || exclude.has(row.id)) return;
            onSelect({
              articleId: row.id,
              sku: row.sku,
              name: row.name,
              baseUnitCode: row.baseUnitCode,
              quantity: "1",
              unitCode: row.baseUnitCode,
              note: null,
            });
            setSelectedId(null);
          }}
        >
          <Plus aria-hidden="true" size={16} />
          {L("Komponente hinzufügen", "Add component")} · {selection.data.sku}
        </Button>
      )}
    </div>
  );
}

function ComponentFields({
  row,
  index,
  count,
  base,
  projectId,
  locale,
  catalog,
  onChange,
  onMove,
  onRemove,
}: {
  row: ComponentEdit;
  index: number;
  count: number;
  base: string;
  projectId: string;
  locale: Locale;
  catalog: UnitCatalog["items"];
  onChange: (patch: Partial<ComponentEdit>) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const L = localize(locale);
  const id = useId();
  const [open, setOpen] = useState(false);
  const article = useInventoryQuery<ArticleDetail>(
    open ? articlePath(base, row.articleId) : null,
  );
  const units = [
    ...new Set([
      row.baseUnitCode,
      row.unitCode,
      ...(article.data?.units.map((unit) => unit.unitCode) ?? []),
    ]),
  ];
  function label(code: string) {
    const unit = catalog.find((unit) => unit.code === code);
    return unit ? unitLabel(unit, locale) : code;
  }

  return (
    <li className={styles.component}>
      <div className={styles.componentHeader}>
        <Link href={articleHref(projectId, row.articleId)}>
          {row.sku} · {row.name}
        </Link>
        <div className={detailStyles.actions}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={index === 0}
            aria-label={L(
              `${row.sku} nach oben verschieben`,
              `Move ${row.sku} up`,
            )}
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden="true" size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={index === count - 1}
            aria-label={L(
              `${row.sku} nach unten verschieben`,
              `Move ${row.sku} down`,
            )}
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden="true" size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={L(`${row.sku} entfernen`, `Remove ${row.sku}`)}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" size={16} />
          </Button>
        </div>
      </div>
      <div className={detailStyles.formGrid}>
        <Field>
          <FieldLabel htmlFor={id + "-quantity"}>
            {L("Menge je Set", "Quantity per bundle")}
          </FieldLabel>
          <Input
            id={id + "-quantity"}
            inputMode="decimal"
            value={row.quantity}
            maxLength={32}
            onChange={(event) =>
              onChange({ quantity: event.currentTarget.value })
            }
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "-unit"}>{L("Einheit", "Unit")}</FieldLabel>
          <select
            id={id + "-unit"}
            className="input"
            value={row.unitCode}
            onFocus={() => setOpen(true)}
            onPointerDown={() => setOpen(true)}
            onChange={(event) =>
              onChange({ unitCode: event.currentTarget.value })
            }
          >
            {units.map((code) => (
              <option value={code} key={code}>
                {label(code)}
              </option>
            ))}
          </select>
          {article.error && (
            <InventoryRequestError
              error={article.error}
              locale={locale}
              retry={article.refresh}
            />
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "-note"}>
            {L("Interne Bemerkung", "Internal note")}
          </FieldLabel>
          <Input
            id={id + "-note"}
            value={row.note ?? ""}
            maxLength={800}
            onChange={(event) => onChange({ note: event.currentTarget.value })}
          />
        </Field>
      </div>
    </li>
  );
}

function VersionHistory({
  versions,
  active,
  locale,
  projectId,
}: {
  versions: BomVersion[];
  active?: BomVersion;
  locale: Locale;
  projectId: string;
}) {
  const L = localize(locale);
  const id = useId();
  const [selectedId, setSelectedId] = useState("");
  const [compareId, setCompareId] = useState<string>();
  const version =
    versions.find((row) => row.id === selectedId) ?? active ?? versions[0];
  const comparison = versions.find(
    (row) => row.id === (compareId ?? active?.id) && row.id !== version?.id,
  );
  const comparisonRows = new Map(
    comparison?.components.map((row) => [row.articleId, row]),
  );
  const removed = Array.from(comparisonRows.values()).filter(
    (row) =>
      !version?.components.some(({ articleId }) => articleId === row.articleId),
  );
  if (!version) return null;
  return (
    <section className={detailStyles.stack} aria-labelledby={id + "-title"}>
      <h3 id={id + "-title"}>{L("Versionshistorie", "Version history")}</h3>
      <div className={detailStyles.formGrid}>
        <Field>
          <FieldLabel htmlFor={id}>
            {L("Stücklistenversion", "Bill of materials version")}
          </FieldLabel>
          <select
            id={id}
            className="input"
            value={version.id}
            onChange={(event) => setSelectedId(event.currentTarget.value)}
          >
            {versions.map((row) => (
              <option key={row.id} value={row.id}>
                {row.version} · {bundleStatusLabel(row.status, locale)}
              </option>
            ))}
          </select>
        </Field>
        {versions.length > 1 && (
          <Field>
            <FieldLabel htmlFor={id + "-compare"}>
              {L("Vergleichen mit", "Compare with")}
            </FieldLabel>
            <select
              id={id + "-compare"}
              className="input"
              value={comparison?.id ?? ""}
              onChange={(event) => setCompareId(event.currentTarget.value)}
            >
              <option value="">
                {L("Version auswählen", "Select version")}
              </option>
              {versions
                .filter((row) => row.id !== version.id)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.version} · {bundleStatusLabel(row.status, locale)}
                  </option>
                ))}
            </select>
          </Field>
        )}
      </div>
      {(version.description || version.validFrom || version.validUntil) && (
        <dl className={detailStyles.facts}>
          {version.description && (
            <div>
              <dt>{L("Beschreibung", "Description")}</dt>
              <dd>{version.description}</dd>
            </div>
          )}
          {version.validFrom && (
            <div>
              <dt>{L("Gültig seit", "Valid from")}</dt>
              <dd>{version.validFrom.slice(0, 10)}</dd>
            </div>
          )}
          {version.validUntil && (
            <div>
              <dt>{L("Gültig bis", "Valid until")}</dt>
              <dd>{version.validUntil.slice(0, 10)}</dd>
            </div>
          )}
        </dl>
      )}
      <ComponentTable
        label={L("Komponenten der Version", "Version components")}
        headings={[
          L("Komponente", "Component"),
          L("Menge je Set", "Quantity per bundle"),
          L("Interne Bemerkung", "Internal note"),
          ...(comparison
            ? [
                (comparison.status === "active"
                  ? L("Aktuell aktive Version ", "Currently active version ")
                  : L("Vergleichsversion ", "Comparison version ")) +
                  comparison.version,
              ]
            : []),
        ]}
      >
        {version.components.map((row) => {
          const other = comparisonRows.get(row.articleId);
          return (
            <tr key={row.id}>
              <th scope="row">
                <Link href={articleHref(projectId, row.articleId)}>
                  {row.sku} · {row.name}
                </Link>
              </th>
              <td>
                {quantity(row.quantity, locale)} {row.unitCode}
              </td>
              <td>{row.note ?? "—"}</td>
              {comparison && (
                <td>
                  {other
                    ? `${quantity(other.quantity, locale)} ${other.unitCode}`
                    : L("Fehlt", "Absent")}
                </td>
              )}
            </tr>
          );
        })}
        {removed.map((row) => (
          <tr key={row.id}>
            <th scope="row">
              <Link href={articleHref(projectId, row.articleId)}>
                {row.sku} · {row.name}
              </Link>
            </th>
            <td>{L("Fehlt", "Absent")}</td>
            <td>—</td>
            <td>
              {quantity(row.quantity, locale)} {row.unitCode}
            </td>
          </tr>
        ))}
      </ComponentTable>
    </section>
  );
}

export function BundlePanel({
  draft,
  base,
  projectId,
  locale,
  write,
  catalog,
}: {
  draft: BundleDraft;
  base: string;
  projectId: string;
  locale: Locale;
  write: boolean;
  catalog: UnitCatalog["items"];
}) {
  const L = localize(locale);
  const id = useId();
  const draftError = useRef<HTMLDivElement>(null);
  const [create, setCreate] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const bom = draft.query.data;
  const fields = draft.fields;
  const editable = write && (create || draft.dirty || !!draft.currentDraft);
  const disabled = draft.saving || draft.stale || !draft.query.fresh;

  useEffect(() => {
    if (draft.error) draftError.current?.focus();
  }, [draft.error]);

  async function save() {
    if (await draft.save())
      setNotice(
        L("Stücklistenentwurf gespeichert.", "Bill of materials draft saved."),
      );
  }

  async function activate() {
    if (!(await draft.activate())) return;
    setConfirm(false);
    setCreate(false);
    setNotice(
      L(
        "Stücklistenversion aktiviert.",
        "Bill of materials version activated.",
      ),
    );
  }

  return (
    <div className={detailStyles.stack}>
      <BundleOverview draft={draft} locale={locale} projectId={projectId} />
      {notice && <p role="status">{notice}</p>}
      {draft.error && (
        <div tabIndex={-1} ref={draftError}>
          <Alert kind="error">{draft.error}</Alert>
        </div>
      )}
      {bom && write && !editable && (
        <div className={detailStyles.actions}>
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              setNotice(null);
              setCreate(true);
            }}
          >
            {bom.versions.length
              ? L(
                  "Neuen Stücklistenentwurf erstellen",
                  "Create new bill of materials draft",
                )
              : L("Stückliste erstellen", "Create bill of materials")}
          </Button>
        </div>
      )}
      {editable && (
        <fieldset className={styles.editor} disabled={disabled}>
          <legend className="field-label">
            {L("Stücklistenentwurf", "Bill of materials draft")}
          </legend>
          <div className={detailStyles.formGrid}>
            <Field>
              <FieldLabel htmlFor={id + "-description"}>
                {L("Beschreibung", "Description")}
              </FieldLabel>
              <Textarea
                id={id + "-description"}
                maxLength={800}
                value={fields.description}
                onChange={(event) =>
                  draft.update({ description: event.currentTarget.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + "-valid-until"}>
                {L("Gültig bis (einschließlich)", "Valid until (inclusive)")}
              </FieldLabel>
              <Input
                id={id + "-valid-until"}
                type="date"
                value={fields.validUntil}
                onChange={(event) =>
                  draft.update({ validUntil: event.currentTarget.value })
                }
              />
            </Field>
          </div>
          <ComponentPicker
            base={base}
            locale={locale}
            exclude={new Set(fields.components.map((row) => row.articleId))}
            onSelect={(row) =>
              draft.update({ components: [...fields.components, row] })
            }
          />
          <ol
            className={styles.components}
            aria-label={L("Komponenten im Entwurf", "Draft components")}
          >
            {fields.components.map((row, index) => (
              <ComponentFields
                key={row.articleId}
                row={row}
                index={index}
                count={fields.components.length}
                base={base}
                projectId={projectId}
                locale={locale}
                catalog={catalog}
                onChange={(patch) =>
                  draft.update({
                    components: fields.components.map((item, position) =>
                      position === index ? { ...item, ...patch } : item,
                    ),
                  })
                }
                onMove={(direction) => {
                  const copy = [...fields.components];
                  const other = index + direction;
                  [copy[index], copy[other]] = [copy[other]!, copy[index]!];
                  draft.update({ components: copy });
                }}
                onRemove={() =>
                  draft.update({
                    components: fields.components.filter(
                      (item) => item.articleId !== row.articleId,
                    ),
                  })
                }
              />
            ))}
          </ol>
          <div className={detailStyles.actions}>
            <Button
              type="button"
              disabled={!draft.dirty || !fields.components.length}
              onClick={() => void save()}
            >
              {L(
                "Stücklistenentwurf speichern",
                "Save bill of materials draft",
              )}
            </Button>
            {draft.currentDraft && (
              <Button
                type="button"
                variant="outline"
                disabled={draft.dirty}
                onClick={() => {
                  setNotice(null);
                  setConfirm(true);
                }}
              >
                {L("Version aktivieren", "Activate version")}
              </Button>
            )}
          </div>
        </fieldset>
      )}
      {editable && (draft.dirty || (create && !draft.currentDraft)) && (
        <div className={detailStyles.actions}>
          <Button
            type="button"
            variant="ghost"
            disabled={draft.saving}
            onClick={() => {
              draft.discard();
              setCreate(false);
              setNotice(null);
              draft.query.refresh();
            }}
          >
            {L("Änderungen verwerfen", "Discard changes")}
          </Button>
        </div>
      )}
      {bom && (
        <VersionHistory
          versions={bom.versions}
          active={draft.active}
          locale={locale}
          projectId={projectId}
        />
      )}
      {confirm && draft.currentDraft && (
        <Modal
          title={L(
            "Stücklistenversion aktivieren",
            "Activate bill of materials version",
          )}
          description={L(
            `Neue Verkaufsvorgänge verwenden Version ${draft.currentDraft.version}.`,
            `New sales operations will use version ${draft.currentDraft.version}.`,
          )}
          onClose={() => {
            if (!draft.saving) setConfirm(false);
          }}
        >
          {draft.error && <Alert kind="error">{draft.error}</Alert>}
          <div className={detailStyles.actions}>
            <Button
              type="button"
              disabled={disabled}
              onClick={() => void activate()}
            >
              {L("Aktivierung bestätigen", "Confirm activation")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={draft.saving}
              onClick={() => setConfirm(false)}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
