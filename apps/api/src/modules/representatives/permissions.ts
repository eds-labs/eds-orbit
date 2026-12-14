import { permission } from "../../platform/tenancy/permissions.ts";

export const READ = {
  ...permission("representatives.read", "Read representative assignments", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};

export const SETTINGS = {
  ...permission(
    "representatives.settings",
    "Configure representative assignments",
    ["owner"],
  ),
  sensitive: true,
};

export const permissions = [READ, SETTINGS];
