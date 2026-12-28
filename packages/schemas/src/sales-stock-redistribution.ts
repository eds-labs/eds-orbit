import { z } from "zod";

export const stockRedistributionSettings = z.strictObject({
  enabled: z.boolean(),
  version: z.int().min(0),
});
