import { z } from "zod";

export const paymentConditionKind = z.enum(["method", "term"]);
const day = z.iso.date();
const version = z.int().positive().max(2_147_483_647);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);
const fields = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\x00-\x1f\x7f]+$/u),
  validFrom: day.nullable(),
  validUntil: day.nullable(),
};
export const paymentInstallments = z
  .array(
    z.strictObject({
      days: z.int().min(0).max(365),
      basisPoints: z.int().min(1).max(10_000),
    }),
  )
  .min(2)
  .max(12);

export const issuedInstallment = z.strictObject({
  dueOn: day,
  amount: z.string().regex(/^\d+(?:\.\d+)?$/),
});

export type PaymentInstallments = z.output<typeof paymentInstallments>;

const method = z.strictObject({ kind: z.literal("method"), ...fields });
const term = z.strictObject({
  kind: z.literal("term"),
  ...fields,
  dueDays: z.int().min(0).max(365),
  installments: paymentInstallments.nullable().optional(),
  discount: z
    .strictObject({
      days: z.int().min(0).max(365),
      basisPoints: z.int().min(1).max(10_000),
    })
    .nullable(),
});

function checkConditions(
  input: z.infer<typeof method> | z.infer<typeof term>,
  ctx: z.RefinementCtx,
) {
  if (
    input.validFrom &&
    input.validUntil &&
    input.validFrom > input.validUntil
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["validUntil"],
      message: "End date must be on or after the start date",
    });
  }
  if (
    input.kind === "term" &&
    input.discount &&
    input.discount.days > input.dueDays
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["discount", "days"],
      message: "Discount deadline cannot exceed the net payment term",
    });
  }
  if (input.kind === "term" && input.installments) {
    const rows = input.installments;
    if (
      input.discount ||
      rows.at(-1)?.days !== input.dueDays ||
      rows.some(
        (row, index) => index > 0 && row.days <= rows[index - 1]!.days,
      ) ||
      rows.reduce((total, row) => total + row.basisPoints, 0) !== 10_000
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["installments"],
        message:
          "Installments must total 100%, have increasing days, and end on the net deadline without an early discount",
      });
    }
  }
}

export const paymentConditionCreate = z
  .discriminatedUnion("kind", [method.extend({ code }), term.extend({ code })])
  .superRefine(checkConditions);

export const paymentConditionUpdate = z
  .discriminatedUnion("kind", [
    method.extend({ version }),
    term.extend({ version }),
  ])
  .superRefine(checkConditions);

export const paymentConditionArchive = z.strictObject({ version });

const record = {
  id: z.uuid(),
  code,
  version,
  archivedAt: z.iso.datetime().nullable(),
};
export const paymentConditionView = z.discriminatedUnion("kind", [
  method.extend(record),
  term.extend(record),
]);
export type PaymentCondition = z.infer<typeof paymentConditionView>;

const source = { id: record.id, code, version, on: day };
export const paymentMethodSnapshot = method.extend(source);
export const paymentTermSnapshot = term.extend(source);
export const selectedPaymentConditions = z.strictObject({
  method: paymentMethodSnapshot.optional(),
  term: paymentTermSnapshot.optional(),
});

export const paymentConditionQuery = z.strictObject({
  kind: paymentConditionKind,
  includeArchived: z.enum(["true", "false"]).optional(),
  after: code.optional(),
});
export const paymentConditionList = z.strictObject({
  items: z.array(paymentConditionView),
  next: z.string().nullable(),
});
