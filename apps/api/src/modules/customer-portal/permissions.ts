import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = {
  ...permission("customer-portal.read", "Read Customer Portal records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const WRITE = {
  ...permission("customer-portal.write", "Manage Customer Portal records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const SETTINGS = {
  ...permission("customer-portal.settings", "Configure Customer Portal", [
    "owner",
  ]),
  sensitive: true,
};
export const permissions = [READ, WRITE, SETTINGS];
