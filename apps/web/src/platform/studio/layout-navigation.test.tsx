import { describe, expect, it } from "vitest";
import { fullArticleStudioComponentIds as componentIds } from "../../../../../packages/studio/src/inventory-full-components.ts";
import { fullArticleStudioView } from "../../../../../packages/studio/src/inventory-full.ts";
import type { StudioNode } from "../../../../../packages/studio/src/layout.ts";
import {
  findStudioComponent,
  findStudioTab,
  studioNodeReachable,
  studioTabsOnPath,
  type StudioAccess,
} from "./layout-navigation";

function placement(componentId: string): StudioNode {
  return {
    kind: "registered",
    componentId,
    id: `placement-${componentId}`,
    span: 12,
  };
}

const nested: StudioNode[] = [
  {
    kind: "tabs",
    id: "primary",
    span: 12,
    children: [
      {
        kind: "tab",
        id: "general",
        span: 12,
        children: [
          {
            kind: "tabContent",
            id: "general-content",
            span: 12,
            children: [
              {
                kind: "tabs",
                id: "secondary",
                span: 12,
                children: [
                  {
                    kind: "tab",
                    id: "properties",
                    span: 12,
                    children: [
                      {
                        kind: "tabContent",
                        id: "properties-content",
                        span: 12,
                        children: [placement(componentIds.attributes)],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

const allow = () => true;
const studioAccess: StudioAccess = {
  view: fullArticleStudioView,
  mode: "edit",
  canRead: allow,
  canReadComponent: allow,
  hasComponentLicense: allow,
};

describe("full article runtime placement", () => {
  it("sets every ancestor tab for deep links and registered-component errors", () => {
    const selections = { primary: "general", secondary: "properties" };
    expect(studioTabsOnPath(findStudioTab(nested, "properties"))).toEqual(
      selections,
    );
    expect(
      studioTabsOnPath(findStudioComponent(nested, componentIds.attributes)),
    ).toEqual(selections);
    expect(findStudioComponent(nested, componentIds.media)).toBeNull();
  });

  it("requires purchasing module access and license even for a visible layout placement", () => {
    const source = placement(componentIds.supplierSources);
    expect(studioNodeReachable(source, studioAccess)).toBe(true);
    expect(
      studioNodeReachable(source, {
        ...studioAccess,
        hasComponentLicense: () => false,
      }),
    ).toBe(false);
    expect(
      studioNodeReachable(source, {
        ...studioAccess,
        canReadComponent: () => false,
      }),
    ).toBe(false);
  });

  it("places stock booking only in an authorized editor and keeps stock positions available to viewers", () => {
    const booking = placement(componentIds.stockBooking);
    expect(studioNodeReachable(booking, studioAccess)).toBe(true);
    const viewer: StudioAccess = { ...studioAccess, mode: "view" };
    expect(studioNodeReachable(booking, viewer)).toBe(false);
    expect(
      studioNodeReachable(placement(componentIds.stockPositions), viewer),
    ).toBe(true);
    expect(
      studioNodeReachable(booking, {
        ...studioAccess,
        canReadComponent: () => false,
      }),
    ).toBe(false);
  });
});
