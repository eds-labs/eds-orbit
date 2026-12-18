import { z } from "zod";

export const salesOrderDraftReference = z
  .string()
  .regex(/^ENT-[0-9]{4}-[0-9]{6,}$/u);
