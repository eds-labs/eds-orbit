"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { api, ApiError, post, when } from "@/lib/api";
import { PageHead } from "@/platform/ui/collection";
import { useModuleAccess } from "@/platform/ui/module-access";
import type {
  DirectCandidates,
  DirectFulfillmentSummary,
  DirectPurchaseReleasePreview,
  DirectPurchasingDetail,
  DirectPurchasingQueue,
  DirectPurchasingRow,
} from "../../../../../packages/schemas/src/direct-fulfillment";
import type { SupplierDropshippingFeeView } from "../../../../../packages/schemas/src/purchasing-dropshipping-fee";
import type {
  SupplierFreight,
  SupplierFreightView,
} from "../../../../../packages/schemas/src/purchasing-freight";
import type { SupplierOrderMinimumView } from "../../../../../packages/schemas/src/purchasing-order-minimum";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./direct-fulfillment.module.css";
import layout from "./supplier-workspace.module.css";

type Labels = ReturnType<typeof label>;
type Released = NonNullable<DirectPurchasingDetail["released"]>;
type SupplierTerms = Pick<
  DirectCandidates["suppliers"][number],
  "supplierVersion" | "fee" | "minimumOrder" | "freight"
>;

const route = "purchasing/direct-fulfillment";
const recordId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function exactAmount(net: string, currency: string, locale: string) {
  return `${locale === "de" ? net.replace(".", ",") : net} ${currency}`;
}

export function PurchasingDirectFulfillment() {
  const { identity, project } = useWorkspace();
  return <Workspace key={`${identity.user.id}:${project.id}`} />;
}

function FulfillmentState({
  state,
  L,
}: {
  state: DirectPurchasingRow["state"];
  L: Labels;
}) {
  const descriptions = {
    requested: L("Freigabe ausstehend", "Awaiting release"),
    released: L("Freigegeben", "Released"),
    dispatched: L("Versandt", "Dispatched"),
    cancelled: L("Storniert", "Cancelled"),
  };
  return (
    <Badge
      tone={
        state === "requested"
          ? "warning"
          : state === "cancelled"
            ? "neutral"
            : "success"
      }
    >
      {descriptions[state]}
    </Badge>
  );
}

