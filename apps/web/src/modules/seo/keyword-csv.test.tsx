import { describe, expect, it } from "vitest";
import type { KeywordInput } from "./keyword-api";
import { keywordCsv, parseKeywordCsv } from "./keyword-csv";

const row: KeywordInput = {
  keyword: '=HYPERLINK("https://example.test", "formula fixture")',
  country: "DE",
  language: "de",
  market: "Schweiz, Deutschland",
  stage: "tracked",
  status: "active",
  intent: "commercial",
  businessRelevance: 5,
  priority: 2,
  targetPosition: 1,
  clusterId: null,
  landingPages: [{ url: "https://example.test/synthetic", role: "primary" }],
  tags: ["A, B", 'Example "quoted" tag'],
};

describe("SEO keyword CSV", () => {
  it("round-trips strategic fields and quotes spreadsheet formula inputs safely", () => {
    const serialized = keywordCsv([row]);
    expect(serialized).toContain("\"'=HYPERLINK(");
    expect(parseKeywordCsv(serialized)).toEqual([row]);
  });

  it("reads minimal UTF-8 CSV and rejects unsupported columns and malformed quoting", () => {
    expect(
      parseKeywordCsv(
        '\uFEFFkeyword,country,language\r\n"Familienplan, digital",de,de\r\n',
      )[0],
    ).toMatchObject({
      keyword: "Familienplan, digital",
      country: "DE",
      language: "de",
      stage: "selected",
    });
    expect(() =>
      parseKeywordCsv('keyword,country,language\n"nicht geschlossen,DE,de'),
    ).toThrow();
    expect(() =>
      parseKeywordCsv("keyword,country,language,unknown\nTest,DE,de,Other"),
    ).toThrow();
  });
});
