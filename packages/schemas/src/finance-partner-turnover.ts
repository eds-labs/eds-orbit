import { z } from "zod";

const bookingDate = z.iso.date().refine((value) => !value.startsWith("0000-"));
const micros = z.string().regex(/^-?\d+$/);

export const financePartnerTurnoverQuery = z
  .strictObject({
    from: bookingDate,
    through: bookingDate,
  })
  .refine(({ from, through }) => from <= through);

const currencyTurnover = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3,4}$/),
  salesMicros: micros,
  creditMicros: micros,
  reversalMicros: micros,
  netMicros: micros,
});

export const financePartnerTurnoverView = z.strictObject({
  from: bookingDate,
  through: bookingDate,
  asOf: z.iso.datetime(),
  items: z.array(currencyTurnover),
});

export type FinancePartnerTurnover = z.output<
  typeof financePartnerTurnoverView
>;
