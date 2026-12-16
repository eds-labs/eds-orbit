import { describe, it, expect } from "vitest";
import {
  analyticsConversionsTable,
  analyticsFunnelsTable,
  analyticsImportsTable,
  analyticsHistoryTable,
  analyticsComparisonTable,
  studioTableRegistry,
} from "./table-references";
import { validateStudioTableLayout } from "./table";
describe("native conversion table profiles", () => {
  for (const definition of [analyticsConversionsTable, analyticsFunnelsTable])
    it(`${definition.id} protects identity and offers only scalar profile columns`, () => {
      expect(studioTableRegistry.get(definition.id)).toBe(definition);
      expect(
        validateStudioTableLayout(definition, definition.standardLayout),
      ).toEqual({ ok: true, layout: definition.standardLayout });
      expect(
        definition.columns.find((column) => column.id === "name")?.protected,
      ).toBe(true);
      expect(definition.columns.every((column) => !column.sortable)).toBe(true);
      expect(
        definition.columns.some((column) =>
          /revenue|currency|steps/i.test(column.id),
        ),
      ).toBe(false);
      expect(definition.rowSelection).toBe("none");
    });
});

describe("native migration table profiles", () => {
  for (const definition of [
    analyticsImportsTable,
    analyticsHistoryTable,
    analyticsComparisonTable,
  ])
    it(`${definition.id} preserves provenance columns and native ordering`, () => {
      expect(
        validateStudioTableLayout(definition, definition.standardLayout),
      ).toEqual({ ok: true, layout: definition.standardLayout });
      expect(
        definition.columns.filter((column) => column.protected).length,
      ).toBeGreaterThanOrEqual(2);
      expect(definition.columns.every((column) => !column.sortable)).toBe(true);
      expect(definition.rowSelection).toBe("none");
    });
});
