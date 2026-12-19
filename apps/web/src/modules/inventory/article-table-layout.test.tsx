import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StudioNativeFilters } from "@/platform/studio/table-native-filters";
import { articleListTable } from "../../../../../packages/studio/src/table-references.ts";
import {
  ArticlePriceCell,
  articleTablePriceContext,
  changeArticleTablePriceContext,
  compareArticlePagePrices,
} from "./article-table-pricing";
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

describe("bounded article pricing table comparison", () => {
  const page = [
    { id: "a", prices: { grossProfitNet: "9027812367812736323.000001" } },
    { id: "b", prices: { grossProfitNet: "9027812367812736323.000002" } },
    { id: "c", prices: { grossProfitNet: null } },
    { id: "d", prices: { grossProfitNet: "0.000000" } },
    { id: "e", prices: { grossProfitNet: "-1.000000" } },
  ];
  const comparison = { column: "grossProfitNet", order: "desc", filter: "all" } as const;

  it("compares loaded values exactly and keeps missing separate from zero", () => {
    const prices = ["grossProfitNet"] as const;
    expect(compareArticlePagePrices(page, prices, comparison).map(({ id }) => id))
      .toEqual(["b", "a", "d", "e", "c"]);
    expect(compareArticlePagePrices(page, prices, { ...comparison, filter: "zero" }).map(({ id }) => id))
      .toEqual(["d"]);
    expect(compareArticlePagePrices(page, prices, { ...comparison, filter: "missing" }).map(({ id }) => id))
      .toEqual(["c"]);
    expect(compareArticlePagePrices(page, ["saleNet"], comparison)).toBe(page);
    expect(page.map(({ id }) => id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("retains a zero tax rate and distinguishes a missing amount from 0 EUR", () => {
    const layout = changeArticleTablePriceContext(articleListTable.standardLayout, {
      priceCurrency: "EUR", priceOn: "2026-12-01", priceTaxBasisPoints: 0,
    });
    expect(articleTablePriceContext(layout)).toEqual({
      priceCurrency: "EUR", priceOn: "2026-12-01", priceTaxBasisPoints: 0,
    });
    const pricing = { on: "2026-12-01", currency: "EUR" } as const;
    expect(renderToStaticMarkup(
      <ArticlePriceCell id="saleNet" pricing={pricing} prices={{ saleNet: null }} locale="en" />,
    )).toContain('aria-label="No value"');
    expect(renderToStaticMarkup(
      <ArticlePriceCell id="saleNet" pricing={pricing} prices={{ saleNet: "0.000000" }} locale="en" />,
    )).toContain("0 EUR");
  });
});
