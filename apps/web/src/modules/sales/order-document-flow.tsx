"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
} from "react";
import {
  ArrowDownRight,
  ClipboardList,
  CreditCard,
  ExternalLink,
  FilePenLine,
  FileText,
  ReceiptText,
  Truck,
} from "lucide-react";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { CustomerSalesDocumentLink } from "@/platform/ui/partner-sales-navigation";
import {
  salesDocumentFlowView,
  type SalesDocumentFlow,
} from "../../../../../packages/schemas/src/sales-document-flow";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { financePath } from "./api";
import { displaySalesQuantity } from "./sales-position-values";

const copy = {
  de: {
    documentFlow: "Belegfluss",
    documentFlowSources: "Quellenliste",
    positionFilter: "Auftragsposition",
    entireOrder: "Gesamter Vorgang",
    loading: "Belegfluss wird geladen …",
    unavailable: "Der Belegfluss ist für dich nicht verfügbar.",
    failed: "Der Belegfluss konnte nicht geladen werden.",
    retry: "Erneut versuchen",
    partial:
      "Der Belegfluss zeigt einen Ausschnitt. Wähle eine Auftragsposition, um die zugehörigen Quellen einzugrenzen.",
    selectedPartial:
      "Für diese Auftragsposition zeigt der Belegfluss einen Ausschnitt.",
    empty: "Für diese Auswahl sind keine Belege verfügbar.",
    open: "Beleg öffnen",
    date: "Belegdatum",
    revision: "Revision",
    line: "Pos.",
    from: "Aus Quellen",
    to: "Weitergeführt in",
    headerLink: "Belegbezug ohne Positionszuordnung",
    paymentLink: "Zahlungszuordnung zur Rechnung",
    sourceRevision: "Quellrevision",
    targetRevision: "Zielrevision",
    noLinks: "Keine weiteren Belegbeziehungen in dieser Ansicht.",
    kinds: {
      offer: "Angebot",
      order: "Auftrag",
      delivery: "Lieferschein",
      invoice: "Rechnung",
      correction: "Korrektur",
      payment: "Zahlung",
    },
    states: {
      accepted: "Angenommen",
      draft: "Entwurf",
      open: "Offen",
      closed: "Geschlossen",
      posted: "Gebucht",
      issued: "Ausgestellt",
      voided: "Storniert",
    },
    delivery: {
      not_applicable: "Keine physische Lieferung vorgesehen",
      not_delivered: "Noch nicht geliefert",
      partially_delivered: "Teilgeliefert",
      delivered: "Vollständig geliefert",
    },
  },
  en: {
    documentFlow: "Document flow",
    documentFlowSources: "Source list",
    positionFilter: "Order line",
    entireOrder: "Entire order",
    loading: "Loading document flow…",
    unavailable: "The document flow is unavailable to you.",
    failed: "The document flow could not be loaded.",
    retry: "Try again",
    partial:
      "This view shows part of the document flow. Select an order line to narrow down its sources.",
    selectedPartial:
      "This view shows part of the document flow for this order line.",
    empty: "No documents are available for this selection.",
    open: "Open document",
    date: "Document date",
    revision: "Revision",
    line: "Line",
    from: "From sources",
    to: "Carried forward to",
    headerLink: "Document reference without a line allocation",
    paymentLink: "Payment allocated to the invoice",
    sourceRevision: "Source revision",
    targetRevision: "Target revision",
    noLinks: "No further document relationships in this view.",
    kinds: {
      offer: "Offer",
      order: "Order",
      delivery: "Delivery note",
      invoice: "Invoice",
      correction: "Correction",
      payment: "Payment",
    },
    states: {
      accepted: "Accepted",
      draft: "Draft",
      open: "Open",
      closed: "Closed",
      posted: "Posted",
      issued: "Issued",
      voided: "Voided",
    },
    delivery: {
      not_applicable: "No physical delivery expected",
      not_delivered: "Not yet delivered",
      partially_delivered: "Partially delivered",
      delivered: "Fully delivered",
    },
  },
} as const;

