import { permission } from "../../platform/tenancy/permissions.ts";

export const COMMERCE_READ = permission("commerce.read", "Read Commerce configuration and status", ["owner", "editor"]);
export const COMMERCE_MANAGE = permission("commerce.manage", "Manage Commerce configuration", ["owner"]);
