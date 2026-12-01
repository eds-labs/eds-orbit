import { MessagesSquare } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { Collaboration } from "./collaboration";
export const collaborationWeb: WebModule = {
  id: "collaboration",
  optIn: true,
  displayName: { de: "Zusammenarbeit", en: "Collaboration" },
  description: { de: "Zusammenarbeit", en: "Collaboration" },
  views: [
    {
      key: "collaboration",
      path: "",
      component: Collaboration,
      nav: {
        label: { de: "Zusammenarbeit", en: "Collaboration" },
        icon: MessagesSquare,
        order: 0,
      },
    },
  ],
};