export const documentFlowSections = [
  "documentFlow",
  "documentFlowSources",
] as const;
type FlowSection = (typeof documentFlowSections)[number];
type FlowNode = SalesDocumentFlow["nodes"][number];
type FlowEdge = SalesDocumentFlow["edges"][number];
type FlowPosition = FlowEdge["positions"][number];
type Labels = (typeof copy)[Locale];
const kinds = [
  "offer",
  "order",
  "delivery",
  "invoice",
  "correction",
  "payment",
] as const;
const kindIcons = {
  offer: FileText,
  order: ClipboardList,
  delivery: Truck,
  invoice: ReceiptText,
  correction: FilePenLine,
  payment: CreditCard,
};

const nodeKey = ({ kind, id }: FlowNode) => `${kind}:${id}`;
const nodeLabel = (node: FlowNode, labels: Labels) =>
  `${labels.kinds[node.kind]} ${node.reference}`;

function stateLabel(node: FlowNode, labels: Labels) {
  return node.state && labels.states[node.state as keyof Labels["states"]];
}

function quantityLabel(position: FlowPosition, locale: Locale) {
  if (position.quantity === undefined) return null;
  return [displaySalesQuantity(position.quantity, locale), position.unitCode]
    .filter(Boolean)
    .join(" ");
}

type FlowContext = {
  data: SalesDocumentFlow | null;
  lines: SalesRecord["lines"];
  lineId: string;
  selectLine: (lineId: string) => void;
  selectedKey: string;
  selectNode: (key: string) => void;
  status: "loading" | "ready" | "unavailable" | "error";
  retry: () => void;
  watch: () => () => void;
};

const DocumentFlowContext = createContext<FlowContext | null>(null);

export function OrderDocumentFlowProvider({
  record,
  children,
}: {
  record: SalesRecord;
  children: ReactNode;
}) {
  const { project } = useWorkspace();
  const [{ watchers, revision }, setRequest] = useState({
    watchers: 0,
    revision: 0,
  });
  const [lineId, setLineId] = useState("");
  const [selectedKey, selectNode] = useState(`order:${record.id}`);
  const [result, setResult] = useState<{
    path: string;
    revision: number;
    data?: SalesDocumentFlow;
    status: FlowContext["status"];
  } | null>(null);
  const retry = useCallback(() => {
    setRequest((request) => ({ ...request, revision: request.revision + 1 }));
  }, []);
  const watch = useCallback(() => {
    setRequest((request) => ({
      watchers: request.watchers + 1,
      revision: request.revision + (request.watchers === 0 ? 1 : 0),
    }));
    return () =>
      setRequest((request) => ({ ...request, watchers: request.watchers - 1 }));
  }, []);
  const path =
    watchers > 0
      ? `${financePath(project.id)}/sales/orders/${encodeURIComponent(record.id)}/document-flow${lineId ? `?${new URLSearchParams({ lineId })}` : ""}`
      : null;

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<unknown>(path, { signal: controller.signal, cache: "no-store" })
      .then((response) => {
        if (controller.signal.aborted) return;
        const data = salesDocumentFlowView.parse(response);
        setResult({ path, revision, data, status: "ready" });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const denied =
          error instanceof ApiError && [401, 403, 404].includes(error.status);
        setResult({ path, revision, status: denied ? "unavailable" : "error" });
      });
    return () => controller.abort();
  }, [path, revision]);

  useEffect(() => {
    if (!path) return;
    window.addEventListener("focus", retry);
    return () => window.removeEventListener("focus", retry);
  }, [path, retry]);

  // A response for an earlier position or authorization check never renders.
  const current =
    result?.path === path && result.revision === revision ? result : null;
  return (
    <DocumentFlowContext.Provider
      value={{
        data: current?.data ?? null,
        lines: record.lines,
        lineId,
        selectLine: (nextLineId) => {
          setLineId(nextLineId);
          retry();
        },
        selectedKey,
        selectNode,
        status: current?.status ?? "loading",
        retry,
        watch,
      }}
    >
      {children}
    </DocumentFlowContext.Provider>
  );
}

export function OrderDocumentFlowFallback({
  section,
  initialOpen,
}: {
  section: FlowSection;
  initialOpen: boolean;
}) {
  const { locale } = useWorkspace();
  const [open, setOpen] = useState(initialOpen);
  return (
    <details
      className="work-stack min-w-0"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
        {copy[locale][section]}
      </summary>
      {open && <OrderDocumentFlow section={section} />}
    </details>
  );
}

