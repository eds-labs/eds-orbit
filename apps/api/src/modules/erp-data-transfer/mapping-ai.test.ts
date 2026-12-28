import { describe, expect, it, vi } from "vitest";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { parseCsv } from "./csv.ts";
import {
  issueMappingReceipt,
  mappingAiInput,
  mappingSuggestionInput,
  suggestMapping,
  validateMappingSuggestions,
} from "./mapping-ai.ts";
import { runStructured } from "../../platform/agents/structured-run.ts";

vi.mock("../../platform/agents/structured-run.ts", () => ({
  runStructured: vi.fn(),
}));

const scope: Scope = {
  userId: "synthetic-actor",
  workspaceId: "synthetic-workspace",
  projectId: "synthetic-project",
  role: "owner",
};
const secret = "synthetic-fixture-key";
const catalog = [
  { key: "categoryNumber", label: "Category number", required: true },
  { key: "name", label: "Name" },
];
const csv =
  "Externe Nummer;Kurztext;alice@example.invalid;007123;Hinweis\nSENTINEL-000;Demo record;example@example.invalid;42;do not transfer";
const timestamp = 1_000_000;
const receipt = issueMappingReceipt(
  secret,
  scope,
  "categories",
  parseCsv(csv).headers,
  timestamp,
)!;
const request = {
  dataset: "categories",
  headersConfirmed: true,
  receipt: receipt.receipt,
  columns: [0],
  fields: ["categoryNumber"],
} as const;
const selected = {
  ...request,
  columns: [...request.columns],
  fields: [...request.fields],
};

describe("ERP CSV mapping privacy", () => {
  it("uses only approved parser headers and server-owned fields", () => {
    expect(receipt.columns).toEqual([0, 1, 4]);
    const prepared = mappingAiInput(
      secret,
      scope,
      selected,
      catalog,
      timestamp,
    );
    expect(prepared.input).toEqual({
      headers: [{ column: 0, label: "Externe Nummer" }],
      fields: [
        {
          id: "categoryNumber",
          label: "Category number",
          required: true,
          identity: false,
        },
      ],
    });
    const outbound = JSON.stringify(prepared.input);
    for (const excluded of [
      "SENTINEL-000",
      "Demo record",
      "Kurztext",
      "alice@",
      "007123",
      "Hinweis",
    ])
      expect(outbound).not.toContain(excluded);
    expect(mappingSuggestionInput.safeParse({ ...selected, csv }).success).toBe(
      false,
    );
    expect(
      mappingSuggestionInput.safeParse({ ...selected, headersConfirmed: false })
        .success,
    ).toBe(false);
  });

  it("rejects expired or altered receipts and cross-scope reuse", () => {
    const changedScopes = [
      { ...scope, workspaceId: "other-workspace" },
      { ...scope, projectId: "other-project" },
      { ...scope, userId: "other-actor" },
    ];
    for (const altered of changedScopes) {
      expect(() =>
        mappingAiInput(secret, altered, selected, catalog, timestamp),
      ).toThrow("ERP_CSV_AI_INSPECTION_EXPIRED");
    }
    expect(() =>
      mappingAiInput(secret, scope, selected, catalog, timestamp + 600_000),
    ).toThrow("ERP_CSV_AI_INSPECTION_EXPIRED");
    expect(() =>
      mappingAiInput(
        secret,
        scope,
        { ...selected, receipt: "A" + selected.receipt },
        catalog,
        timestamp,
      ),
    ).toThrow("ERP_CSV_AI_INSPECTION_EXPIRED");
    expect(() =>
      mappingAiInput(
        secret,
        scope,
        { ...selected, dataset: "articles" },
        catalog,
        timestamp,
      ),
    ).toThrow("ERP_CSV_AI_INSPECTION_EXPIRED");
  });

  it("rejects duplicate or unissued column indexes and field identifiers", () => {
    for (const changed of [
      { ...selected, columns: [2] },
      { ...selected, columns: [0, 0] },
      { ...selected, fields: ["otherDatasetField"] },
      { ...selected, fields: ["categoryNumber", "categoryNumber"] },
    ]) {
      expect(() =>
        mappingAiInput(secret, scope, changed, catalog, timestamp),
      ).toThrow("ERP_CSV_AI_SELECTION_INVALID");
    }
    const input = mappingAiInput(
      secret,
      scope,
      selected,
      catalog,
      timestamp,
    ).input;
    const valid = {
      column: 0,
      field: "categoryNumber",
      status: "suggested",
    } as const;
    expect(validateMappingSuggestions({ suggestions: [valid] }, input)).toEqual(
      { suggestions: [valid] },
    );
    for (const suggestions of [
      [valid, valid],
      [{ ...valid, field: "otherDatasetField" }],
      [{ ...valid, column: 1 }],
      [{ ...valid, status: "ambiguous" as const }],
    ]) {
      expect(() => validateMappingSuggestions({ suggestions }, input)).toThrow(
        "ERP_CSV_AI_OUTPUT_INVALID",
      );
    }
  });

  it("offers a single metered model call with no tools or extra context", async () => {
    vi.mocked(runStructured).mockResolvedValueOnce({
      status: "ok",
      output: { suggestions: [] },
      agentRunId: null,
      costMicros: 1,
      sources: [],
    });
    const prepared = mappingAiInput(
      secret,
      scope,
      selected,
      catalog,
      timestamp,
    );
    await expect(
      suggestMapping(scope, prepared, async () => undefined),
    ).resolves.toEqual({ suggestions: [] });
    expect(runStructured).toHaveBeenCalledExactlyOnceWith(
      scope,
      expect.objectContaining({
        taskClass: "erp_transfer_mapping",
        dataClass: "customer_personal",
        input: prepared.input,
        tools: [],
        limits: expect.objectContaining({
          maxModelCalls: 1,
          maxToolCalls: 0,
          maxWebSearches: 0,
        }),
        budget: expect.objectContaining({ category: "erp_transfer_mapping" }),
      }),
    );
  });
});
