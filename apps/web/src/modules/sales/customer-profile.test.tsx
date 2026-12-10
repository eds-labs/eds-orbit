import { describe, expect, it } from "vitest";
import {
  customerChanges,
  newCustomerDraft,
  type Customer,
} from "./customer-profile";

const synthetic: Customer = {
  id: "5fb072f3-52ce-4aeb-97d6-e1c808b5bea3",
  partnerId: "ee991589-33fd-4ae3-ab94-7d5ce77f7556",
  name: "Synthetic customer",
  number: 42,
  formattedNumber: "K-0042",
  active: true,
  blocked: false,
  version: 5,
  customerSince: "2025-02-28T00:00:00.000Z",
  legalForm: null,
  industry: "Research",
  website: "https://customer.example.invalid",
  registryNumber: "RC 1082",
  registryCountry: "DE",
  registryAuthority: "Local register",
  groupId: "d3d1c219-0b92-4bdb-b7a5-5061dd1a73f8",
  groupName: "Existing customer group",
  territoryId: "f0286fea-94c9-476c-a127-8073b46e6e71",
  territoryName: "Existing territory",
  territoryActive: false,
  defaultCurrency: "EUR",
  defaultBusinessType: "B2B",
  assignedEmployee: { unavailable: true },
  defaultPaymentMethodId: "04eb9629-ceb5-48a9-9d82-7e02743ca1ae",
  defaultPaymentTermId: "cd9e6750-a11a-475d-8a38-d87ee1ef485e",
};

describe("Customer profile draft", () => {
  it("preserves hidden profile values and the original source revision when a layout edits one control", () => {
    const draft = newCustomerDraft(synthetic);
    expect(draft.version).toBe(5);
    expect(customerChanges(draft)).toEqual({});
    expect(
      customerChanges({ ...draft, website: " https://new.example.invalid " }),
    ).toEqual({
      website: "https://new.example.invalid",
    });
  });
  it("keeps explicit clears in their original Sales write boundary", () => {
    const draft = newCustomerDraft(synthetic);
    expect(
      customerChanges({
        ...draft,
        groupId: "",
        active: false,
        assignedEmployeeUserId: null,
        delivery: { deliveryTerms: null },
      }),
    ).toEqual({
      groupId: null,
      active: false,
      assignedEmployeeUserId: null,
      deliveryTerms: null,
    });
  });
});
