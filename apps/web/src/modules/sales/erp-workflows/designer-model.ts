import type {
  erpWorkflowCatalog,
  ErpWorkflowAction,
  ErpWorkflowConfig,
} from "../../../../../../packages/schemas/src/erp-workflow";
import type { Localize } from "./text";

export type GuidedConfig = Extract<ErpWorkflowConfig, { format: "guided" }>;
export type GuidedNode = GuidedConfig["nodes"][number];
export type BranchNode = Extract<GuidedNode, { kind: "branch" }>;
export type BranchCondition = BranchNode["condition"];
export type ActionNode = Extract<GuidedNode, { kind: "action" }>;
export type Path = readonly { nodeId: string; branch: "yes" | "no" }[];

export function pathKey(path: Path) {
  return path.length
    ? path.map(({ nodeId, branch }) => `${nodeId}:${branch}`).join("/")
    : "root";
}

export function editPath(
  nodes: GuidedNode[],
  path: Path,
  edit: (nodes: GuidedNode[]) => GuidedNode[],
): GuidedNode[] {
  const [segment, ...rest] = path;
  if (!segment) return edit(nodes);
  return nodes.map((node) =>
    node.id === segment.nodeId && node.kind === "branch"
      ? {
          ...node,
          [segment.branch]: editPath(node[segment.branch], rest, edit),
        }
      : node,
  );
}

export const newAction = (action: ErpWorkflowAction): ActionNode => ({
  id: globalThis.crypto.randomUUID(),
  kind: "action",
  step: { action },
});

export function newBranch(): BranchNode {
  return {
    id: globalThis.crypto.randomUUID(),
    kind: "branch",
    condition: { field: "shippingMethod", operator: "is", value: "" },
    yes: [],
    no: [],
  };
}

export type Placement = { path: Path; index: number };

export function moveNode(
  nodes: GuidedNode[],
  node: GuidedNode,
  from: Placement,
  to: Placement,
): GuidedNode[] {
  if (to.path.some(({ nodeId }) => nodeId === node.id)) return nodes;
  const samePath = pathKey(from.path) === pathKey(to.path);
  const index = to.index - (samePath && from.index < to.index ? 1 : 0);
  if (samePath && from.index === index) return nodes;
  const remaining = editPath(nodes, from.path, (items) =>
    items.filter((item) => item.id !== node.id),
  );
  return insertNode(remaining, node, { ...to, index });
}

export function insertNode(
  nodes: GuidedNode[],
  node: GuidedNode,
  to: Placement,
) {
  return editPath(nodes, to.path, (items) => [
    ...items.slice(0, to.index),
    node,
    ...items.slice(to.index),
  ]);
}

export function guidedPaths(nodes: GuidedNode[], L: Localize) {
  const paths: { path: Path; label: string; length: number }[] = [];
  function collect(
    items: GuidedNode[],
    path: Path,
    label: string,
    prefix: string,
  ) {
    paths.push({ path, label, length: items.length });
    items.forEach((node, index) => {
      if (node.kind !== "branch") return;
      const position = `${prefix}${index + 1}`;
      const caption = L(`Bedingung ${position}`, `Branch ${position}`);
      collect(
        node.yes,
        [...path, { nodeId: node.id, branch: "yes" }],
        `${caption} · ${L("Ja", "Yes")}`,
        `${position}.1.`,
      );
      collect(
        node.no,
        [...path, { nodeId: node.id, branch: "no" }],
        `${caption} · ${L("Nein", "No")}`,
        `${position}.2.`,
      );
    });
  }
  collect(nodes, [], L("Hauptablauf", "Main sequence"), "");
  return paths;
}

export const branchFields = {
  shippingMethod: ["Versandart", "Shipping method"],
  salesChannel: ["Verkaufskanal", "Sales channel"],
  paymentMethod: ["Zahlungsart", "Payment method"],
} as const satisfies Record<
  BranchCondition["field"],
  readonly [string, string]
>;

export function localizedField(field: BranchCondition["field"], L: Localize) {
  const [de, en] = branchFields[field];
  return L(de, en);
}

export function channelOptions(L: Localize) {
  return [
    { id: "orbit", label: L("Direkt in Orbit", "Direct in Orbit") },
    { id: "shop", label: L("Shop", "Shop") },
    { id: "marketplace", label: L("Marktplatz", "Marketplace") },
    { id: "import", label: L("Import", "Import") },
  ];
}

export type WorkflowCatalog = ReturnType<typeof erpWorkflowCatalog.parse>;

export function conditionOptions(
  field: BranchCondition["field"],
  L: Localize,
  catalog?: WorkflowCatalog,
) {
  if (field === "salesChannel") return channelOptions(L);
  return (
    (field === "shippingMethod"
      ? catalog?.shippingMethods
      : catalog?.paymentMethods) ?? []
  );
}

