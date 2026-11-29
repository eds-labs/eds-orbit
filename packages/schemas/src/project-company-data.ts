import { z } from "zod";

export const MAX_COMPANY_BANK_ACCOUNTS = 10;
const text = (length: number) => z.string().trim().max(length);
const code = (length: number) => text(length).toUpperCase();
const country = code(2).refine((value) => !value || /^[A-Z]{2}$/.test(value));

const address = z.strictObject({
  street: text(160),
  addressLine2: text(160),
  postalCode: text(24),
  city: text(100),
  region: text(100),
  country,
});

type Address = z.infer<typeof address>;
export const emptyCompanyAddress: Address = {
  street: "",
  addressLine2: "",
  postalCode: "",
  city: "",
  region: "",
  country: "",
};

const currencies = new Set(Intl.supportedValuesOf("currency"));
const bankAccount = z.strictObject({
  id: z.uuid(),
  holder: text(160).min(1),
  bank: text(160),
  kind: z.enum(["iban", "local"]),
  accountNumber: text(80).min(1),
  routingCode: text(40),
  bic: code(11).refine(
    (value) => !value || /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(value),
  ),
  currency: code(3).refine((value) => !value || currencies.has(value)),
});

export const projectCompanyProfile = z.strictObject({
  legalName: text(160),
  legalForm: text(80),
  address,
  billingAddress: address.nullable(),
  taxNumber: text(64),
  vatId: text(64),
  registerName: text(160),
  registerNumber: text(64),
  bankAccounts: z.array(bankAccount).max(MAX_COMPANY_BANK_ACCOUNTS),
  defaultBankAccountId: z.uuid().nullable(),
});

export type ProjectCompanyProfile = z.infer<typeof projectCompanyProfile>;
export const emptyCompanyProfile: ProjectCompanyProfile = {
  legalName: "",
  legalForm: "",
  address: emptyCompanyAddress,
  billingAddress: null,
  taxNumber: "",
  vatId: "",
  registerName: "",
  registerNumber: "",
  bankAccounts: [],
  defaultBankAccountId: null,
};

export const companyDataChange = z.strictObject({
  version: z.number().int().min(0).max(2_147_483_646),
  profile: projectCompanyProfile,
});

export type ProjectCompanyData = {
  version: number;
  profile: ProjectCompanyProfile | null;
};
