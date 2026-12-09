import { describe, expect, it } from "vitest";
import {
  partnerContactFieldId,
  partnerContactStudioView,
} from "../../../../../packages/studio/src/crm.ts";
import {
  validateStudioLayout,
  walkStudioNodes,
} from "../../../../../packages/studio/src/layout.ts";
import {
  newPartnerDraft,
  partnerChange,
  partnerContactDraftIssues,
  type Partner,
} from "./partner-editor";

const partner: Partner = {
  id: "partner",
  name: "Synthetic Company",
  version: 3,
  kind: "business",
  roles: ["customer"],
  blockedAt: null,
  updatedAt: "2026-12-09",
  addresses: [],
  contacts: [
    {
      id: "contact",
      kind: "contact",
      name: "Synthetic Contact",
      department: "Original department",
      preferred: false,
      preferredChannel: "email",
      email: "support@example.invalid",
    },
  ],
};

describe("CRM Studio contact adapter", () => {
  it.each(["email", "phone", "mobile"] as const)(
    "reports the corresponding real domain channel error for %s",
    (channel) => {
      const draft = newPartnerDraft(partner, "contacts");
      draft.fields.kind = "contact";
      draft.fields.name = "Synthetic Contact";
      draft.fields.preferredChannel = channel;
      expect(partnerContactDraftIssues(draft, "en")).toEqual([
        {
          key: channel,
          message: expect.stringContaining("selected contact channel"),
        },
      ]);
      draft.fields[channel] =
        channel === "email" ? "support@example.invalid" : "+49 123 4567";
      expect(partnerContactDraftIssues(draft, "en")).toEqual([]);
    },
  );

  it("uses the current partner version and omits unchanged optional contact data", () => {
    const draft = newPartnerDraft(partner, "contacts", partner.contacts[0]);
    draft.fields.name = "Updated Name";
    draft.fields.email = "";
    expect(partnerChange(draft, partner, true)).toEqual({
      version: 3,
      operation: "save_contact",
      id: "contact",
      contact: {
        name: "Updated Name",
        email: null,
        kind: "contact",
        preferred: false,
      },
    });
    expect(partnerChange(draft, partner)).toMatchObject({
      contact: { department: "Original department" },
    });
  });

  it("rejects a presentation rule that could hide a conditionally necessary channel", () => {
    const layout = structuredClone(partnerContactStudioView.standardLayout);
    const email = [...walkStudioNodes(layout.nodes)].find(
      ({ node }) =>
        node.kind === "field" &&
        node.fieldId === partnerContactFieldId("email"),
    );
    expect(email?.node.kind).toBe("field");
    if (email?.node.kind !== "field")
      throw new Error("Missing registered email node");
    expect(validateStudioLayout(partnerContactStudioView, layout).ok).toBe(
      true,
    );
    email.node.rule = {
      op: "ne",
      sourceId: partnerContactFieldId("preferredChannel"),
      value: "email",
    };
    expect(
      validateStudioLayout(partnerContactStudioView, layout, "draft").ok,
    ).toBe(true);
    expect(validateStudioLayout(partnerContactStudioView, layout).ok).toBe(
      false,
    );
  });
});