export function OrderDocumentFlow({ section }: { section: FlowSection }) {
  const { locale } = useWorkspace();
  const flow = useContext(DocumentFlowContext);
  const filterId = useId();
  const watch = flow?.watch;
  useEffect(() => watch?.(), [watch]);
  if (!flow) return null;

  const labels = copy[locale];
  const { data } = flow;
  const nodes = new Map(data?.nodes.map((node) => [nodeKey(node), node]));
  const selected =
    nodes.get(flow.selectedKey) ??
    data?.nodes.find(({ kind }) => kind === "order");
  const selectedKey = selected ? nodeKey(selected) : "";
  return (
    <section
      className="work-stack min-w-0"
      aria-label={labels[section]}
      data-testid={
        section === "documentFlow"
          ? "sales-order-document-flow"
          : "sales-order-document-flow-sources"
      }
    >
      <div className="flex min-w-0 flex-wrap items-end gap-ods-12">
        <div className="field min-w-0 max-w-full">
          <label className="field-label" htmlFor={filterId}>
            {labels.positionFilter}
          </label>
          <select
            className="input min-w-0 max-w-full"
            id={filterId}
            value={flow.lineId}
            data-testid="sales-document-flow-position"
            onChange={(event) => flow.selectLine(event.target.value)}
          >
            <option value="">{labels.entireOrder}</option>
            {flow.lines.map(
              (line, index) =>
                line.id && (
                  <option key={line.id} value={line.id}>
                    {labels.line} {line.position ?? index + 1} ·{" "}
                    {line.description.slice(0, 100)}
                  </option>
                ),
            )}
          </select>
        </div>
        {data && (
          <span
            data-testid="sales-document-flow-delivery-status"
            aria-live="polite"
          >
            <Badge
              tone={
                data.deliveryStatus === "delivered"
                  ? "success"
                  : data.deliveryStatus === "partially_delivered"
                    ? "warning"
                    : "neutral"
              }
            >
              {labels.delivery[data.deliveryStatus]}
            </Badge>
          </span>
        )}
      </div>
      {flow.status === "loading" && <Loading label={labels.loading} />}
      {flow.status === "unavailable" && <Alert>{labels.unavailable}</Alert>}
      {flow.status === "error" && (
        <Alert kind="error">
          <p>{labels.failed}</p>
          <Button size="sm" variant="outline" onClick={flow.retry}>
            {labels.retry}
          </Button>
        </Alert>
      )}
      {data && (
        <>
          {data.partial && (
            <Alert kind="warning">
              {flow.lineId ? labels.selectedPartial : labels.partial}
            </Alert>
          )}
          {nodes.size === 0 ? (
            <p className="text-ods-label text-muted-foreground">{labels.empty}</p>
          ) : section === "documentFlow" ? (
            <FlowDiagram
              data={data}
              locale={locale}
              selectedKey={selectedKey}
              selectNode={flow.selectNode}
            />
          ) : (
            <FlowSources
              data={data}
              nodes={nodes}
              locale={locale}
              selectedKey={selectedKey}
              selectNode={flow.selectNode}
            />
          )}
          {selected && (
            <FlowInspector
              node={selected}
              nodes={nodes}
              edges={data.edges}
              locale={locale}
            />
          )}
        </>
      )}
    </section>
  );
}

const cardWidth = 184;
const cardHeight = 88;
const columnGap = 66;
const rowGap = 23;
const padding = 15;

