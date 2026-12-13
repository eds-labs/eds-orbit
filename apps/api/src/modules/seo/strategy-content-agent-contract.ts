import { seoHandoffTarget } from "../cms/contract.ts";
import { briefDocument } from "./strategy-content-contract.ts";

export const contentWorkOrderInput = seoHandoffTarget.extend({
  document: briefDocument,
});
