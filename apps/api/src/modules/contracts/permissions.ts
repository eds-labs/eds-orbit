import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = {
  ...permission("contracts.read", "Read Contracts records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const WRITE = {
  ...permission("contracts.write", "Manage Contracts records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const SETTINGS = {
  ...permission("contracts.settings", "Configure Contracts", ["owner"]),
  sensitive: true,
};
export const permissions = [READ, WRITE, SETTINGS];
