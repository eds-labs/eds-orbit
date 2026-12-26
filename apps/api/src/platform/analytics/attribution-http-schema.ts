import { z } from "zod";
import { analyticsSiteAttributionReportSchema } from "../../../../../packages/module-contracts/src/analytics-attribution.ts";

export const attributionResponseSchema = {
  ...z.toJSONSchema(analyticsSiteAttributionReportSchema, {
    target: "draft-7",
  }),
  $id: "OrbitSiteAttributionReport",
  title: "OrbitSiteAttributionReport",
};
export const attributionResponseRef = {
  $ref: attributionResponseSchema.$id + "#",
};
