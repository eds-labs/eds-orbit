import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = permission("assets.read", "Read assets records", [
  "owner",
  "editor",
  "viewer",
]);
export const WRITE = permission("assets.write", "Change assets records", [
  "owner",
  "editor",
]);
export const SETTINGS = permission(
  "assets.settings",
  "Manage assets settings",
  ["owner"],
);
export const permissions = [READ, WRITE, SETTINGS];
