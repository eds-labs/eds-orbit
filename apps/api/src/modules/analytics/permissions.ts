import { permission } from "../../platform/tenancy/permissions.ts";
export const ANALYTICS_READ = permission(
  "analytics.read",
  "Read native Analytics sites and measurements",
  ["owner", "editor", "viewer"],
);
export const ANALYTICS_MANAGE = {
  ...permission(
    "analytics.manage",
    "Manage native Analytics sites, privacy and server credentials",
    ["owner"],
  ),
  sensitive: true,
};
