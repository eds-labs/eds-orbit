import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = {
  ...permission("inventory.read", "Read Inventory records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const WRITE = {
  ...permission("inventory.write", "Manage Inventory records", [
    "owner",
    "editor",
  ]),
  sensitive: true,
};
export const SETTINGS = {
  ...permission("inventory.settings", "Configure Inventory", ["owner"]),
  sensitive: true,
};
export const COUNT_APPROVE = {
  ...permission("inventory.count.approve", "Approve and post stock count variances", ["owner"]),
  sensitive: true,
};
export const permissions = [READ, WRITE, SETTINGS, COUNT_APPROVE];
