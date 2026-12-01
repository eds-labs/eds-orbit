import { Laptop } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { EquipmentView } from "./equipment";
export const assetsWeb: WebModule = {
  id: "assets",
  optIn: true,
  displayName: { de: "Betriebsmittel", en: "Equipment" },
  description: { de: "Betriebsmittel", en: "Equipment" },
  views: [
    {
      key: "assets.home",
      path: "",
      component: EquipmentView,
      nav: {
        label: { de: "Betriebsmittel", en: "Equipment" },
        icon: Laptop,
        order: 0,
      },
    },
  ],
};