function Workspace() {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const { owner } = useModuleAccess("purchasing");
  const params = useSearchParams();
  const selected = params?.get("fulfillment");
  const id =
    owner && selected && recordId.test(selected)
      ? selected.toLowerCase()
      : null;
  const requestedPage = Number(params?.get("page") ?? 1);
  const page =
    Number.isInteger(requestedPage) &&
    requestedPage >= 1 &&
    requestedPage <= 1000
      ? requestedPage
      : 1;
  const projectPath = `/p/${encodeURIComponent(project.id)}`;
  const purchasing = `/projects/${encodeURIComponent(project.id)}/purchasing`;
  const base = `/projects/${encodeURIComponent(project.id)}/fulfillment/dropshipping/purchasing`;
  const queuePath = `${projectPath}/${route}`;
  const href = (target: number, fulfillment?: string) => {
    const query = new URLSearchParams();
    if (target > 1) query.set("page", String(target));
    if (fulfillment) query.set("fulfillment", fulfillment);
    return query.size ? `${queuePath}?${query}` : queuePath;
  };
  const queue = useScopedResource<DirectPurchasingQueue>(
    id ? null : `${base}?page=${page}`,
  );
  const heading = useRef<HTMLDivElement>(null);
  const openId = useRef<string | null>(null);
  useEffect(() => {
    if (id) {
      openId.current = id;
    } else if (openId.current && queue.data) {
      const row = document.getElementById(
        `direct-fulfillment-${openId.current}`,
      );
      (row ?? heading.current)?.focus();
      openId.current = null;
    }
  }, [id, queue.data]);

  return (
    <div className={layout.stack}>
      <div ref={heading} tabIndex={-1}>
        <PageHead
          title={L("Dropshipping-Bestellungen", "Dropshipping orders")}
          description={L(
            "Direktversand aus dem Vertrieb prüfen und für Lieferanten freigeben.",
            "Review direct requests from Sales and release them for suppliers.",
          )}
        >
          {!id && (
            <Button asChild variant="outline">
              <Link href={`${projectPath}/purchasing/orders`}>
                {L("Bestellungen", "Purchase orders")}
              </Link>
            </Button>
          )}
        </PageHead>
      </div>
      {id ? (
        <Record
          key={id}
          path={`${base}/${id}`}
          purchasing={purchasing}
          projectPath={projectPath}
          queueHref={href(page)}
        />
      ) : (
        <>
          {queue.loading && (
            <Loading
              label={L("Bestellungen werden geladen …", "Loading orders…")}
            />
          )}
          {queue.error && (
            <Alert kind="error">
              {purchasingError(queue.error, locale)}{" "}
              <Button variant="outline" type="button" onClick={queue.refresh}>
                {L("Erneut versuchen", "Try again")}
              </Button>
            </Alert>
          )}
          {queue.data && (
            <section
              className={`panel ${styles.surface}`}
              aria-label={L(
                "Direktversand aus dem Vertrieb",
                "Direct fulfillment requests",
              )}
            >
              {queue.data.items.length === 0 ? (
                <Empty
                  title={L(
                    "Keine Dropshipping-Bestellungen",
                    "No dropshipping orders",
                  )}
                />
              ) : (
                <ul className={layout.sourceList}>
                  {queue.data.items.map((row) => (
                    <li
                      key={row.id}
                      className={`${layout.sourceRow} ${styles.queueRow}`}
                    >
                      <div>
                        {owner ? (
                          <Link
                            id={`direct-fulfillment-${row.id}`}
                            className="row-button"
                            href={href(page, row.id)}
                          >
                            {L("Kundenauftrag", "Sales order")}{" "}
                            {row.salesOrderId}
                          </Link>
                        ) : (
                          <strong>
                            {L("Kundenauftrag", "Sales order")}{" "}
                            {row.salesOrderId}
                          </strong>
                        )}
                        <div className="muted">
                          {row.country} ·{" "}
                          {when(row.createdAt, locale, project.timezone)}
                        </div>
                      </div>
                      <FulfillmentState state={row.state} L={L} />
                      {row.tracking && (
                        <span className="muted">
                          {L("Sendungsnummer", "Tracking number")}{" "}
                          {row.tracking.number}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {(page > 1 || queue.data.hasNextPage) && (
                <nav
                  className={styles.paging}
                  aria-label={L("Bestellseiten", "Order pages")}
                >
                  {page > 1 && (
                    <Button asChild variant="outline">
                      <Link href={href(page - 1)}>
                        {L("Zurück", "Previous")}
                      </Link>
                    </Button>
                  )}
                  <span>
                    {L("Seite", "Page")} {page}
                  </span>
                  {page < 1000 && queue.data.hasNextPage && (
                    <Button asChild variant="outline">
                      <Link href={href(page + 1)}>{L("Weiter", "Next")}</Link>
                    </Button>
                  )}
                </nav>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Record({
  path,
  purchasing,
  projectPath,
  queueHref,
}: {
  path: string;
  purchasing: string;
  projectPath: string;
  queueHref: string;
}) {
  const { locale, project } = useWorkspace();
  const L = label(locale);
  const record = useScopedResource<DirectPurchasingDetail>(path);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const details = record.data;
  const loaded = Boolean(details);
  useEffect(() => {
    if (loaded) title.current?.focus();
  }, [loaded]);

  function refresh() {
    setDirty(false);
    record.refresh();
  }

  return (
    <div className={layout.stack}>
      <div className={layout.actions}>
        <Button asChild variant="outline">
          <Link
            href={queueHref}
            onNavigate={(event) => {
              if (
                busy ||
                (dirty &&
                  !window.confirm(
                    L("Auswahl verwerfen?", "Discard the selection?"),
                  ))
              )
                event.preventDefault();
            }}
          >
            {L("Zurück zur Liste", "Back to list")}
          </Link>
        </Button>
      </div>
      {record.loading && (
        <Loading label={L("Bestellung wird geladen …", "Loading order…")} />
      )}
      {record.error && (
        <Alert kind="error">
          {purchasingError(record.error, locale)}{" "}
          <Button type="button" variant="outline" onClick={refresh}>
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      )}
      {details && (
        <section
          className={`panel ${styles.surface} ${layout.stack}`}
          aria-labelledby="direct-order-heading"
        >
          <div className={styles.recordHead}>
            <div>
              <h2 id="direct-order-heading" ref={title} tabIndex={-1}>
                {L("Kundenauftrag", "Sales order")} {details.salesOrderId}
              </h2>
              <p className="muted">
                {L("Zielland", "Destination country")} {details.country}
              </p>
            </div>
            <FulfillmentState state={details.state} L={L} />
          </div>
          {details.tracking && (
            <p>
              {L("Sendungsnummer", "Tracking number")} {details.tracking.number}{" "}
              · {details.tracking.carrier}
            </p>
          )}
          {details.state === "requested" && (
            <ReleaseForm
              key={details.version}
              details={details}
              path={path}
              purchasing={purchasing}
              projectPath={projectPath}
              disabled={cancelOpen}
              onBusy={setBusy}
              onDirty={setDirty}
              onChanged={refresh}
            />
          )}
          {details.released &&
            (details.state === "released" ||
              details.state === "dispatched") && (
              <ReleasedOrder
                reference={details.id}
                released={details.released}
                L={L}
                locale={locale}
                timezone={project.timezone}
                ready={details.state === "released"}
              />
            )}
          {(details.state === "requested" || details.state === "released") && (
            <div className={layout.actions}>
              <Button
                variant="outline"
                type="button"
                disabled={busy}
                onClick={() => setCancelOpen(true)}
              >
                {L("Direktversand stornieren", "Cancel direct fulfillment")}
              </Button>
            </div>
          )}
        </section>
      )}
      {details && cancelOpen && (
        <CancelDialog
          path={path}
          version={details.version}
          onClose={() => setCancelOpen(false)}
          onCanceled={() => {
            setCancelOpen(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ReleaseForm({
  details,
  path,
  purchasing,
  projectPath,
  disabled,
  onBusy,
  onDirty,
  onChanged,
}: {
  details: DirectPurchasingDetail;
  path: string;
  purchasing: string;
  projectPath: string;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onChanged: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const candidatePath = `${path}/candidates`;
  const initial = useScopedResource<DirectCandidates>(candidatePath);
  const [more, setMore] = useState<DirectCandidates | null>(null);
  const [needsReconciliation, setNeedsReconciliation] = useState(false);
  const [needsTermsRefresh, setNeedsTermsRefresh] = useState(false);
  const [preview, setPreview] = useState<DirectPurchaseReleasePreview | null>(
    null,
  );
  const [supplierId, setSupplierId] = useState("");
  const [refreshedTerms, setRefreshedTerms] = useState<SupplierTerms | null>(
    null,
  );
  const [sources, setSources] = useState<Record<string, string>>({});
  const [currency, setCurrency] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [operation, setOperation] = useState<
    "reload" | "preview" | "release" | null
  >(null);
  const pending = operation !== null;
  const [error, setError] = useState<string | null>(null);
  const paging = useRef(false);
  const saving = useRef(false);
  const termsPreview = useRef<HTMLDListElement>(null);
  const amountsPreview = useRef<HTMLDivElement>(null);
  const suppliers = [
    ...(initial.data?.suppliers ?? []),
    ...(more?.suppliers ?? []),
  ];
  const supplier = suppliers.find((item) => item.supplierId === supplierId);
  const terms = supplier && (refreshedTerms ?? supplier);
  const feeCurrency = terms?.fee?.currency;
  const feeCurrencyMismatch = Boolean(
    feeCurrency && currency && feeCurrency !== currency,
  );
  const minimumCurrency = terms?.minimumOrder?.currency;
  const minimumCurrencyMismatch = Boolean(
    minimumCurrency && currency && minimumCurrency !== currency,
  );
  const freightCurrency = terms?.freight?.currency;
  const freightCurrencyMismatch = Boolean(
    freightCurrency && currency && freightCurrency !== currency,
  );
  const requiresPreview = Boolean(terms?.minimumOrder || terms?.freight);
  const cursor = more
    ? more.nextAfterSupplierId
    : initial.data?.nextAfterSupplierId;
  const firstSource = supplier?.lines[0]?.sources[0]?.sourceId;
  const options = useScopedResource<{ currencies: string[] }>(
    firstSource
      ? `${purchasing}/suppliers/${supplierId}/sources/${firstSource}/price-options`
      : null,
  );
  const canCheckAmounts = Boolean(
    terms &&
    !needsTermsRefresh &&
    !feeCurrencyMismatch &&
    !minimumCurrencyMismatch &&
    !freightCurrencyMismatch &&
    options.data?.currencies.includes(currency) &&
    details.lines.every(({ lineId }) => sources[lineId]),
  );
  const canRelease =
    canCheckAmounts && (!requiresPreview || preview?.state === "ready");
  useEffect(() => {
    if (preview) amountsPreview.current?.focus();
  }, [preview]);

  function selection(supplierVersion: number) {
    return {
      expectedVersion: details.version,
      expectedSupplierVersion: supplierVersion,
      supplierId,
      currency,
      lines: details.lines.map(({ lineId }) => ({
        lineId,
        sourceId: sources[lineId],
      })),
    };
  }

  async function loadMore() {
    if (!cursor || paging.current) return;
    paging.current = true;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await api<DirectCandidates>(
        `${candidatePath}?afterSupplierId=${encodeURIComponent(cursor)}`,
      );
      setMore({
        suppliers: [...(more?.suppliers ?? []), ...next.suppliers],
        nextAfterSupplierId: next.nextAfterSupplierId,
      });
    } catch (issue) {
      setError(directError(issue, locale));
    } finally {
      paging.current = false;
      setLoadingMore(false);
    }
  }

  function choose(id: string) {
    const choice = suppliers.find((item) => item.supplierId === id);
    setSupplierId(id);
    setSources(
      Object.fromEntries(
        (choice?.lines ?? []).map(({ lineId, sources: candidates }) => [
          lineId,
          candidates.length === 1 ? candidates[0]!.sourceId : "",
        ]),
      ),
    );
    setCurrency("");
    setNeedsReconciliation(false);
    setNeedsTermsRefresh(false);
    setRefreshedTerms(null);
    setPreview(null);
    setError(null);
    onDirty(Boolean(id));
  }

  async function reloadSupplierTerms() {
    if (saving.current || !supplier) return;
    saving.current = true;
    setOperation("reload");
    onBusy(true);
    setError(null);
    setPreview(null);
    try {
      const supplierPath = `${purchasing}/suppliers/${supplier.supplierId}`;
      const [fee, minimum, freight] = await Promise.all([
        api<SupplierDropshippingFeeView>(`${supplierPath}/dropshipping-fee`),
        api<SupplierOrderMinimumView>(`${supplierPath}/order-minimum`),
        api<SupplierFreightView>(`${supplierPath}/freight`),
      ]);
      if (fee.version !== minimum.version || fee.version !== freight.version) {
        setError(
          L(
            "Die Lieferantenkonditionen wurden beim Laden geändert. Lade sie erneut.",
            "The supplier terms changed while loading. Reload them again.",
          ),
        );
        return;
      }
      setRefreshedTerms({
        supplierVersion: minimum.version,
        fee: fee.fee,
        minimumOrder: minimum.minimumOrder,
        freight: freight.freight,
      });
      setNeedsTermsRefresh(false);
      termsPreview.current?.focus();
    } catch (issue) {
      setError(directError(issue, locale));
    } finally {
      saving.current = false;
      setOperation(null);
      onBusy(false);
    }
  }

  async function previewAmounts() {
    if (saving.current || !terms || !canCheckAmounts) return;
    saving.current = true;
    setOperation("preview");
    onBusy(true);
    setPreview(null);
    setError(null);
    try {
      const review = await post<DirectPurchaseReleasePreview>(
        `${path}/issue-amounts`,
        selection(terms.supplierVersion),
      );
      setRefreshedTerms({
        supplierVersion: review.supplierVersion,
        fee: review.fee,
        minimumOrder: review.amounts.minimumOrder ?? null,
        freight: review.amounts.freight ?? null,
      });
      setPreview(review);
    } catch (issue) {
      setError(directError(issue, locale));
      if (
        issue instanceof ApiError &&
        (issue.code === "DROPSHIPPING_FEE_CURRENCY_MISMATCH" ||
          issue.code === "PURCHASE_FREIGHT_CURRENCY_MISMATCH")
      )
        setNeedsTermsRefresh(true);
    } finally {
      saving.current = false;
      setOperation(null);
      onBusy(false);
    }
  }

  async function release(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !terms || !canRelease) return;
    saving.current = true;
    setOperation("release");
    onBusy(true);
    setError(null);
    try {
      await post<DirectFulfillmentSummary>(`${path}/release`, {
        ...selection(terms.supplierVersion),
        ...(preview && { expectedPreviewToken: preview.previewToken }),
      });
      onChanged();
    } catch (issue) {
      setError(directError(issue, locale));
      const code = issue instanceof ApiError ? issue.code : null;
      const termsChanged =
        code === "DROPSHIPPING_FEE_VERSION_CONFLICT" ||
        code === "PURCHASE_MINIMUM_VERSION_CONFLICT" ||
        code === "PURCHASE_FREIGHT_VERSION_CONFLICT" ||
        code === "PURCHASE_FREIGHT_CURRENCY_MISMATCH";
      setNeedsTermsRefresh(termsChanged);
      if (
        termsChanged ||
        code === "PURCHASE_MINIMUM_PREVIEW_CHANGED" ||
        code === "PURCHASE_MINIMUM_ORDER_VALUE"
      )
        setPreview(null);
      setNeedsReconciliation(
        !(issue instanceof ApiError) ||
          issue.status >= 500 ||
          ["VERSION_CONFLICT", "DIRECT_FULFILLMENT_STATE_CONFLICT"].includes(
            issue.code,
          ),
      );
    } finally {
      saving.current = false;
      setOperation(null);
      onBusy(false);
    }
  }

  return (
    <form
      className={layout.stack}
      onSubmit={release}
      aria-label={L("Einkaufsfreigabe", "Purchase release")}
    >
      {initial.loading && (
        <Loading
          label={L(
            "Bezugsquellen werden geprüft …",
            "Checking supplier sources…",
          )}
        />
      )}
      {initial.error && (
        <Alert kind="error">
          {directError(initial.error, locale)}{" "}
          <Button variant="outline" type="button" onClick={initial.refresh}>
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      )}
      {initial.data && suppliers.length === 0 && (
        <Alert>
          {L(
            "Kein Lieferant ist für alle Positionen und dieses Zielland freigegeben.",
            "No supplier is approved for every line and this destination.",
          )}
        </Alert>
      )}
      {suppliers.length > 0 && (
        <>
          <div className={layout.formGrid}>
            <label className={layout.field}>
              <span className="field-label">{L("Lieferant", "Supplier")}</span>
              <select
                className="input"
                required
                value={supplierId}
                disabled={disabled || pending}
                onChange={(event) => choose(event.currentTarget.value)}
              >
                <option value="">
                  {L("Lieferant wählen", "Select supplier")}
                </option>
                {suppliers.map((item) => (
                  <option key={item.supplierId} value={item.supplierId}>
                    {item.supplierName}
                  </option>
                ))}
              </select>
            </label>
            <label className={layout.field}>
              <span className="field-label">
                {L("Einkaufswährung", "Purchase currency")}
              </span>
              <select
                className="input"
                required
                disabled={disabled || pending || !options.data}
                aria-invalid={
                  feeCurrencyMismatch ||
                  minimumCurrencyMismatch ||
                  freightCurrencyMismatch ||
                  undefined
                }
                aria-describedby={
                  [
                    feeCurrencyMismatch && "direct-fee-currency-mismatch",
                    minimumCurrencyMismatch &&
                      "direct-order-minimum-currency-mismatch",
                    freightCurrencyMismatch &&
                      "direct-freight-currency-mismatch",
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                value={currency}
                onChange={(event) => {
                  setCurrency(event.currentTarget.value);
                  setPreview(null);
                  setError(null);
                  setNeedsReconciliation(false);
                }}
              >
                <option value="">
                  {L("Währung wählen", "Select currency")}
                </option>
                {options.data?.currencies.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {terms && !preview && (
            <dl
              className={styles.details}
              aria-live="polite"
              ref={termsPreview}
              tabIndex={-1}
            >
              <div>
                <dt>
                  {L("Dropshipping-Gebühr (netto)", "Dropshipping fee (net)")}
                </dt>
                <dd>
                  {terms.fee
                    ? exactAmount(terms.fee.net, terms.fee.currency, locale)
                    : L("Keine Gebühr hinterlegt", "No fee configured")}
                </dd>
              </div>
              {terms.minimumOrder && (
                <>
                  <div>
                    <dt>
                      {L(
                        "Mindestbestellwert (netto)",
                        "Minimum order value (net)",
                      )}
                    </dt>
                    <dd>
                      {exactAmount(
                        terms.minimumOrder.minimumNet,
                        terms.minimumOrder.currency,
                        locale,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      {L(
                        "Mindermengenzuschlag (netto)",
                        "Small-order surcharge (net)",
                      )}
                    </dt>
                    <dd>
                      {terms.minimumOrder.surchargeNet === null
                        ? L(
                            "Bestellungen unter der Grenze sind gesperrt.",
                            "Orders below the minimum are blocked.",
                          )
                        : exactAmount(
                            terms.minimumOrder.surchargeNet,
                            terms.minimumOrder.currency,
                            locale,
                          )}
                    </dd>
                  </div>
                </>
              )}
              {terms.freight && (
                <FreightAmounts freight={terms.freight} locale={locale} />
              )}
            </dl>
          )}
          {feeCurrencyMismatch && (
            <Alert kind="warning">
              <span id="direct-fee-currency-mismatch">
                {L(
                  `Die Gebühr lautet auf ${feeCurrency}. Die Einkaufswährung muss übereinstimmen.`,
                  `The fee is in ${feeCurrency}. The purchase currency must match.`,
                )}
              </span>
            </Alert>
          )}
          {minimumCurrencyMismatch && (
            <Alert kind="warning">
              <span id="direct-order-minimum-currency-mismatch">
                {L(
                  `Der Mindestbestellwert lautet auf ${minimumCurrency}. Die Einkaufswährung muss übereinstimmen.`,
                  `The minimum order value is in ${minimumCurrency}. The purchase currency must match.`,
                )}
              </span>
            </Alert>
          )}
          {freightCurrencyMismatch && (
            <Alert kind="warning">
              <span id="direct-freight-currency-mismatch">
                {L(
                  `Die Frachtkosten lauten auf ${freightCurrency}. Die Einkaufswährung muss übereinstimmen.`,
                  `Freight charges are in ${freightCurrency}. The purchase currency must match.`,
                )}
              </span>
            </Alert>
          )}
          {cursor && (
            <div className={layout.actions}>
              <Button
                variant="outline"
                type="button"
                disabled={disabled || loadingMore || pending}
                onClick={loadMore}
              >
                {L("Weitere Lieferanten laden", "Load more suppliers")}
              </Button>
            </div>
          )}
          {options.error && (
            <Alert kind="error">
              {directError(options.error, locale)}{" "}
              <Button variant="outline" type="button" onClick={options.refresh}>
                {L("Erneut versuchen", "Try again")}
              </Button>
            </Alert>
          )}
          <ul className={layout.sourceList}>
            {details.lines.map(({ lineId, articleId, quantity }, index) => {
              const available =
                supplier?.lines.find((entry) => entry.lineId === lineId)
                  ?.sources ?? [];
              return (
                <li
                  className={`${layout.sourceRow} ${styles.queueRow}`}
                  key={lineId}
                >
                  <div>
                    <strong>
                      {L("Position", "Line")} {index + 1} ·{" "}
                      {L("Menge", "Quantity")} {quantity}
                    </strong>{" "}
                    <Link
                      href={`${projectPath}/inventory/articles/${articleId}`}
                    >
                      {L("Artikel öffnen", "Open article")}
                    </Link>
                  </div>
                  {supplier && (
                    <label className={layout.field}>
                      <span className="field-label">
                        {L("Bezugsquelle für Position", "Source for line")}{" "}
                        {index + 1}
                      </span>
                      <select
                        className="input"
                        required
                        disabled={disabled || pending}
                        value={sources[lineId] ?? ""}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          setPreview(null);
                          setError(null);
                          setSources((current) => ({
                            ...current,
                            [lineId]: value,
                          }));
                        }}
                      >
                        <option value="">
                          {L("Bezugsquelle wählen", "Select source")}
                        </option>
                        {available.map((source) => (
                          <option key={source.sourceId} value={source.sourceId}>
                            {source.supplierSku}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          {preview && (
            <div
              className={layout.stack}
              aria-live="polite"
              ref={amountsPreview}
              tabIndex={-1}
            >
              {preview.state === "minimum_blocked" && (
                <Alert kind="warning">
                  {L(
                    "Der Warenwert liegt unter dem Mindestbestellwert. Für diesen Lieferanten ist kein Zuschlag hinterlegt, daher bleibt die Freigabe gesperrt.",
                    "The goods subtotal is below the minimum order value. This supplier has no surcharge configured, so the order cannot be released.",
                  )}
                </Alert>
              )}
              {preview.state === "currency_mismatch" && (
                <Alert kind="warning">
                  {L(
                    "Die Währung der Bestellung stimmt nicht mit der Währung des Mindestbestellwerts überein.",
                    "The purchase currency must match the minimum order currency.",
                  )}
                </Alert>
              )}
              <PurchaseAmounts
                amounts={{ ...preview.amounts, fee: preview.fee }}
                currency={preview.currency}
                locale={locale}
                showTotal={preview.state === "ready"}
              />
            </div>
          )}
          <div className={layout.actions}>
            {requiresPreview && (
              <Button
                variant="outline"
                type="button"
                disabled={disabled || pending || !canCheckAmounts}
                onClick={previewAmounts}
              >
                {operation === "preview"
                  ? L(
                      "Bestellbeträge werden geprüft …",
                      "Previewing purchase amounts…",
                    )
                  : L("Bestellbeträge prüfen", "Preview purchase amounts")}
              </Button>
            )}
            <Button type="submit" disabled={disabled || pending || !canRelease}>
              {operation === "release"
                ? L("Freigabe läuft …", "Releasing…")
                : L("Direktversand freigeben", "Release direct fulfillment")}
            </Button>
          </div>
        </>
      )}
      {error && (
        <Alert kind="error">
          {error}{" "}
          {needsReconciliation && (
            <Button variant="outline" type="button" onClick={onChanged}>
              {L("Aktuellen Status laden", "Load current status")}
            </Button>
          )}
        </Alert>
      )}
      {needsTermsRefresh && (
        <div className={layout.actions}>
          <Button
            variant="outline"
            type="button"
            disabled={disabled || pending}
            onClick={reloadSupplierTerms}
          >
            {operation === "reload"
              ? L(
                  "Lieferantenkonditionen werden geladen …",
                  "Loading supplier terms…",
                )
              : requiresPreview
                ? L(
                    "Lieferantenkonditionen aktualisieren",
                    "Reload supplier terms",
                  )
                : L("Lieferantengebühr aktualisieren", "Reload supplier fee")}
          </Button>
        </div>
      )}
    </form>
  );
}

function ReleasedOrder({
  reference,
  released,
  L,
  locale,
  timezone,
  ready,
}: {
  reference: string;
  released: Released;
  L: Labels;
  locale: "de" | "en";
  timezone: string;
  ready: boolean;
}) {
  const { address, quote } = released;
  return (
    <div className={layout.stack}>
      <h3>
        {ready
          ? L("Übergabe an den Lieferanten", "Supplier handoff")
          : L("Freigegebene Einkaufsdaten", "Released purchase details")}
      </h3>
      {ready && (
        <p>
          {L(
            "Gib dem Lieferanten diese Referenz, Positionen und Lieferadresse über euren vereinbarten Kanal weiter.",
            "Share this reference, the order lines and the address with the supplier through your agreed channel.",
          )}
        </p>
      )}
      <dl className={styles.details}>
        <div>
          <dt>{L("Versandreferenz", "Fulfillment reference")}</dt>
          <dd>{reference}</dd>
        </div>
        <div>
          <dt>{L("Lieferant", "Supplier")}</dt>
          <dd>{quote.supplierName}</dd>
        </div>
        <div>
          <dt>{L("Freigegeben am", "Released at")}</dt>
          <dd>{when(released.at, locale, timezone)}</dd>
        </div>
        <div>
          <dt>{L("Lieferadresse", "Delivery address")}</dt>
          <dd>
            <address>
              {address.name}
              <br />
              {address.street}
              <br />
              {address.postalCode} {address.city}
              <br />
              {address.country}
            </address>
          </dd>
        </div>
      </dl>
      <ul className={layout.sourceList}>
        {quote.lines.map((line) => (
          <li
            key={line.lineId}
            className={`${layout.sourceRow} ${styles.queueRow}`}
          >
            <strong>{line.supplierSku}</strong>
            <span>
              {L("Menge", "Quantity")} {line.quantity} {line.unitCode}
            </span>
            <span className="muted">
              {L("Netto je Einheit", "Net per unit")}{" "}
              {exactAmount(line.price.net, quote.currency, locale)}
            </span>
          </li>
        ))}
      </ul>
      {quote.amounts ? (
        <PurchaseAmounts
          amounts={quote.amounts}
          currency={quote.currency}
          locale={locale}
        />
      ) : (
        <p className="muted">
          {L(
            "Diese Freigabe enthält nur die gespeicherten Positionspreise.",
            "This release records line prices only.",
          )}
        </p>
      )}
    </div>
  );
}

function PurchaseAmounts({
  amounts,
  currency,
  locale,
  showTotal = true,
}: {
  amounts: NonNullable<Released["quote"]["amounts"]>;
  currency: string;
  locale: "de" | "en";
  showTotal?: boolean;
}) {
  const L = label(locale);
  const minimum = amounts.minimumOrder;
  return (
    <dl className={styles.details}>
      <div>
        <dt>{L("Warenwert (netto)", "Goods subtotal (net)")}</dt>
        <dd>{exactAmount(amounts.goodsNet, currency, locale)}</dd>
      </div>
      {minimum && (
        <div>
          <dt>
            {L("Mindestbestellwert (netto)", "Minimum order value (net)")}
          </dt>
          <dd>{exactAmount(minimum.minimumNet, minimum.currency, locale)}</dd>
        </div>
      )}
      <div>
        <dt>{L("Dropshipping-Gebühr (netto)", "Dropshipping fee (net)")}</dt>
        <dd>
          {amounts.fee
            ? exactAmount(amounts.fee.net, amounts.fee.currency, locale)
            : L("Keine Gebühr übernommen", "No fee applied")}
        </dd>
      </div>
      {minimum && (
        <div>
          <dt>
            {L("Mindermengenzuschlag (netto)", "Small-order surcharge (net)")}
          </dt>
          <dd>
            {minimum.appliedSurchargeNet === null
              ? L("Kein Zuschlag angewendet", "No surcharge applied")
              : exactAmount(
                  minimum.appliedSurchargeNet,
                  minimum.currency,
                  locale,
                )}
          </dd>
        </div>
      )}
      {amounts.freight && (
        <FreightAmounts freight={amounts.freight} locale={locale} />
      )}
      {showTotal && (
        <div>
          <dt>{L("Bestellsumme (netto)", "Order total (net)")}</dt>
          <dd>
            <strong>{exactAmount(amounts.totalNet, currency, locale)}</strong>
          </dd>
        </div>
      )}
    </dl>
  );
}

function FreightAmounts({
  freight,
  locale,
}: {
  freight:
    | SupplierFreight
    | NonNullable<DirectPurchaseReleasePreview["amounts"]["freight"]>;
  locale: "de" | "en";
}) {
  const L = label(locale);
  const snapshot = "appliedFreightNet" in freight ? freight : null;
  const net = snapshot ? snapshot.appliedFreightNet : freight.net;
  return (
    <>
      <div>
        <dt>{L("Frachtkosten (netto)", "Freight (net)")}</dt>
        <dd>
          <span>
            {net === null ? "—" : exactAmount(net, freight.currency, locale)}
          </span>
          {snapshot?.waived && (
            <>
              <span aria-hidden="true"> · </span>
              <span className="muted">{L("Frachtfrei", "Freight waived")}</span>
            </>
          )}
        </dd>
      </div>
      {freight.freeFromNet !== null && (
        <div>
          <dt>{L("Frachtfrei ab (netto)", "Free freight from (net)")}</dt>
          <dd>{exactAmount(freight.freeFromNet, freight.currency, locale)}</dd>
        </div>
      )}
    </>
  );
}

function CancelDialog({
  path,
  version,
  onClose,
  onCanceled,
}: {
  path: string;
  version: number;
  onClose: () => void;
  onCanceled: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  async function cancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !confirmed) return;
    saving.current = true;
    setPending(true);
    setError(null);
    try {
      await post<DirectFulfillmentSummary>(`${path}/cancel`, {
        expectedVersion: version,
        confirmedSupplierNotShipping: true,
      });
      onCanceled();
    } catch (issue) {
      setError(directError(issue, locale));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Direktversand stornieren", "Cancel direct fulfillment")}
      onClose={() => !saving.current && onClose()}
    >
      <form className={layout.stack} onSubmit={cancel}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={confirmed}
            required
            disabled={pending}
            onChange={(event) => setConfirmed(event.currentTarget.checked)}
          />
          {L(
            "Ich bestätige, dass der Lieferant die Ware nicht versendet.",
            "I confirm that the supplier will not ship the goods.",
          )}
        </label>
        {error && <Alert kind="error">{error}</Alert>}
        <div className={layout.actions}>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Back")}
          </Button>
          <Button type="submit" disabled={pending || !confirmed}>
            {L("Stornierung bestätigen", "Confirm cancellation")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function directError(error: unknown, locale: "de" | "en") {
  const L = label(locale);
  if (error instanceof ApiError) {
    if (error.code === "DROPSHIPPING_DESTINATION_BLOCKED") {
      return L(
        "Die Freigabe für diese Kombination aus Lieferant, Bezugsquelle und Zielland fehlt.",
        "This supplier, source and destination combination is no longer approved.",
      );
    }
    if (error.code === "DIRECT_FULFILLMENT_STATE_CONFLICT") {
      return L(
        "Der Direktversand hat inzwischen einen anderen Status. Lade den aktuellen Stand.",
        "The direct fulfillment state has changed. Load the latest status.",
      );
    }
    if (error.code === "SOURCE_PRICE_CHANGED") {
      return L(
        "Eine Bezugsquelle hat keinen aktuellen Preis in dieser Währung für die Basiseinheit.",
        "A source has no current base-unit price in this currency.",
      );
    }
    if (error.code === "DROPSHIPPING_FEE_CURRENCY_MISMATCH") {
      return L(
        "Die hinterlegte Dropshipping-Gebühr muss dieselbe Währung wie die Bestellung haben.",
        "The configured dropshipping fee must use the purchase currency.",
      );
    }
    if (
      error.code === "PURCHASE_MINIMUM_VERSION_CONFLICT" ||
      error.code === "PURCHASE_FREIGHT_VERSION_CONFLICT" ||
      error.code === "DROPSHIPPING_FEE_VERSION_CONFLICT"
    ) {
      return L(
        "Die Lieferantenkonditionen wurden geändert. Lade sie vor der Freigabe erneut.",
        "The supplier terms changed. Reload them before releasing the order.",
      );
    }
    if (error.code === "PURCHASE_MINIMUM_PREVIEW_CHANGED") {
      return L(
        "Die Bestellbeträge haben sich geändert. Prüfe sie erneut vor der Freigabe.",
        "The order amounts changed. Preview them again before releasing the order.",
      );
    }
    if (error.code === "PURCHASE_MINIMUM_CURRENCY_MISMATCH") {
      return L(
        "Die Währung der Bestellung muss mit dem Mindestbestellwert übereinstimmen.",
        "The purchase currency must match the minimum order currency.",
      );
    }
    if (error.code === "PURCHASE_FREIGHT_CURRENCY_MISMATCH") {
      return L(
        "Die hinterlegten Frachtkosten müssen dieselbe Währung wie die Bestellung haben.",
        "The configured freight charges must use the purchase currency.",
      );
    }
    if (error.code === "PURCHASE_MINIMUM_ORDER_VALUE") {
      return L(
        "Der Warenwert liegt unter dem Mindestbestellwert und es ist kein Zuschlag hinterlegt.",
        "The goods subtotal is below the minimum order value and no surcharge is configured.",
      );
    }
  }
  return purchasingError(error, locale);
}
