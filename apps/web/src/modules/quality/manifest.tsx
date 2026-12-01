import { ClipboardCheck } from "lucide-react";
import type { WebModule } from "@/platform/shell/types";
import { QualityView } from "./quality";
export const qualityWeb: WebModule = {
  id: "quality",
  optIn: true,
  displayName: { de: "Qualität", en: "Quality" },
  description: { de: "Qualität", en: "Quality" },
  views: [
    {
      key: "quality",
      path: "",
      component: QualityView,
      nav: {
        label: { de: "Qualität", en: "Quality" },
        icon: ClipboardCheck,
        order: 0,
      },
    },
  ],
};
