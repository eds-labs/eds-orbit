import type { StudioComplexComponent, StudioNode } from "./layout.ts";

export function salesDispatchStatusComponent(
  id: string,
  entity: string,
  views: readonly string[],
): StudioComplexComponent {
  return {
    id,
    label: { de: "Versandstatus", en: "Dispatch status" },
    description: {
      de: "Zeigt die Versandversuche für genau diese Belegfassung.",
      en: "Displays the dispatch attempts for this exact document version.",
    },
    category: "information",
    entities: [entity],
    views,
    modes: ["view"],
    permission: "sales.read",
    minSpan: 12,
    defaultSpan: 12,
    properties: {},
    repeatable: false,
    dataNeeds: ["sales.document-output.dispatch"],
    state: "none",
    preview: "synthetic",
    version: 1,
  };
}

export function salesDispatchStatusNode(componentId: string): StudioNode {
  return {
    id: "panel-dispatch-status",
    kind: "registered",
    componentId,
    span: 12,
  };
}
