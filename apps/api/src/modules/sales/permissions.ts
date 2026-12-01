import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = {
  ...permission("sales.read", "Read Sales records", ["owner", "editor"]),
  sensitive: true,
};
export const WRITE = {
  ...permission("sales.write", "Manage Sales records", ["owner", "editor"]),
  sensitive: true,
};
export const SETTINGS = {
  ...permission("sales.settings", "Configure Sales", ["owner"]),
  sensitive: true,
};
export const permissions = [READ, WRITE, SETTINGS];
