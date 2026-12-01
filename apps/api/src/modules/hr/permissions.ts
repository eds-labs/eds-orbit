import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = permission("hr.read", "Read hr records", [
  "owner",
  "editor",
  "viewer",
]);
export const WRITE = permission("hr.write", "Change hr records", [
  "owner",
  "editor",
]);
export const SETTINGS = permission("hr.settings", "Manage hr settings", [
  "owner",
]);
export const permissions = [READ, WRITE, SETTINGS];
