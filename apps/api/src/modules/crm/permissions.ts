import { permission } from "../../platform/tenancy/permissions.ts";
export const READ = {
  ...permission("crm.read", "Read CRM records", ["owner", "editor"]),
  sensitive: true,
};
export const WRITE = {
  ...permission("crm.write", "Manage CRM records", ["owner", "editor"]),
  sensitive: true,
};
export const SETTINGS = {
  ...permission("crm.settings", "Configure CRM", ["owner"]),
  sensitive: true,
};
export const PARTNER_AUDIT_READ = {
  ...permission("crm.partner.audit.read", "Read partner change history", [
    "owner",
  ]),
  sensitive: true,
};
export const permissions = [READ, WRITE, SETTINGS, PARTNER_AUDIT_READ];
