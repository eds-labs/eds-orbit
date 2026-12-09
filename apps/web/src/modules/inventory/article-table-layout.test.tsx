import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import { articleListTable } from "../../../../../packages/studio/src/table-references.ts";
import { articleListPath } from "./api";
import { articleFilterRegions, articleTableDefaults } from "./article-table-layout";

describe("article Studio table adapter", () => {
  it("translates authorized registered defaults into the native paginated query", () => {
    const values = articleTableDefaults({
      q: "Sensor",
      location: "Warehouse",
      articleType: "stock",
      lifecycle: "active",
      mediaDocumentType: "manual",
      mediaDocumentMissing: false,
      bundleMissingComponents: true,
      attributeFilters: [{ unauthorizedField: "ignored" }],
      purchasePrice: "ignored",
    });
    const path = articleListPath("/inventory", {
      ...values,
      sort: "name",
      direction: "desc",
      pageSize: 25,
    });
    const params = new URL(path, "http://localhost").searchParams;
    expect(Object.fromEntries(params)).toMatchObject({
      q: "Sensor",
      location: "Warehouse",
      articleType: "stock",
      lifecycle: "active",
      mediaDocumentType: "manual",
      mediaDocumentMissing: "false",
      bundleMissingComponents: "true",
      sort: "name",
      direction: "desc",
      page: "1",
      pageSize: "25",
    });
    expect(params.has("purchasePrice")).toBe(false);
    expect(params.has("attributeFilters")).toBe(false);
  });

  it("never executes dependent filters without their selected native setting", () => {
    const context = articleTableDefaults({
      lifecycle: "invented",
      mediaDocumentMissing: true,
      bundleMissingComponents: true,
    });
    expect(context.masterFilters?.lifecycle).toBeUndefined();
    expect(context.mediaFilters?.mediaDocumentMissing).toBeUndefined();
    expect(context.bundleFilters?.bundleMissingComponents).toBeUndefined();
  });

  it("orders shown native regions and keeps the remaining controls available", () => {
    const regions = articleFilterRegions(
      ["identity", "master", "bundle"],
      articleListTable.filters,
      [{ id: "lifecycle", visible: true }, { id: "mpn", visible: false }],
    );
    expect(regions.map(({ group, shown }) => [group, shown])).toEqual([
      ["master", true],
      ["identity", false],
      ["bundle", false],
    ]);
    const rendered = renderToStaticMarkup(
      <form>
        <StudioNativeFilters
          locale="en"
          filters={[
            { id: "lifecycle", visible: true },
            { id: "articleType", visible: true },
            { id: "condition", visible: false },
          ]}
        >
          <input key="articleType" name="articleType" />
          <input key="condition" name="condition" />
          <input key="lifecycle" name="lifecycle" />
        </StudioNativeFilters>
      </form>,
    );
    expect(rendered.indexOf('name="lifecycle"')).toBeLessThan(rendered.indexOf('name="articleType"'));
    expect(rendered.indexOf("More filters")).toBeLessThan(rendered.indexOf('name="condition"'));
    expect(rendered.match(/<form>/g)).toHaveLength(1);
  });
});
