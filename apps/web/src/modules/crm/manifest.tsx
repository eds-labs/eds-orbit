import { Building2, ContactRound } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { ClientRecords } from "./client-records";
import { PartnerWorkspace } from "./partner-workspace";
import { PartnerOverview } from "./partner-overview";
export const crmWeb: WebModule = {
  id: "crm",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "CRM", de: "CRM" },
  description: { en: "CRM", de: "CRM" },
  groupOrder: 41,
  partnerOverview: PartnerOverview,
  views: [
    {
      key: "crm",
      path: "",
      component: ClientRecords,
      legacyPaths: ["/finance/clients"],
      nav: {
        label: { en: "Contacts & documents", de: "Kontakte & Dokumente" },
        icon: ContactRound,
        order: 0,
        workspace: { id: "customers-suppliers", order: 40 },
      },
    },
    {
      key: "crm-partners",
      path: "partners",
      component: PartnerWorkspace,
      nav: {
        label: { en: "Business partners", de: "Geschäftspartner" },
        icon: Building2,
        order: 1,
        workspace: { id: "customers-suppliers", order: 30 },
      },
    },
  ],
};
