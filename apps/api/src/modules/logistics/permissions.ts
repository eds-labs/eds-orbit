import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = {
  ...permission("logistics.read", "Read Logistics records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const WRITE = {
  ...permission("logistics.write", "Manage Logistics records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const SETTINGS = {
  ...permission("logistics.settings", "Configure Logistics", ["owner"]),
  sensitive: true,
};
export const permissions = [READ, WRITE, SETTINGS];
