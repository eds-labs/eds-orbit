import { renderToStaticMarkup } from "react-dom/server";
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
  PartnerDraftField,
  PartnerEditor,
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


describe("CRM partner form", () => {
  it("associates the address field with its label, hint and error", () => {
    const html = renderToStaticMarkup(
      <PartnerDraftField
        binding="kind"
        draft={newPartnerDraft(partner, "addresses")}
        locale="en"
        onChange={() => {}}
        helpText="Select the address purpose."
        issue="Choose an address purpose."
      />,
    );

    const id = html.match(/<select[^>]* id="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`for="${id}"`);
    expect(html).toContain(`aria-describedby="${id}-help ${id}-issue"`);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain(`id="${id}-help"`);
    expect(html).toContain(`id="${id}-issue"`);
  });

  it("keeps the existing checkbox value and prevents editing while saving", () => {
    const draft = newPartnerDraft({ ...partner, blockedAt: partner.updatedAt }, "identity");
    const html = renderToStaticMarkup(
      <PartnerEditor
        draft={draft}
        locale="en"
        saving
        onChange={() => {}}
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(html).toMatch(/<fieldset[^>]* disabled=""/);
    expect(html).toMatch(/<input[^>]* type="checkbox"[^>]* checked=""/);
    expect(html).toMatch(/<button[^>]* type="submit"[^>]* disabled=""/);
    expect(html.indexOf("Cancel")).toBeLessThan(html.indexOf("Save"));
  });
});
