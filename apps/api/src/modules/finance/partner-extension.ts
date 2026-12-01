import type { BusinessPartnerExtension } from "../../platform/modules/business-partner-extension.ts";
import {
  assertPartnerCategory,
  assertPartnerUnreferenced,
} from "./contract.ts";
import { assertAllocationTargets } from "./cost-centers.ts";
import { allocationSchema } from "./common.ts";
export const financePartnerExtension: BusinessPartnerExtension = {
  async validateDefaults(tx, s, input) {
    await assertPartnerCategory(tx, s, input.categoryId);
    await assertAllocationTargets(
      tx,
      s,
      input.allocation == null
        ? input.allocation
        : allocationSchema.parse(input.allocation),
    );
  },
  assertUnreferenced: assertPartnerUnreferenced,
};
