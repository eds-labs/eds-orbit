import { z } from "zod";

const apiUrl =
  "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number";
const responseSchema = z.object({
  countryCode: z.string(),
  vatNumber: z.string(),
  valid: z.boolean(),
  requestDate: z.string(),
  requestIdentifier: z.string().max(120).optional(),
  userError: z.string().optional(),
});

export type ViesResult =
  | { status: "unavailable" }
  | { status: "valid" | "invalid"; on: string; reference?: string };

export async function checkVies(
  customerVat: string,
  requesterVat: string,
  request: typeof fetch = fetch,
): Promise<ViesResult> {
  const countryCode = customerVat.slice(0, 2);
  const vatNumber = customerVat.slice(2);
  try {
    const response = await request(apiUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        countryCode,
        vatNumber,
        requesterMemberStateCode: requesterVat.slice(0, 2),
        requesterNumber: requesterVat.slice(2),
      }),
    });
    if (!response.ok) return { status: "unavailable" };
    const result = responseSchema.safeParse(await response.json());
    if (!result.success) return { status: "unavailable" };
    const data = result.data;
    const day = z.iso.date().safeParse(data.requestDate.slice(0, 10));
    if (
      !day.success ||
      data.countryCode !== countryCode ||
      data.vatNumber !== vatNumber ||
      (data.userError &&
        data.userError !== "VALID" &&
        data.userError !== "INVALID")
    )
      return { status: "unavailable" };
    return {
      status: data.valid ? "valid" : "invalid",
      on: day.data,
      ...(data.requestIdentifier?.trim() && {
        reference: data.requestIdentifier.trim(),
      }),
    };
  } catch {
    return { status: "unavailable" };
  }
}
