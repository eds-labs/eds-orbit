import { documentProvider } from "./customer-objects.ts";
import { releasedDocumentReference } from "./document-revision.ts";
import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { crmLinkTypes } from "./links.ts";
import { routes } from "./routes.ts";
export const crmContributions: ModuleContributions = {
  unavailableCode: "CRM_DISABLED",
  routes,
  linkTypes: crmLinkTypes,
  releasedDocumentReference,
  customerObjects: [documentProvider],
  files: { privateToModule: true },
};
