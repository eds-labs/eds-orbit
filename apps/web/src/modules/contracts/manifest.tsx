import { Repeat } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { ContractRecordView } from "./contract-record";
import { ContractsView } from "./contracts";
export const contractsWeb: WebModule = {
  id: "contracts",
  optIn: true,
  minAccess: "editor",
  displayName: { en: "Contracts", de: "Verträge" },
  description: { en: "Contracts", de: "Verträge" },
  groupOrder: 45,
  views: [
    {
      key: "contracts",
      path: "",
      component: ContractsView,
      legacyPaths: ["/finance/contracts"],
      nav: {
        label: { en: "Contracts", de: "Verträge" },
        icon: Repeat,
        order: 0,
      },
    },
    {
      key: "contracts-record",
      path: "record",
      component: ContractRecordView,
      navKey: "contracts",
      title: { en: "Contract details", de: "Vertragsdetails" },
    },
  ],
};
