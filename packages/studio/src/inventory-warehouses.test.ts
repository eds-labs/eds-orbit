import { describe, expect, it } from "vitest";
import {
  warehouseDetailStudioView,
  warehouseLocationStudioView,
} from "./inventory-warehouses.ts";
import { validateStudioLayout } from "./layout.ts";
import { studioTableRegistry } from "./table-references.ts";

describe("warehouse Studio contributions", () => {
  it("uses protected warehouse codes and only embeds scoped data", () => {
    for (const id of ["warehouse", "location"]) {
      const table = studioTableRegistry.get(`inventory.warehouses.${id}`);
      expect(table).toMatchObject({
        module: "inventory",
        permission: "inventory.read",
        pagination: { mode: "embedded" },
        actions: [],
      });
      expect(
        table?.columns.find((column) => column.id === "code"),
      ).toMatchObject({
        protected: true,
        defaultVisible: true,
      });
    }
  });

  it("validates the standard detail layouts and grants no native field writes", () => {
    for (const view of [
      warehouseDetailStudioView,
      warehouseLocationStudioView,
    ]) {
      expect(validateStudioLayout(view, view.standardLayout).ok).toBe(true);
      expect(view.fields.length).toBeGreaterThan(0);
      for (const field of view.fields) {
        expect(field.readOnlyIn).toContain("edit");
        expect(field.writePermission).toBeNull();
      }
    }
  });
});
