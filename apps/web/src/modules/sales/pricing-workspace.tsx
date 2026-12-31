"use client";

import { useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import Link from "next/link";
import { useShell } from "@/platform/shell/shell-context";
import { PriceChangeWorkflow } from "@/components/erp/price-change-workflow";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Checkbox,
  Select,
} from "@/components/ui/primitives";
import { put, useResource } from "@/lib/api";
import { formatDateOnly } from "@/lib/date-only";
import { salesPricingId, salesPricingSection } from "@/platform/erp/navigation";
import { ErpPageStar } from "@/platform/erp/workspace";
import { DateField } from "@/components/ui/date-field";
import { Toolbar } from "@/platform/ui/layout-patterns";
import { PageHead } from "@/platform/ui/collection";
import {
  ConfigurableTable,
  RecordTabs,
  type TableView,
  RecordWorkspace,
  ResizableRecordPane,
} from "@/platform/ui/record-workspace";
import {
  salesPriceCurrency,
  salesPriceRuleColumn,
  type SalesPriceListRevision,
  type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing";
import { priceChangeLimit } from "../../../../../packages/schemas/src/price-changes";
import { useFinanceAccess } from "./access";
import { PricingBulkTools, type PricingSelection } from "./pricing-bulk-tools";
import { PricingFilters } from "./pricing-filters";
import { SalesCostProposals } from "./sales-cost-proposals";
import { PriceListDerivations, PricingDraftWorkspace } from "./pricing-drafts";
import {
  PricingPublicationPanel,
  usePricingPublication,
} from "./pricing-publication";
import {
  PriceListEditor,
  PriceRuleEditor,
  priceKindLabel,
  pricingValueText,
} from "./pricing-editors";

type L10n = (de: string, en: string) => string;
type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
type Tab = "details" | "history";
type BrowseMode = "lists" | "article" | "conditions";
type Mode = BrowseMode | "drafts" | "changes" | "cost-proposals";
const isBrowseMode = (mode: Mode): mode is BrowseMode =>
  mode === "lists" || mode === "article" || mode === "conditions";
const bulkSelectionLimit = priceChangeLimit;
type Rule = SalesPriceRuleRevision & {
  article?: { sku: string; name: string } | null;
};
type Column =
  (typeof salesPriceRuleColumn.enum)[keyof typeof salesPriceRuleColumn.enum];
const defaultView: TableView<Column> = {
  columns: [
    { id: "kind", visible: true, width: 250 },
    { id: "amount", visible: true, width: 150 },
    { id: "unit", visible: true, width: 100 },
    { id: "currency", visible: true, width: 100 },
    { id: "validFrom", visible: true, width: 205 },
    { id: "version", visible: true, width: 100 },
  ],
  sort: { id: "validFrom", direction: "desc" },
};

export function PricingWorkspace() {
  const { project } = useWorkspace();
  const search = useSearchParams();
  const { owner } = useFinanceAccess();
  const articleId = salesPricingId(search.get("articleId"));
  const customerId = salesPricingId(search.get("customerId"));
  const groupId = salesPricingId(search.get("groupId"));
  const section = salesPricingSection(search, owner);
  return (
    <ScopedPricing
      key={project.id + search.toString()}
      {...{ articleId, customerId, groupId, section }}
    />
  );
}

function ScopedPricing({
  articleId,
  customerId,
  groupId,
  section,
}: {
  articleId?: string;
  customerId?: string;
  groupId?: string;
  section: BrowseMode | "drafts";
}) {
  const { project, locale, href } = useWorkspace();
  const shell = useShell();
  const { owner, write } = useFinanceAccess();
  const L: L10n = (de, en) => (locale === "de" ? de : en);
  const range = ({ validFrom, validUntil }: { validFrom: string; validUntil: string | null }) =>
    `${formatDateOnly(validFrom, locale)} – ${validUntil ? formatDateOnly(validUntil, locale) : "∞"}`;
  const [mode, setMode] = useState<Mode>(section);
  const [query, setQuery] = useState("");
  const [extendedFilters, setExtendedFilters] = useState<
    Record<string, string>
  >({});
  const [selection, setSelection] = useState<PricingSelection | null>(null);
  const [selectionCount, setSelectionCount] = useState(0);
  const [bulkInput, setBulkInput] = useState<unknown>(null);
  const [returnMode, setReturnMode] = useState<BrowseMode | null>(null);
  const [currency, setCurrency] = useState("");
  const [kind, setKind] = useState("");
  const [on, setOn] = useState("");
  const [listPage, setListPage] = useState(1);
  const [listSort, setListSort] = useState("code:asc");
  const [rulePage, setRulePage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [listId, setListId] = useState<string | null>(null);
  const [activeRule, setActiveRule] = useState<Rule | null>(null);
  const [editList, setEditList] = useState<
    SalesPriceListRevision | "new" | null
  >(null);
  const [editRule, setEditRule] = useState<Rule | "new" | null>(null);
  const [tab, setTab] = useState<Tab>("details");
  const [full, setFull] = useState(false);
  const [notice, setNotice] = useState("");
  const base = `/projects/${project.id}/sales/pricing`;
  const publication = usePricingPublication(`${base}/publications`, owner);
  const conditionMode = mode === "conditions" && owner;
  const rulesEndpoint = base + (conditionMode ? "/conditions" : "/rules");
  const preferencePath = rulesEndpoint + "/list-preference";
  const [localViews, setLocalViews] = useState<
    Record<string, TableView<Column>>
  >({});
  const [preferenceError, setPreferenceError] = useState(false);
  const preferenceQueue = useRef(Promise.resolve());
  const preference = useResource<{ preference: TableView<Column> | null }>(
    isBrowseMode(mode) ? preferencePath : null,
  );
  const view =
    localViews[rulesEndpoint] ??
    (preference.path === preferencePath ? preference.data?.preference : null) ??
    defaultView;
  function changeView(next: TableView<Column>) {
    setLocalViews((old) => ({ ...old, [rulesEndpoint]: next }));
    setRulePage(1);
    preferenceQueue.current = preferenceQueue.current.then(async () => {
      try {
        await put(preferencePath, { preference: next });
        setPreferenceError(false);
      } catch {
        setPreferenceError(true);
      }
    });
  }
  const listParams = new URLSearchParams({
    page: String(listPage),
    pageSize: "16",
    sort: listSort.split(":")[0]!,
    order: listSort.split(":")[1]!,
  });
  if (query.trim()) listParams.set("q", query.trim());
  if (currency) listParams.set("currency", currency);
  const listPath = mode === "lists" ? `${base}/lists?${listParams}` : null;
  const lists = useResource<Page<SalesPriceListRevision>>(listPath);
  const books = lists.path === listPath ? (lists.data?.items ?? []) : [];
  const pinnedListPath =
    mode === "lists" && listId && !books.some((book) => book.listId === listId)
      ? `${base}/lists?listId=${encodeURIComponent(listId)}`
      : null;
  const pinnedLists = useResource<Page<SalesPriceListRevision>>(pinnedListPath);
  const pinnedList =
    pinnedLists.path === pinnedListPath ? pinnedLists.data?.items[0] : null;
  const selectableLists = pinnedList ? [pinnedList, ...books] : books;
  const selectedList =
    selectableLists.find((book) => book.listId === listId) ??
    (listId ? null : selectableLists[0]) ??
    null;
  const subject = conditionMode
    ? customerId
      ? { scope: "customer" as const, id: customerId }
      : groupId
        ? { scope: "group" as const, id: groupId }
        : undefined
    : undefined;

  const rulesParams = new URLSearchParams({
    ...extendedFilters,
    page: String(rulePage),
    pageSize: "25",
    sort: view.sort.id,
    order: view.sort.direction,
  });
  if (mode === "lists" && selectedList)
    rulesParams.set("listId", selectedList.listId);
  if (mode === "article" && articleId) rulesParams.set("articleId", articleId);
  if (subject)
    rulesParams.set(
      subject.scope === "customer" ? "customerId" : "groupId",
      subject.id,
    );
  if (currency && mode !== "lists") rulesParams.set("currency", currency);
  if (kind) rulesParams.set("kind", kind);
  if (on) rulesParams.set("on", on);
  const rulePath =
    isBrowseMode(mode) && (mode !== "lists" || selectedList)
      ? `${rulesEndpoint}?${rulesParams}`
      : null;
  const rules = useResource<Page<Rule>>(rulePath);
  const historyPath =
    tab !== "history"
      ? null
      : activeRule
        ? `${rulesEndpoint}/${activeRule.ruleId}/history?page=${historyPage}`
        : mode === "lists" && selectedList
          ? `${base}/lists/${selectedList.listId}/history?page=${historyPage}`
          : null;
  const history = useResource<Page<Rule | SalesPriceListRevision>>(historyPath);
  const currentRules = rules.path === rulePath ? (rules.data?.items ?? []) : [];
  const stableTotal =
    rules.path === rulePath && !rules.loading ? (rules.data?.total ?? 0) : 0;
  const bulkScope = conditionMode ? "conditions" : "rules";
  const filterQuery = Object.fromEntries(
    [...rulesParams].filter(([key]) => key !== "page" && key !== "pageSize"),
  );
  const selectedIds = new Set(
    selection && "ruleIds" in selection ? selection.ruleIds : [],
  );
  const frozenQuery = selection && "query" in selection;
  function selectForBulk(ruleId: string, checked: boolean) {
    const ids = new Set(selectedIds);
    if (checked && ids.size < bulkSelectionLimit) ids.add(ruleId);
    if (!checked) ids.delete(ruleId);
    setSelection(ids.size ? { ruleIds: [...ids] } : null);
    setSelectionCount(ids.size);
  }
  function selectSearch() {
    setSelection({ query: filterQuery });
    setSelectionCount(stableTotal);
  }
  function clearSelection() {
    setSelection(null);
    setSelectionCount(0);
  }
  function openChange(input: unknown) {
    if (isBrowseMode(mode)) setReturnMode(mode);
    setBulkInput(input);
    setMode("changes");
  }

  function clearRecord() {
    setActiveRule(null);
    setTab("details");
    setFull(false);
    setHistoryPage(1);
    setRulePage(1);
  }
  function changeMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setKind("");
    setExtendedFilters({});
    clearSelection();
    clearRecord();
  }
  function selectBook(id: string) {
    setListId(id || null);
    clearRecord();
  }
  function selectReference(id: string) {
    setMode("lists");
    setQuery("");
    setListPage(1);
    setExtendedFilters({});
    selectBook(id);
  }
  function selectRule(rule: Rule) {
    setActiveRule(rule);
    setHistoryPage(1);
    setTab("details");
  }
  function showTab(next: Tab) {
    setTab(next);
    setHistoryPage(1);
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "details", label: L("Details", "Details") },
    { id: "history", label: L("Historie", "History") },
  ];
  const ruleArticle = activeRule?.article
    ? `${activeRule.article.sku} · ${activeRule.article.name}`
    : null;
  const title = activeRule
    ? (ruleArticle ?? priceKindLabel(activeRule.kind, L))
    : selectedList?.name;
  const canEdit =
    isBrowseMode(mode) &&
    write &&
    (mode !== "lists" || selectedList) &&
    (!conditionMode || owner);
  const hasDetail = Boolean(activeRule || (mode === "lists" && selectedList));
  const controls = (
    <div className="flex flex-wrap gap-ods-8">
      {canEdit && (
        <Button
          variant="outline"
          type="button"
          onClick={() =>
            activeRule ? setEditRule(activeRule) : setEditList(selectedList)
          }
        >
          {L("Version bearbeiten", "Edit revision")}
        </Button>
      )}
      {!full && (
        <Button variant="ghost" type="button" onClick={() => setFull(true)}>
          {L("Volldetail öffnen", "Open full detail")}
        </Button>
      )}
    </div>
  );
  const detail = (
    <>
      {tab === "details" && (
        <>
          {activeRule ? (
            <dl className="mb-[var(--ods-space-12)] grid gap-ods-8 sm:grid-cols-2">
              <div>
                <dt>{L("Regelart", "Rule type")}</dt>
                <dd>{priceKindLabel(activeRule.kind, L)}</dd>
              </div>
              <div>
                <dt>{L("Gültigkeit", "Validity")}</dt>
                <dd>{range(activeRule)}</dd>
              </div>
              <div>
                <dt>{L("Preis / Abschlag", "Price / discount")}</dt>
                <dd>
                  {pricingValueText(activeRule.value) ?? "—"}{" "}
                  {activeRule.currency} {activeRule.unitCode ?? ""}
                </dd>
              </div>
              <div>
                <dt>{L("Version", "Revision")}</dt>
                <dd>{activeRule.version}</dd>
              </div>
              <div>
                <dt>{L("Status", "Status")}</dt>
                <dd>
                  {activeRule.archived
                    ? L("Archiviert", "Archived")
                    : L("Freigegeben", "Published")}
                </dd>
              </div>
              {activeRule.value.kind === "price" &&
              activeRule.value.tiers?.length ? (
                <div>
                  <dt>{L("Preisstaffeln", "Price tiers")}</dt>
                  {activeRule.value.tiers.map(({ minimum, net }) => (
                    <dd key={minimum}>
                      {minimum} · {net} {activeRule.currency}
                    </dd>
                  ))}
                </div>
              ) : null}
            </dl>
          ) : (
            selectedList && (
              <p className="mb-[var(--ods-space-12)]">
                {selectedList.code} · {selectedList.currency} ·{" "}
                {range(selectedList)} · {L("Version", "Revision")}{" "}
                {selectedList.version}
              </p>
            )
          )}
          {controls}
        </>
      )}
      {tab === "history" && (
        <>
          {history.loading && <Loading />}
          {history.errorPath === historyPath && history.error && (
            <Alert kind="error">{history.error.message}</Alert>
          )}
          {history.path === historyPath && history.data && (
            <>
              <ul className="grid gap-ods-12">
                {history.data.items.map((row, index, revisions) => {
                  const previous = revisions[index + 1];
                  return (
                    <li
                      key={row.id}
                      className="rounded-ods-control border border-border p-[var(--ods-space-12)]"
                    >
                      <strong>
                        {L("Version", "Revision")} {row.version}
                      </strong>{" "}
                      ·{" "}
                      {row.archived
                        ? L("Archiviert", "Archived")
                        : L("Freigegeben", "Published")}
                      <p>
                        {"value" in row
                          ? (pricingValueText(row.value) ??
                            priceKindLabel(row.kind, L))
                          : row.name}{" "}
                        · {row.currency} · {range(row)}
                      </p>
                      {previous && (
                        <p className="text-ods-label text-ods-muted-text">
                          {L("Vorherige Revision", "Previous revision")}{" "}
                          {previous.version} ·{" "}
                          {"value" in previous
                            ? pricingValueText(previous.value)
                            : previous.name}
                        </p>
                      )}
                      <p className="break-all text-ods-label">
                        {L("Bearbeitet durch", "Recorded by")} {row.recordedBy}{" "}
                        ·{" "}
                        {new Intl.DateTimeFormat(locale, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(row.recordedAt))}
                      </p>
                    </li>
                  );
                })}
              </ul>
              <Pager L={L} data={history.data} update={setHistoryPage} />
            </>
          )}
        </>
      )}
    </>
  );

  return (
    <RecordWorkspace
      navigation={
        full ? (
          <div className="grid gap-ods-8">
            <Button
              variant="outline"
              type="button"
              onClick={() => setFull(false)}
            >
              {L("Zurück zu Preisen", "Back to prices")}
            </Button>
            {tabs.map(({ id, label }) => (
              <Button
                key={id}
                variant={tab === id ? "default" : "ghost"}
                onClick={() => showTab(id)}
              >
                {label}
              </Button>
            ))}
          </div>
        ) : (
          <div className="grid min-w-0 gap-ods-12">
            <nav
              className="grid gap-ods-4"
              aria-label={L("Preisbereiche", "Pricing sections")}
            >
              {(
                [
                  ["lists", L("Preislisten", "Price lists")],
                  ["article", L("Artikelwerte", "Article pricing")],
                  [
                    "drafts",
                    L("Rabattgruppen und Matrix", "Discount groups and matrix"),
                  ],
                  ...(owner
                    ? [
                        [
                          "conditions",
                          L("Kundenkonditionen", "Customer conditions"),
                        ],
                      ]
                    : []),
                  ["changes", L("Preisänderungen", "Price changes")],
                  ...(owner
                    ? [
                        [
                          "cost-proposals",
                          L("EK-Preisvorschläge", "Cost price proposals"),
                        ],
                      ]
                    : []),
                ] as [Mode, string][]
              ).map(([id, label]) => (
                <Button
                  key={id}
                  variant={mode === id ? "default" : "ghost"}
                  onClick={() => changeMode(id)}
                >
                  {label}
                </Button>
              ))}
            </nav>
            {mode === "lists" && (
              <>
                <label className="grid gap-ods-4">
                  {L("Preisliste suchen", "Find price list")}
                  <Input
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setListPage(1);
                      setListId(null);
                      clearRecord();
                    }}
                  />
                </label>
                <label className="grid min-w-0 gap-ods-4">
                  {L("Preislisten sortieren", "Sort price lists")}
                  <Select
                    density="compact"
                    className="min-w-0 w-full"
                    value={listSort}
                    onChange={(event) => {
                      setListSort(event.target.value);
                      setListPage(1);
                      setListId(null);
                      clearRecord();
                    }}
                  >
                    <option value="code:asc">
                      {L("Code aufsteigend", "Code ascending")}
                    </option>
                    <option value="code:desc">
                      {L("Code absteigend", "Code descending")}
                    </option>
                    <option value="name:asc">
                      {L("Name aufsteigend", "Name ascending")}
                    </option>
                    <option value="name:desc">
                      {L("Name absteigend", "Name descending")}
                    </option>
                    <option value="currency:asc">
                      {L("Währung aufsteigend", "Currency ascending")}
                    </option>
                    <option value="currency:desc">
                      {L("Währung absteigend", "Currency descending")}
                    </option>
                  </Select>
                </label>
                <label className="grid min-w-0 gap-ods-4 overflow-clip [overflow-clip-margin:6px]">
                  {L("Preisliste", "Price list")}
                  <Select
                    density="compact"
                    className="min-w-0 w-full truncate"
                    value={selectedList?.listId ?? ""}
                    onChange={(event) => selectBook(event.target.value)}
                  >
                    <option value="">
                      {L("Keine Preisliste", "No price list")}
                    </option>
                    {selectableLists.map((book) => (
                      <option key={book.listId} value={book.listId}>
                        {book.code} · {book.name} · {book.currency}
                      </option>
                    ))}
                  </Select>
                </label>
                {lists.errorPath === listPath && lists.error && (
                  <Alert kind="error">{lists.error.message}</Alert>
                )}
                {pinnedListPath &&
                  pinnedLists.errorPath === pinnedListPath &&
                  pinnedLists.error && (
                    <Alert kind="error">{pinnedLists.error.message}</Alert>
                  )}
                <Pager
                  L={L}
                  data={lists.path === listPath ? lists.data : null}
                  update={(page) => {
                    setListPage(page);
                    setListId(null);
                    clearRecord();
                  }}
                />
              </>
            )}
          </div>
        )
      }
    >
      <PageHead
        title={
          full
            ? (title ?? L("Preisdetails", "Price details"))
            : L("Preise und Konditionen", "Prices and conditions")
        }
        description={
          conditionMode
            ? L(
                "Verhandelte Preise, Zuordnungen und Rabatte",
                "Negotiated prices, assignments and discounts",
              )
            : L(
                "Verkaufspreise je Währung, Verkaufseinheit und Stichtag",
                "Sales prices by currency, sales unit and business date",
              )
        }
      >
        {!full && <ErpPageStar />}
        {!full && shell.features?.commerceChannelPricing &&
          shell.modules.some(({ id, enabled, access }) => id === "commerce" && enabled && (access === "owner" || access === "editor")) &&
          <Button asChild size="sm" variant="outline"><Link href={href(`/commerce/pricing${articleId ? `?articleId=${encodeURIComponent(articleId)}` : ""}`)}>
            {L("Kanalpreise", "Channel prices")}
          </Link></Button>}

        {!full && mode === "lists" && write && (
          <Button variant="outline" onClick={() => setEditList("new")}>
            {L("Preisliste anlegen", "Create price list")}
          </Button>
        )}
        {!full && canEdit && (
          <Button onClick={() => setEditRule("new")}>
            {L("Preisregel anlegen", "Create price rule")}
          </Button>
        )}
      </PageHead>
      {notice && <Alert>{notice}</Alert>}
      {(isBrowseMode(mode) || mode === "drafts") && (
        <PricingPublicationPanel publication={publication} L={L} />
      )}
      {mode === "changes" ? (
        <section className="grid gap-ods-12">
          {returnMode && (
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setMode(returnMode);
                  setReturnMode(null);
                }}
              >
                {L("Zurück zu Preisen", "Back to prices")}
              </Button>
            </div>
          )}
          <PriceChangeWorkflow
            projectId={project.id}
            base="/sales/pricing/price-changes"
            input={bulkInput}
            locale={locale}
            canPrepare={write}
            canApprove={owner}
            canPublish={owner}
            onPublished={() => {
              rules.refresh();
              history.refresh();
            }}
          />
        </section>
      ) : mode === "cost-proposals" && owner ? (
        <SalesCostProposals
          projectId={project.id}
          locale={locale}
          onSelect={openChange}
        />
      ) : mode === "drafts" ? (
        <PricingDraftWorkspace
          write={write}
          conditions={owner}
          publication={publication}
          L={L}
        />
      ) : full && hasDetail ? (
        <section className="mt-[var(--ods-space-16)] grid gap-ods-16">
          {detail}
          {tab === "details" && !activeRule && selectedList && (
            <PriceListDerivations
              list={selectedList}
              write={write}
              publication={publication}
              L={L}
              onSelectReference={selectReference}
            />
          )}
        </section>
      ) : (
        <>
          <Toolbar
            label={L("Preisfilter", "Price filters")}
            className="my-[var(--ods-space-16)] items-start"
            filters={
              <>
                <label className="grid gap-ods-4">
                  {L("Währung", "Currency")}
                  <Select
                    density="compact"
                    value={currency}
                    onChange={(event) => {
                      setCurrency(event.target.value);
                      setListId(null);
                      setListPage(1);
                      clearRecord();
                    }}
                  >
                    <option value="">{L("Alle", "All")}</option>
                    {salesPriceCurrency.options.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </Select>
                </label>
                <label className="grid gap-ods-4">
                  {L("Regelart", "Rule type")}
                  <Select
                    density="compact"
                    value={kind}
                    onChange={(event) => {
                      setKind(event.target.value);
                      clearRecord();
                    }}
                  >
                    <option value="">{L("Alle", "All")}</option>
                    {(conditionMode
                      ? (["price", "discount", "assignment"] as const)
                      : mode === "lists"
                        ? (["price"] as const)
                        : (["price", "retail", "floor"] as const)
                    ).map((value) => (
                      <option key={value} value={value}>
                        {priceKindLabel(value, L)}
                      </option>
                    ))}
                  </Select>
                </label>
                <DateField
                  label={L("Stichtag", "Business date")}
                  locale={locale}
                  density="compact"
                  value={on}
                  onChange={(event) => {
                    setOn(event.currentTarget.value);
                    clearRecord();
                  }}
                />
              </>
            }
          />
          {mode === "lists" && selectedList && (
            <div className="mb-[var(--ods-space-16)]">
              <PriceListDerivations
                list={selectedList}
                write={write}
                publication={publication}
                L={L}
                onSelectReference={selectReference}
              />
            </div>
          )}
          <PricingFilters
            key={mode}
            projectId={project.id}
            locale={locale}
            L={L}
            conditions={conditionMode}
            canReadConditions={owner}
            subjectFixed={Boolean(subject)}
            listFixed={mode === "lists"}
            applied={extendedFilters}
            onApply={(next) => {
              setExtendedFilters(next);
              clearRecord();
            }}
          />
          {rulePath && (
            <>
              <div
                className="my-[var(--ods-space-12)] flex flex-wrap items-center gap-ods-8"
                aria-label={L("Preisauswahl", "Price selection")}
              >
                <span role="status">
                  {frozenQuery
                    ? L(
                        `Filterauswahl: ${selectionCount} Regeln`,
                        `Filter selection: ${selectionCount} rules`,
                      )
                    : L(
                        `${selectionCount} Regeln ausgewählt`,
                        `${selectionCount} rules selected`,
                      )}
                </span>
                <Button
                  variant="outline"
                  type="button"
                  onClick={selectSearch}
                  disabled={
                    stableTotal === 0 || stableTotal > bulkSelectionLimit
                  }
                >
                  {L(
                    "Gefiltertes Ergebnis auswählen",
                    "Select filtered results",
                  )}
                </Button>
                {selection && (
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={clearSelection}
                  >
                    {L("Auswahl aufheben", "Clear selection")}
                  </Button>
                )}
                {stableTotal > bulkSelectionLimit && (
                  <span className="text-ods-label text-ods-muted-text">
                    {L(
                      "Filter neu eingrenzen oder einzelne Regeln auswählen.",
                      "Narrow the filter or select individual rules.",
                    )}
                  </span>
                )}
              </div>
            </>
          )}
          <PricingBulkTools
            projectId={project.id}
            scope={bulkScope}
            L={L}
            canPrepare={write}
            canCalculate={owner}
            selection={selection}
            selectedCount={selectionCount}
            selectedList={selectedList}
            currentQuery={filterQuery}
            exportAvailable={
              Boolean(rulePath) && stableTotal <= bulkSelectionLimit
            }
            onInput={openChange}
          />
          {rulePath && rules.loading && <Loading />}
          {rules.errorPath === rulePath && rules.error && (
            <Alert kind="error">{rules.error.message}</Alert>
          )}
          {!rules.loading && !currentRules.length && (
            <Empty
              title={L(
                "Keine Preisregeln vorhanden",
                "No price rules available",
              )}
            />
          )}
          {preferenceError && (
            <Alert kind="error">
              {L(
                "Tabellenansicht konnte nicht gespeichert werden.",
                "Table settings could not be saved.",
              )}
            </Alert>
          )}
          {currentRules.length > 0 && (
            <ConfigurableTable
              density="compact"
              label={L("Preisregeln", "Price rules")}
              rows={currentRules}
              columns={[
                {
                  id: "kind",
                  label: L("Regelart", "Rule type"),
                  primary: true,
                  render: (row) =>
                    row.article
                      ? `${row.article.sku} · ${row.article.name}`
                      : priceKindLabel(row.kind, L),
                  renderPrimary: (row, value, open) => (
                    <div className="flex min-w-0 items-center gap-ods-8">
                      <Checkbox
                        density="compact"
                        className="mx-[var(--ods-space-4)] shrink-0"
                        aria-label={L(
                          `Regel für ${row.article?.sku ?? row.kind} auswählen`,
                          `Select rule for ${row.article?.sku ?? row.kind}`,
                        )}
                        checked={Boolean(
                          selectedIds.has(row.ruleId) ||
                          (frozenQuery &&
                            JSON.stringify(selection.query) ===
                              JSON.stringify(filterQuery)),
                        )}
                        disabled={Boolean(
                          frozenQuery ||
                          (!selectedIds.has(row.ruleId) &&
                            selectedIds.size >= bulkSelectionLimit),
                        )}
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                        onChange={(event) =>
                          selectForBulk(row.ruleId, event.target.checked)
                        }
                      />
                      <span className="min-w-0 break-words">{value}</span>
                      {open}
                    </div>
                  ),
                },
                {
                  id: "amount",
                  label: L("Preis / Abschlag", "Price / discount"),
                  align: "end",
                  render: (row) => pricingValueText(row.value) ?? "—",
                },
                {
                  id: "unit",
                  label: L("Einheit", "Unit"),
                  render: (row) => row.unitCode ?? "—",
                },
                {
                  id: "currency",
                  label: L("Währung", "Currency"),
                  render: (row) => row.currency,
                },
                {
                  id: "validFrom",
                  label: L("Gültigkeit", "Validity"),
                  render: range,
                },
                {
                  id: "version",
                  label: L("Version", "Revision"),
                  render: (row) =>
                    row.archived
                      ? `${row.version} · ${L("Archiviert", "Archived")}`
                      : row.version,
                },
              ]}
              view={view}
              defaults={defaultView}
              onViewChange={changeView}
              rowId={(row) => row.ruleId}
              rowLabel={(row) =>
                row.article
                  ? `${row.article.sku} · ${row.article.name}`
                  : priceKindLabel(row.kind, L)
              }
              selectedId={activeRule?.ruleId ?? null}
              onSelect={selectRule}
              locale={locale}
              scrollKey={`${project.id}:${rulesEndpoint}:${selectedList?.listId ?? ""}`}
            />
          )}
          <Pager
            L={L}
            data={rules.path === rulePath ? rules.data : null}
            update={setRulePage}
          />
          {hasDetail && (
            <ResizableRecordPane
              title={title}
              label={L(
                "Preisdetails in der Höhe anpassen",
                "Resize pricing details",
              )}
            >
              <RecordTabs
                label={L("Preisdetails", "Pricing details")}
                tabs={tabs}
                active={tab}
                onChange={showTab}
              >
                {detail}
              </RecordTabs>
            </ResizableRecordPane>
          )}
        </>
      )}
      {editList && (
        <PriceListEditor
          path={base + "/lists"}
          current={editList === "new" ? null : editList}
          owner={owner}
          L={L}
          onClose={() => setEditList(null)}
          onPublish={(published) => {
            setEditList(null);
            setActiveRule(null);
            setListId(published.listId);
            setNotice(
              L(
                "Preislistenversion freigegeben.",
                "Price list revision published.",
              ),
            );
            lists.refresh();
            history.refresh();
          }}
        />
      )}
      {editRule && (
        <PriceRuleEditor
          endpoint={rulesEndpoint}
          list={mode === "lists" ? selectedList : null}
          selected={editRule === "new" ? null : editRule}
          conditions={conditionMode}
          subject={subject}
          articleId={articleId}
          owner={owner}
          L={L}
          onClose={() => setEditRule(null)}
          onPublish={(published) => {
            setEditRule(null);
            setActiveRule(published);
            setNotice(
              L("Preisversion freigegeben.", "Price revision published."),
            );
            rules.refresh();
            history.refresh();
          }}
        />
      )}
    </RecordWorkspace>
  );
}

function Pager({
  L,
  data,
  update,
}: {
  L: L10n;
  data: Pick<Page<unknown>, "page" | "pageSize" | "total"> | null;
  update: (page: number) => void;
}) {
  if (!data || (data.page === 1 && data.total <= data.pageSize)) return null;
  return (
    <div className="my-[var(--ods-space-8)] flex flex-wrap items-center gap-ods-8">
      <Button
        variant="ghost"
        type="button"
        disabled={data.page <= 1}
        onClick={() => update(data.page - 1)}
      >
        {L("Zurück", "Previous")}
      </Button>
      <span>
        {L("Seite", "Page")} {data.page}
      </span>
      <Button
        variant="ghost"
        type="button"
        disabled={data.page * data.pageSize >= data.total}
        onClick={() => update(data.page + 1)}
      >
        {L("Weiter", "Next")}
      </Button>
    </div>
  );
}
