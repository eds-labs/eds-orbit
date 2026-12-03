import { Building2, ContactRound } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { ClientRecords } from "./client-records";
import { PartnerWorkspace } from "./partner-workspace";
export const crmWeb: WebModule = {
  id: "crm",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "CRM", de: "CRM" },
  description: { en: "CRM", de: "CRM" },
  groupOrder: 41,
  views: [
    {
      key: "crm",
      path: "",
      component: ClientRecords,
      legacyPaths: ["/finance/clients"],
      nav: { label: { en: "CRM", de: "CRM" }, icon: ContactRound, order: 0 },
    },
    {
      key: "crm-partners",
      path: "partners",
      component: PartnerWorkspace,
      nav: {
        label: { en: "Partners", de: "Geschäftspartner" },
        icon: Building2,
        order: 1,
      },
    },
  ],
};