export function conditionText(
  condition: BranchCondition,
  L: Localize,
  catalog?: WorkflowCatalog,
) {
  const field = localizedField(condition.field, L);
  const operator =
    condition.operator === "is" ? L("ist", "is") : L("ist nicht", "is not");
  const value =
    conditionOptions(condition.field, L, catalog).find(
      ({ id }) => id === condition.value,
    )?.label ??
    (condition.value ? L("gespeicherte Auswahl", "saved selection") : "");
  return value ? `${field} ${operator} ${value}` : field;
}

export function handoffText(
  handoff: NonNullable<GuidedConfig["handoff"]>,
  L: Localize,
) {
  return handoff === "pickup"
    ? L(
        "Abholung: Die Ware persönlich übergeben und den Vorgang manuell abschließen.",
        "Pickup: Hand over the goods in person and complete the process manually.",
      )
    : L(
        "Digitaler Artikel: Den Artikel manuell bereitstellen und den Vorgang abschließen.",
        "Digital item: Fulfil the item manually and complete the process.",
      );
}

const parcelActions = [
  "book_delivery",
  "prepare_shipment",
  "acquire_label",
  "print_label",
] as const;

export const workflowTemplates = [
  {
    id: "parcel",
    title: ["Standard-Paketversand", "Standard parcel shipping"],
    description: [
      "Lieferschein, Versandetikett und Druck.",
      "Delivery note, shipping label and printing.",
    ],
    trigger: "order_ready",
    actions: parcelActions,
  },
  {
    id: "commerce",
    title: ["E-Commerce-Versand", "E-commerce shipping"],
    description: [
      "Versand und Rechnungsentwurf für Shop-Aufträge. Die Tracking-Übermittlung benötigt eine aktive Connect-Anbindung.",
      "Shipping and invoice drafts for shop orders. Sending tracking requires an active Connect integration.",
    ],
    trigger: "order_ready",
    actions: [...parcelActions, "draft_invoice", "push_tracking"],
    sourceKind: "shop",
  },
  {
    id: "b2b",
    title: ["B2B-Versand", "B2B shipping"],
    description: [
      "Nach bestätigter Versandübergabe nach Zahlungsart verzweigen. Ausstellung und E-Mail erfordern Finance-Freigaben.",
      "Branch by payment method after dispatch is confirmed. Issuing and emailing require Finance approvals.",
    ],
    trigger: "shipment_confirmed",
    actions: ["draft_invoice"],
  },
  {
    id: "pickup",
    title: ["Selbstabholung", "Pickup"],
    description: [
      "Auftrag prüfen und zur persönlichen Übergabe vorlegen.",
      "Review the order and hand it over in person.",
    ],
    trigger: "manual",
    actions: ["review_order"],
    handoff: "pickup",
  },
  {
    id: "partial",
    title: ["Teillieferung", "Partial delivery"],
    description: [
      "Bei bestätigter Verpackung läuft der Workflow für den zugehörigen Lieferschein. Restlieferungen erhalten eigene Läufe.",
      "Confirmed packaging starts a run for its delivery note. Remaining deliveries get their own runs.",
    ],
    trigger: "package_packed",
    actions: ["book_delivery", "prepare_shipment", "acquire_label"],
  },
  {
    id: "digital",
    title: ["Digitaler Artikel", "Digital item"],
    description: [
      "Auftrag prüfen und zur manuellen Bereitstellung vorlegen.",
      "Review the order and hand it over for manual fulfilment.",
    ],
    trigger: "manual",
    actions: ["review_order"],
    handoff: "digital",
  },
] as const satisfies readonly {
  id: string;
  title: readonly [string, string];
  description: readonly [string, string];
  trigger: GuidedConfig["trigger"];
  actions: readonly ErpWorkflowAction[];
  handoff?: GuidedConfig["handoff"];
  sourceKind?: NonNullable<GuidedConfig["conditions"]["sourceKind"]>;
}[];

export function createTemplateConfig(
  template: (typeof workflowTemplates)[number],
): GuidedConfig {
  const nodes: GuidedNode[] = template.actions.map(newAction);
  if (template.id === "b2b") {
    nodes.push({
      ...newBranch(),
      condition: { field: "paymentMethod", operator: "is", value: "" },
      yes: [newAction("issue_invoice"), newAction("email_invoice")],
    });
  }
  return {
    format: "guided",
    trigger: template.trigger,
    priority: 0,
    allowAutomaticBooking: false,
    conditions:
      "sourceKind" in template ? { sourceKind: template.sourceKind } : {},
    nodes,
    handoff: "handoff" in template ? template.handoff : undefined,
  };
}
