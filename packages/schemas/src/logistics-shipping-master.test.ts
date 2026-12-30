import { describe, expect, it } from "vitest";
import {
  createShippingAccount,
  patchShippingAccount,
  shippingAccountView,
} from "./logistics-shipping-master.ts";

const account = {
  code: "MANUAL",
  name: "Manual account",
  carrierId: "00000000-0000-4000-8000-000000000001",
  customerNumber: null,
  contractReference: null,
  connectionId: null,
  environment: "manual",
  productCodes: [],
  capabilities: { tracking: false, pdfLabel: false, insurance: false },
};
const { code: _code, ...values } = account;
const editable = { ...values, version: 1, active: true };

describe("shipping account contracts", () => {
  it("accepts a manual account without a product or connection on create, edit and read", () => {
    expect(createShippingAccount.parse(account)).toEqual(account);
    expect(patchShippingAccount.parse(editable)).toEqual(editable);
    const stored = { ...editable, code: account.code, id: account.carrierId };
    expect(shippingAccountView.parse(stored)).toEqual(stored);
  });

  it("preserves normalized legacy product codes on manual accounts", () => {
    expect(
      createShippingAccount.parse({ ...account, productCodes: [" parcel "] })
        .productCodes,
    ).toEqual(["parcel"]);
  });

  it("rejects manual connection references and requires codes for technical accounts", () => {
    for (const input of [
      { connectionId: account.carrierId },
      { environment: "test" },
      { environment: "live" },
      { productCodes: ["parcel", " parcel "] },
    ]) {
      expect(
        createShippingAccount.safeParse({ ...account, ...input }).success,
      ).toBe(false);
      expect(
        patchShippingAccount.safeParse({ ...editable, ...input }).success,
      ).toBe(false);
    }
  });
});
