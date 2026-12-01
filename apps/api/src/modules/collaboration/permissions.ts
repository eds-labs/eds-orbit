import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = permission(
  "collaboration.read",
  "Read collaboration records",
  ["owner", "editor", "viewer"],
);
export const WRITE = permission(
  "collaboration.write",
  "Change collaboration records",
  ["owner", "editor"],
);
export const SETTINGS = permission(
  "collaboration.settings",
  "Manage collaboration settings",
  ["owner"],
);
export const permissions = [READ, WRITE, SETTINGS];