function FlowDiagram({
  data,
  locale,
  selectedKey,
  selectNode,
}: {
  data: SalesDocumentFlow;
  locale: Locale;
  selectedKey: string;
  selectNode: (id: string) => void;
}) {
  const arrowId = useId();
  const labels = copy[locale];
  const columns = kinds
    .map((kind) => data.nodes.filter((node) => node.kind === kind))
    .filter((nodes) => nodes.length);
  const rows = Math.max(...columns.map((nodes) => nodes.length));
  const width =
    padding * 2 + columns.length * cardWidth + (columns.length - 1) * columnGap;
  const rowHeight = cardHeight + rowGap;
  const bottom = padding + rows * rowHeight - rowGap;
  const placements = new Map(
    columns.flatMap((nodes, column) =>
      nodes.map(
        (node, row) =>
          [
            nodeKey(node),
            {
              node,
              column,
              left: padding + column * (cardWidth + columnGap),
              top:
                padding +
                row * rowHeight +
                (Math.min(4, rows - nodes.length) * rowHeight) / 2,
            },
          ] as const,
      ),
    ),
  );
  const bypassLanes = new Map<string, number>();
  for (const { from, to } of data.edges) {
    const source = placements.get(from);
    const target = placements.get(to);
    if (source && target && target.column > source.column + 1)
      bypassLanes.set(`${from}→${to}`, bypassLanes.size);
  }
  const height = bottom + padding + bypassLanes.size * 20;

  return (
    <div
      className="max-h-96 max-w-full overflow-auto rounded-lg border border-border bg-ods-muted-surface"
      role="region"
      aria-label={labels.documentFlow}
      tabIndex={0}
    >
      <div className="relative" style={{ width, height }}>
        <svg
          className="pointer-events-none absolute inset-0 text-muted-foreground"
          viewBox={`0 0 ${width} ${height}`}
          style={{ width, height }}
          aria-hidden="true"
        >
          <defs>
            <marker
              id={arrowId}
              markerWidth="7"
              markerHeight="7"
              refX="6"
              refY="3"
              orient="auto"
              viewBox="0 0 7 6"
            >
              <path d="M0 0 L6 3 L0 6 Z" fill="currentColor" />
            </marker>
          </defs>
          {data.edges.map((edge) => {
            const source = placements.get(edge.from);
            const target = placements.get(edge.to);
            if (!source || !target) return null;
            const x1 = source.left + cardWidth;
            const x2 = target.left - 4;
            const y1 = source.top + cardHeight / 2;
            const y2 = target.top + cardHeight / 2;
            const midX = (x1 + x2) / 2;
            const edgeKey = `${edge.from}→${edge.to}`;
            const lane = bypassLanes.get(edgeKey);
            const across = lane !== undefined;
            const bypassY = bottom + 15 + (lane ?? 0) * 20;
            const path = across
              ? `M${x1} ${y1} H${x1 + 16} V${bypassY} H${x2 - 16} V${y2} H${x2}`
              : `M${x1} ${y1} C${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
            const quantity =
              edge.positions.length === 1
                ? quantityLabel(edge.positions[0], locale)
                : null;
            return (
              <g
                key={edgeKey}
                data-testid="sales-document-flow-edge"
                data-from={edge.from}
                data-to={edge.to}
              >
                <path
                  d={path}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  markerEnd={`url(#${arrowId})`}
                />
                {quantity && (
                  <text
                    className="fill-current stroke-background text-[10px] [paint-order:stroke] [stroke-width:3px]"
                    x={midX}
                    y={(across ? bypassY : (y1 + y2) / 2) - 6}
                    textAnchor="middle"
                  >
                    {quantity}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {[...placements].map(([key, { node, left, top }]) => (
          <FlowNodeCard
            key={key}
            node={node}
            labels={labels}
            selected={key === selectedKey}
            selectNode={selectNode}
            placement={{ left, top }}
          />
        ))}
      </div>
    </div>
  );
}

function FlowNodeCard({
  node,
  labels,
  selected,
  selectNode,
  placement,
}: {
  node: FlowNode;
  labels: Labels;
  selected: boolean;
  selectNode: (key: string) => void;
  placement?: { left: number; top: number };
}) {
  const state = stateLabel(node, labels);
  const Icon = kindIcons[node.kind];
  return (
    <div
      className={`flex min-w-0 rounded-lg border ${selected ? "border-primary bg-primary/10" : "border-border bg-card"} ${placement ? "absolute" : ""}`}
      style={
        placement && { ...placement, width: cardWidth, height: cardHeight }
      }
    >
      <button
        type="button"
        className="flex min-h-[var(--ods-mobile-touch-target)] min-w-0 flex-1 flex-col items-start justify-center gap-ods-4 rounded-[inherit] px-ods-12 py-ods-8 text-start hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        data-testid="sales-document-flow-node"
        data-node-kind={node.kind}
        data-node-id={node.id}
        aria-label={nodeLabel(node, labels)}
        aria-pressed={selected}
        onClick={() => selectNode(nodeKey(node))}
      >
        <span className="flex max-w-full items-center gap-[var(--ods-length-6)] text-ods-metadata text-muted-foreground">
          <Icon
            size={15}
            className="shrink-0 text-primary"
            aria-hidden="true"
          />
          {labels.kinds[node.kind]}
        </span>
        <strong
          className={`max-w-full text-ods-label ${placement ? "truncate" : "[overflow-wrap:anywhere]"}`}
        >
          {node.reference}
        </strong>
        {state && (
          <span className="text-ods-metadata text-muted-foreground">{state}</span>
        )}
      </button>
      <FlowRecordLink node={node} labels={labels} compact />
    </div>
  );
}

function FlowSources({
  data,
  nodes,
  locale,
  selectedKey,
  selectNode,
}: {
  data: SalesDocumentFlow;
  nodes: Map<string, FlowNode>;
  locale: Locale;
  selectedKey: string;
  selectNode: (key: string) => void;
}) {
  const labels = copy[locale];
  const outgoing = new Map<string, FlowEdge[]>();
  for (const edge of data.edges) {
    const edges = outgoing.get(edge.from);
    if (edges) edges.push(edge);
    else outgoing.set(edge.from, [edge]);
  }
  return (
    <ul className="work-stack min-w-0">
      {data.nodes.map((node) => {
        const key = nodeKey(node);
        return (
          <li key={key} className="min-w-0">
            <FlowNodeCard
              node={node}
              labels={labels}
              selected={key === selectedKey}
              selectNode={selectNode}
            />
            <EdgeList
              edges={outgoing.get(key) ?? []}
              nodes={nodes}
              locale={locale}
              direction="to"
            />
          </li>
        );
      })}
    </ul>
  );
}

function EdgeList({
  edges,
  nodes,
  locale,
  direction,
}: {
  edges: readonly FlowEdge[];
  nodes: Map<string, FlowNode>;
  locale: Locale;
  direction: "from" | "to";
}) {
  const labels = copy[locale];
  if (!edges.length) return null;
  return (
    <ul
      className="mt-ods-8 grid min-w-0 gap-ods-8 text-ods-label"
      aria-label={labels[direction]}
    >
      {edges.map((edge) => {
        const other = nodes.get(edge[direction]);
        if (!other) return null;
        return (
          <li
            className="flex min-w-0 gap-ods-8 rounded-ods-control border border-border px-ods-12 py-ods-8"
            key={`${edge.from}→${edge.to}`}
            data-testid="sales-document-flow-edge"
            data-from={edge.from}
            data-to={edge.to}
          >
            <ArrowDownRight
              className="mt-ods-2 shrink-0 text-muted-foreground"
              size={15}
              aria-hidden="true"
            />
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="[font-weight:var(--ods-weight-medium)]">{nodeLabel(other, labels)}</p>
              {edge.positions.length > 0 ? (
                <ul className="grid gap-ods-4">
                  {edge.positions.map((position, index) => {
                    const order = nodes.get(`order:${position.orderId}`);
                    const quantity = quantityLabel(position, locale);
                    return (
                      <li
                        key={position.allocationId ?? index}
                        className="flex min-w-0 flex-wrap gap-x-ods-8 gap-y-ods-2"
                      >
                        {order && order !== other && (
                          <span>{order.reference}</span>
                        )}
                        {position.position !== undefined && (
                          <span>
                            {labels.line} {position.position}
                          </span>
                        )}
                        {position.description && (
                          <span>{position.description}</span>
                        )}
                        {quantity && <strong>{quantity}</strong>}
                        {position.orderRevision !== undefined && (
                          <span className="text-muted-foreground">
                            {labels.revision} {position.orderRevision}
                          </span>
                        )}
                        {position.sourceRevision !== undefined &&
                          position.sourceRevision !==
                            position.orderRevision && (
                            <span className="text-muted-foreground">
                              {labels.sourceRevision} {position.sourceRevision}
                            </span>
                          )}
                        {position.targetRevision !== undefined &&
                          position.targetRevision !==
                            position.orderRevision && (
                            <span className="text-muted-foreground">
                              {labels.targetRevision} {position.targetRevision}
                            </span>
                          )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  {edge.to.startsWith("payment:")
                    ? labels.paymentLink
                    : labels.headerLink}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function FlowRecordLink({
  node,
  labels,
  compact = false,
}: {
  node: FlowNode;
  labels: Labels;
  compact?: boolean;
}) {
  const { hrefOf } = useShell();
  const DocumentLink =
    node.kind === "payment" ? AppLink : CustomerSalesDocumentLink;
  const href =
    node.kind === "payment"
      ? node.paymentEntryId &&
        `${hrefOf("finance.bookings")}?${new URLSearchParams({ entry: node.paymentEntryId })}`
      : node.kind === "correction"
        ? node.originalInvoiceId &&
          `${hrefOf("sales-record")}?${new URLSearchParams({ kind: "invoice", id: node.originalInvoiceId, correction: node.id })}`
        : `${hrefOf("sales-record")}?${new URLSearchParams({ kind: node.kind, id: node.id })}`;
  if (!href) return null;

  const label = `${labels.open} · ${nodeLabel(node, labels)}`;
  if (compact)
    return (
      <DocumentLink
        href={href}
        prefetch={false}
        className="inline-flex w-[var(--ods-button-height-default)] shrink-0 items-center justify-center rounded-e-[inherit] border-s border-border text-primary hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        aria-label={label}
        title={label}
      >
        <ExternalLink size={16} aria-hidden="true" />
      </DocumentLink>
    );

  return (
    <Button asChild size="sm" variant="outline">
      <DocumentLink
        href={href}
        aria-label={label}
        data-testid="sales-document-flow-open"
      >
        <ExternalLink size={14} aria-hidden="true" />
        {labels.open}
      </DocumentLink>
    </Button>
  );
}

function FlowInspector({
  node,
  nodes,
  edges,
  locale,
}: {
  node: FlowNode;
  nodes: Map<string, FlowNode>;
  edges: readonly FlowEdge[];
  locale: Locale;
}) {
  const labels = copy[locale];
  const key = nodeKey(node);
  const state = stateLabel(node, labels);
  const incoming = edges.filter(({ to }) => to === key);
  const outgoing = edges.filter(({ from }) => from === key);
  return (
    <section
      className="work-stack min-w-0 rounded-lg border border-border bg-card p-ods-12"
      aria-label={nodeLabel(node, labels)}
      data-testid="sales-document-flow-inspector"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-ods-8">
        <div className="flex min-w-0 flex-wrap items-center gap-ods-8">
          <h3
            className="min-w-0 [font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]"
            aria-live="polite"
          >
            {nodeLabel(node, labels)}
          </h3>
          {state && <Badge>{state}</Badge>}
        </div>
        <FlowRecordLink node={node} labels={labels} />
      </div>
      {(node.documentDate || node.revision !== undefined) && (
        <dl className="record-detail min-w-0">
          {node.documentDate && (
            <div>
              <dt>{labels.date}</dt>
              <dd>
                <time dateTime={node.documentDate}>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }).format(new Date(node.documentDate))}
                </time>
              </dd>
            </div>
          )}
          {node.revision !== undefined && (
            <div>
              <dt>{labels.revision}</dt>
              <dd>{node.revision}</dd>
            </div>
          )}
        </dl>
      )}
      {incoming.length > 0 && (
        <div>
          <h4 className="text-ods-label [font-weight:var(--ods-weight-medium)]">{labels.from}</h4>
          <EdgeList
            edges={incoming}
            direction="from"
            nodes={nodes}
            locale={locale}
          />
        </div>
      )}
      {outgoing.length > 0 && (
        <div>
          <h4 className="text-ods-label [font-weight:var(--ods-weight-medium)]">{labels.to}</h4>
          <EdgeList
            edges={outgoing}
            direction="to"
            nodes={nodes}
            locale={locale}
          />
        </div>
      )}
      {incoming.length === 0 && outgoing.length === 0 && (
        <p className="text-ods-label text-muted-foreground">{labels.noLinks}</p>
      )}
    </section>
  );
}
