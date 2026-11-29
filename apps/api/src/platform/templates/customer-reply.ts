// A released, installation-wide template with no customer data. Mailbox and
// ticket access are checked by the consuming module before rendering.
export const customerReply = {
  key: "document-receipt",
  version: 1,
  variants: {
    de: {
      subject: "Ihre Unterlagen",
      body: "Guten Tag {{name}},\n\nvielen Dank für Ihre Unterlagen. Wir melden uns bei Rückfragen unter {{email}}.\n\nFreundliche Grüße\nIhr Kundenservice",
    },
    en: {
      subject: "Your documents",
      body: "Hello {{name}},\n\nThank you for your documents. We will contact you at {{email}} if we have any questions.\n\nKind regards,\nCustomer Service",
    },
  },
} as const;

export function previewCustomerReply(
  language: "de" | "en",
  contact: { name: string | null; email: string | null },
) {
  const variant = customerReply.variants[language];
  const missing = (["name", "email"] as const).filter(
    (key) => !contact[key]?.trim(),
  );
  const body = variant.body.replace(
    /{{(name|email)}}/g,
    (token, key: "name" | "email") => contact[key]?.trim() || token,
  );
  return {
    key: customerReply.key,
    version: customerReply.version,
    language,
    recipient: contact.email,
    subject: variant.subject,
    body,
    missing,
  };
}
