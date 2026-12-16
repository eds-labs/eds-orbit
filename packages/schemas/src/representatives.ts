import { z } from "zod";

const id = z.uuid().toLowerCase();
const positiveVersion = z.number().int().min(1).max(2_147_483_647);
const revision = z.number().int().min(0).max(2_147_483_647);
const rule = {
  ruleKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/u),
  ruleVersion: positiveVersion,
};

export const representativeAssignmentRevisionInput = z.strictObject({
  expectedRevision: revision.max(2_147_483_646),
  assignment: z.strictObject({ representativeId: id, ...rule }).nullable(),
});

export const representativeAssignmentRevisionView = z.strictObject({
  id,
  customerId: id,
  representativeId: id,
  revision: positiveVersion,
  ...rule,
  effectiveAt: z.iso.datetime(),
});

export const representativeAssignmentResult = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("assigned"),
    assignment: representativeAssignmentRevisionView,
  }),
  z.strictObject({ status: z.literal("unassigned"), revision }),
]);

export type RepresentativeAssignmentResult = z.infer<
  typeof representativeAssignmentResult
>;
export type RepresentativeReleaseAssignment =
  RepresentativeAssignmentResult | { status: "unavailable" };

const event = {
  schemaVersion: z.literal(1),
  orderId: id,
  releaseVersion: positiveVersion,
  assignmentRevisionId: id,
  sourceId: id,
};

export const representativeOrderEvent = z.discriminatedUnion("kind", [
  z.strictObject({ ...event, kind: z.literal("invoice_issued") }),
  z.strictObject({
    ...event,
    kind: z.literal("payment_recorded"),
    originalSourceId: id,
  }),
  z.strictObject({
    ...event,
    kind: z.literal("invoice_corrected"),
    originalSourceId: id,
  }),
]);

export type RepresentativeOrderEvent = z.infer<typeof representativeOrderEvent>;
export type RepresentativeEventReceiptView = {
  status: "accepted" | "replayed";
  receiptId: string;
};
