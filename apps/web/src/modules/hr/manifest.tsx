import { UsersRound } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { PersonnelView } from "./personnel";
export const hrWeb: WebModule = {
  id: "hr",
  optIn: true,
  displayName: { de: "Personal", en: "Personnel" },
  description: { de: "Personal", en: "Personnel" },
  views: [
    {
      key: "hr",
      path: "",
      component: PersonnelView,
      nav: {
        label: { de: "Personal", en: "Personnel" },
        icon: UsersRound,
        order: 0,
      },
    },
  ],
};
