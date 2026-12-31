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
  settings: [
    {
      access: "owner",
      tab: {
        key: "packtisch-settings",
        label: { en: "Pack stations", de: "Packtische" },
        order: 10,
      },
      order: 10,
      keywords: { en: "Workstation pairing", de: "Arbeitsplatz Kopplung" },
      useSection: () => ({ content: <PacktischAdministration inSettings /> }),
    },
  ],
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
