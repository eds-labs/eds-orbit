import { describe, expect, it } from "vitest";
import { z } from "zod";
import { emptyDoc, renderHtml } from "../../content-doc/src/index.ts";
import {
  type ArticleContent,
  articleContentEdits,
  categoryContentEdits,
  contentLimits,
  deduplicateContentSearchTerms,
  normalizeContentSearch,
  normalizeContentSlug,
  resolveLocalizedField,
  resolveLocalizedName,
  richContent,
} from "./inventory-content.ts";

describe("ERP localized content contract", () => {
  const rows: ArticleContent[] = [
    {
      locale: "de",
      fields: {
        shortDescription: "Werkzeug",
        longDescription: emptyDoc(),
        internalDescription: "Internal maintenance note",
        purchaseDescription: "Supplier pack size",
        keywords: ["Werkzeug"],
      },
    },
    {
      locale: "fr",
      fields: { shortDescription: "", keywords: [], longDescription: null },
    },
  ];

  it("resolves per field while preserving explicit empty text, keywords and documents", () => {
    expect(resolveLocalizedField(rows, "shortDescription", "fr", "de")).toEqual(
      { value: "", source: "requested" },
    );
    expect(resolveLocalizedField(rows, "shortDescription", "en", "de")).toEqual(
      { value: "Werkzeug", source: "project_default" },
    );
    expect(resolveLocalizedField(rows, "keywords", "fr", "de").value).toEqual(
      [],
    );
    expect(resolveLocalizedField(rows, "longDescription", "fr", "de")).toEqual({
      value: emptyDoc(),
      source: "project_default",
    });
    expect(
      resolveLocalizedField(rows, "salesDescription", "fr", "de").source,
    ).toBe("missing");
    expect(
      resolveLocalizedField(rows, "name", "fr", "de", "Canonical"),
    ).toEqual({ value: "Canonical", source: "canonical" });
  });

  it("keeps the canonical name in its bound locale after a default change", () => {
    const names = [{ locale: "fr", fields: { name: "Outil" } }];
    const config = {
      defaultLanguage: "fr",
      languages: ["de", "fr", "it"],
      canonicalNameLanguage: "de",
    };
    expect(resolveLocalizedName(names, "de", config, "Werkzeug")).toEqual({
      value: "Werkzeug",
      source: "requested",
    });
    expect(resolveLocalizedName(names, "it", config, "Werkzeug")).toEqual({
      value: "Outil",
      source: "project_default",
    });
    expect(
      resolveLocalizedName(
        names,
        "it",
        { ...config, defaultLanguage: "de" },
        "Werkzeug",
      ).value,
    ).toBe("Werkzeug");
  });

  it("validates all purpose fields, languages and category-specific keys", () => {
    const complete = articleContentEdits.parse([
      {
        locale: "pt-BR",
        fields: {
          name: "Chave",
          shortDescription: "Ferramenta",
          longDescription: emptyDoc(),
          technicalDescription: "Aço",
          salesDescription: "Pacote com 3 unidades",
          purchaseDescription: "Caixa de 24 unidades",
          internalDescription: "Nota interna",
          keywords: ["chave", "ferramenta"],
          seoTitle: "Chave para oficina",
          seoDescription: "Ferramenta de aço",
          slug: "Chave São Paulo",
        },
      },
    ]);
    expect(complete[0]?.fields.purchaseDescription).toBe(
      "Caixa de 24 unidades",
    );
    expect(
      articleContentEdits.safeParse([...complete, ...complete]).success,
    ).toBe(false);
    expect(
      articleContentEdits.safeParse([{ locale: "PT-br", fields: {} }]).success,
    ).toBe(false);
    expect(categoryContentEdits.safeParse(complete).success).toBe(false);
    expect(
      categoryContentEdits.safeParse([
        {
          locale: "fr",
          fields: { name: "Outils", shortDescription: "", slug: "" },
        },
      ]).success,
    ).toBe(true);
    expect(() =>
      z.toJSONSchema(articleContentEdits, { target: "draft-7", io: "input" }),
    ).not.toThrow();
  });

  it("normalizes names and keywords without erasing other writing systems", () => {
    expect(normalizeContentSearch("  MÜLLER   Straße ")).toBe("muller strasse");
    expect(normalizeContentSlug("Café — 工具 14")).toBe("cafe-工具-14");
    expect(normalizeContentSlug("बिजली उपकरण")).toBe("बिजली-उपकरण");
    expect(
      deduplicateContentSearchTerms([
        "Café filtre",
        "Cafe   Filtre",
        "  MACHINE ",
      ]),
    ).toEqual(["Café filtre", "MACHINE"]);
    expect(Array.from(normalizeContentSlug("界".repeat(200))).length).toBe(
      contentLimits.slug,
    );
  });

  it("accepts supported document formatting, escapes text and enforces link and document limits", () => {
    const safe = richContent.parse({
      ...emptyDoc(),
      blocks: [
        {
          type: "heading",
          level: 2,
          content: [{ text: "A < B", marks: ["bold"] }],
        },
        {
          type: "list",
          ordered: true,
          items: [
            [
              {
                type: "paragraph",
                content: [
                  {
                    text: "Reference",
                    marks: ["italic"],
                    link: { href: "https://example.test/a" },
                  },
                ],
              },
            ],
          ],
        },
      ],
    });
    expect(renderHtml(safe)).toContain("A &lt; B");
    expect(renderHtml(safe)).toContain("https://example.test/a");
    for (const block of [
      { type: "script", content: [] },
      { type: "image", assetId: "5ddde5ea-eb86-4504-9f56-de27d2a951ce" },
      {
        type: "paragraph",
        content: [
          { text: "Link", link: { href: "ftp://example.test/source" } },
        ],
      },
      {
        type: "paragraph",
        content: [{ text: "x".repeat(contentLimits.richText + 1) }],
      },
    ]) {
      expect(
        richContent.safeParse({ ...emptyDoc(), blocks: [block] }).success,
      ).toBe(false);
    }
    expect(richContent.safeParse({ ...emptyDoc(), version: 2 }).success).toBe(
      false,
    );
  });
});
