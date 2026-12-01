import { ContactRound } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { ClientRecords } from "./client-records";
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
  ],
};
