import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = permission("quality.read", "Read quality records", [
  "owner",
  "editor",
  "viewer",
]);
export const WRITE = permission("quality.write", "Change quality records", [
  "owner",
  "editor",
]);
export const SETTINGS = permission(
  "quality.settings",
  "Manage quality settings",
  ["owner"],
);
export const permissions = [READ, WRITE, SETTINGS];
