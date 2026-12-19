import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { priceChangeReview } from "../../../../../packages/schemas/src/price-changes.ts";

import { DomainError } from "../shared.ts";

export class PriceChangeLineError extends DomainError {
  constructor(public row: number, code: string, status = 422) { super(code, status); }
}

export type PriceChangeReview = z.output<typeof priceChangeReview>;
export type PriceChangePlan = {
  selection: unknown;
  commands: unknown[];
  rowNumbers?: number[];
  errors: { row: number; code: string }[];
};
type Guard = (tx: DbTx, scope: Scope) => Promise<void>;
export type PriceChangeAdapter = {
  owner: "sales" | "purchasing";
  base: string;
  inputContract?: z.ZodType;
  chunkSize?: number;
  commandWeight?: (command: unknown) => number;
  authorizeRead: Guard;
  authorizeEvidence?: (tx: DbTx, scope: Scope, commands: readonly unknown[], rows: readonly PriceChangeReview[]) => Promise<void>;
  authorizePrepare: Guard;
  authorizeApprove: Guard;
  authorizePublish: Guard;
  plan: (tx: DbTx, scope: Scope, raw: unknown) => Promise<PriceChangePlan>;
  review: (tx: DbTx, scope: Scope, command: unknown) => Promise<PriceChangeReview>;
  apply: (tx: DbTx, scope: Scope, command: unknown, reason: string, acceptWarnings: boolean) => Promise<{ id: string; version: number }>;
};
