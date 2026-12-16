import { z } from "zod";

const configuration = z.object({
  ANALYTICS_DATABASE_URL: z
    .string()
    .url()
    .refine((value) => {
      try {
        return ["postgres:", "postgresql:"].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }),
  ANALYTICS_COLLECTOR_HOST: z.string().default("127.0.0.1"),
  ANALYTICS_COLLECTOR_PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(4401),
  ANALYTICS_RATE_LIMIT: z.coerce.number().int().min(1).max(10000).default(120),
  ANALYTICS_METRICS_TOKEN: z.string().min(32).optional(),
  ANALYTICS_EXCLUDED_IPS: z.string().default(""),
});
export function collectorConfig(env: NodeJS.ProcessEnv = process.env) {
  const result = configuration.safeParse(env);
  if (!result.success) throw new Error("ANALYTICS_COLLECTOR_CONFIG_INVALID");
  return result.data;
}
