import { describe, expect, it, vi } from "vitest";
import { checkVies } from "./vies.ts";

const correct = {
  countryCode: "EL",
  vatNumber: "000000001",
  requestDate: "2026-12-20T08:30:00Z",
  requestIdentifier: "synthetic-consultation",
  valid: true,
};

describe("official VIES response classification", () => {
  it("uses the documented requester fields and retains only validation evidence", async () => {
    const request = vi.fn<typeof fetch>();
    request.mockResolvedValue(
      new Response(
        JSON.stringify({ ...correct, name: "Sensitive provider data" }),
      ),
    );
    await expect(
      checkVies("EL000000001", "DE000000002", request),
    ).resolves.toEqual({
      status: "valid",
      on: "2026-12-20",
      reference: "synthetic-consultation",
    });
    expect(request).toHaveBeenCalledWith(
      "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        body: JSON.stringify({
          countryCode: "EL",
          vatNumber: "000000001",
          requesterMemberStateCode: "DE",
          requesterNumber: "000000002",
        }),
      }),
    );
  });

  it.each([
    { ...correct, countryCode: "AT" },
    { ...correct, vatNumber: "000000002" },
    { ...correct, requestDate: "unknown" },
    { ...correct, valid: false, userError: "MS_UNAVAILABLE" },
  ])(
    "rejects evidence for mismatched identity, date or unavailable provider",
    async (payload) => {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(JSON.stringify(payload)));
      await expect(
        checkVies("EL000000001", "DE000000002", request),
      ).resolves.toEqual({ status: "unavailable" });
    },
  );
});
