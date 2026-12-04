import { z } from "zod";

export const customerEmployeeUserId = z.string().min(1).max(100);

const eligibleEmployee = z.strictObject({
  userId: customerEmployeeUserId,
  name: z.string(),
});

export const customerEmployeeOptions = z.strictObject({
  items: z.array(eligibleEmployee),
});
export type CustomerEmployeeOptions = z.infer<typeof customerEmployeeOptions>;

export type CustomerEmployee =
  z.infer<typeof eligibleEmployee> | { unavailable: true } | null;
