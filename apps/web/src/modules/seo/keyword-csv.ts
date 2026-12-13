import {
  keywordStages,
  type KeywordInput,
  type KeywordLandingPage,
} from "./keyword-api";

const columns = [
  "keyword",
  "country",
  "language",
  "market",
  "stage",
  "status",
  "intent",
  "businessRelevance",
  "priority",
  "targetPosition",
  "clusterId",
  "landingPages",
  "tags",
] as const;
const formulaStart = /^(?:[\s\uFEFF]*[=+\-@]|[\t\r\n]|')/u;
const optional = (value: string) => value.trim() || null;

function escapeCell(cell: string) {
  const safe = formulaStart.test(cell) ? `'${cell}` : cell;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function keywordCsv(items: readonly KeywordInput[]) {
  return (
    [
      columns.join(","),
      ...items.map((item) =>
        columns
          .map((column) => {
            const value = item[column];
            return escapeCell(
              Array.isArray(value)
                ? JSON.stringify(value)
                : String(value ?? ""),
            );
          })
          .join(","),
      ),
    ].join("\r\n") + "\r\n"
  );
}

function readCsvRows(content: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let state: "cell" | "quoted" | "closed" = "cell";
  const input = content.replace(/^\uFEFF/u, "");
  function finishCell() {
    row.push(cell);
    cell = "";
    state = "cell";
  }
  function finishRow() {
    finishCell();
    if (row.some(Boolean)) records.push(row);
    row = [];
  }

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (state === "quoted") {
      if (character !== '"') cell += character;
      else if (input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else state = "closed";
      continue;
    }
    if (character === ",") finishCell();
    else if (character === "\r" || character === "\n") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      finishRow();
    } else if (character === '"' && state === "cell" && cell === "") {
      state = "quoted";
    } else {
      if (state === "closed" || character === '"')
        throw new Error("Malformed CSV row");
      cell += character;
    }
  }
  if (state === "quoted") throw new Error("Unterminated CSV cell");
  if (cell || row.length || state === "closed") finishRow();
  return records;
}

function readArray(value: string) {
  if (!value.trim()) return [];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error("Expected JSON array");
  return parsed as unknown[];
}

function readNumber(value: string, maximum: number) {
  if (!value.trim()) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > maximum)
    throw new Error("Number is out of range");
  return number;
}

export function parseKeywordCsv(content: string): KeywordInput[] {
  const [headers, ...rows] = readCsvRows(content);
  if (!headers || !rows.length || rows.length > 100)
    throw new Error("Unsupported CSV length");
  if (
    new Set(headers).size !== headers.length ||
    !["keyword", "country", "language"].every((required) =>
      headers.includes(required),
    ) ||
    !headers.every((header) => columns.some((column) => column === header))
  )
    throw new Error("Unsupported CSV headers");

  return rows.map((row) => {
    if (row.length !== headers.length)
      throw new Error("Invalid CSV column count");
    const values = new Map(
      headers.map((header, index) => {
        const value = row[index];
        return [
          header,
          value.startsWith("'") && formulaStart.test(value.slice(1))
            ? value.slice(1)
            : value,
        ] as const;
      }),
    );
    const val = (column: (typeof columns)[number]) => values.get(column) ?? "";
    const stage =
      keywordStages.find((value) => value === val("stage")) ??
      (!val("stage") ? "selected" : null);
    const status = val("status") || "active";
    const intent = optional(val("intent"));
    const keyword = val("keyword").trim();
    const country = val("country").trim().toUpperCase();
    const language = val("language").trim().toLowerCase();
    const landingPages = readArray(val("landingPages"));
    const tags = readArray(val("tags"));
    if (
      !keyword ||
      keyword.length > 160 ||
      /[\p{Cc}]/u.test(keyword) ||
      !/^[A-Z]{2}$/.test(country) ||
      !/^[a-z]{2,3}(?:-[a-z]{2})?$/.test(language) ||
      !stage ||
      !["active", "archived"].includes(status) ||
      (intent !== null &&
        ![
          "informational",
          "navigational",
          "commercial",
          "transactional",
        ].includes(intent)) ||
      tags.length > 25 ||
      !tags.every(
        (tag) => typeof tag === "string" && tag.trim() && tag.length <= 50,
      ) ||
      landingPages.length > 20 ||
      !landingPages.every((page): page is KeywordLandingPage => {
        if (
          !page ||
          typeof page !== "object" ||
          !("url" in page) ||
          !("role" in page) ||
          typeof page.url !== "string" ||
          !(page.role === "primary" || page.role === "secondary")
        )
          return false;
        try {
          const url = new URL(page.url);
          return (
            ["https:", "http:"].includes(url.protocol) &&
            !url.username &&
            !url.password
          );
        } catch {
          return false;
        }
      })
    )
      throw new Error("Invalid keyword metadata");
    return {
      keyword,
      country,
      language,
      stage,
      intent,
      status: status === "archived" ? "archived" : "active",
      market: optional(val("market")),
      clusterId: optional(val("clusterId")),
      businessRelevance: readNumber(val("businessRelevance"), 5),
      priority: readNumber(val("priority"), 5),
      targetPosition: readNumber(val("targetPosition"), 100),
      landingPages,
      tags: tags as string[],
    };
  });
}
