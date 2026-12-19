import { z } from "zod";

export const priceChangeLimit = 200;
export const priceChangeChunk = 25;
export const priceChangeReason = z.string().trim().min(1).max(300).refine((value) => !/\p{Cc}/u.test(value));
export const priceChangeFingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const priceChangePhase = z.enum(["pending", "approved", "rejected", "expired", "paused", "partial", "blocked", "completed"]);
const amount = z.string().nullable();
const line = z.strictObject({
  label: z.string(),
  before: amount,
  after: amount,
  currency: amount,
  unit: amount,
});
export const priceChangeReview = line.extend({
  key: z.string(),
  status: z.enum(["ready", "warning", "blocked", "unchanged"]),
  reason: z.string().optional(),
  lines: z.array(line).max(50).optional(),
  evidence: z.unknown(),
});
export const priceChangeError = z.strictObject({ row: z.int().positive(), code: z.string() });
export const priceChangePreview = z.strictObject({
  selection: z.unknown(),
  fingerprint: priceChangeFingerprint,
  rows: z.array(priceChangeReview).max(priceChangeLimit),
  errors: z.array(priceChangeError),
  stageable: z.boolean(),
});
export const priceChangeSummary = z.strictObject({
  id: z.uuid(),
  fingerprint: priceChangeFingerprint,
  version: z.int().positive(),
  phase: priceChangePhase,
  reason: z.string(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  total: z.int().nonnegative(),
  cursor: z.int().nonnegative(),
  error: z.string().optional(),
  decision: z.strictObject({
    actor: z.string(),
    reason: z.string(),
    at: z.iso.datetime(),
  }).optional(),
});
export const priceChangeDetail = priceChangeSummary.extend({
  selection: z.unknown(),
  rows: z.array(priceChangeReview).max(priceChangeLimit),
  results: z.array(z.strictObject({ key: z.string(), id: z.string(), version: z.int().positive() })),
});
export const priceChangePage = z.strictObject({
  items: z.array(priceChangeSummary),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});
export type PriceChangePreview = z.output<typeof priceChangePreview>;
export type PriceChangeDetail = z.output<typeof priceChangeDetail>;
export type PriceChangeSummary = z.output<typeof priceChangeSummary>;
