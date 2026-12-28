import { PackageCheck } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { PacktischAdministration } from "./administration";

export const packtischWeb: WebModule = {
  id: "packtisch",
  optIn: true,
  minAccess: "owner",
  displayName: { en: "Pack stations", de: "Packtische" },
  description: {
    en: "Workstations for packing",
    de: "Packarbeitsplätze verwalten",
  },
  views: [
    {
      key: "packtisch",
      path: "",
      component: PacktischAdministration,
      nav: {
        label: { en: "Pack stations", de: "Packtische" },
        icon: PackageCheck,
        order: 0,
      },
    },
  ],
};
