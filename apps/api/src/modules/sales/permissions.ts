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
export const PRICING_READ = {
  ...permission("sales.pricing.read", "Read Sales price books", ["owner", "editor"]),
  sensitive: true,
};
export const PRICING_WRITE = {
  ...permission("sales.pricing.write", "Prepare Sales price book changes", ["owner", "editor"]),
  sensitive: true,
};
export const CONDITIONS_READ = {
  ...permission("sales.conditions.read", "Read confidential Sales pricing conditions", ["owner"]),
  sensitive: true,
};
export const CONDITIONS_WRITE = {
  ...permission("sales.conditions.write", "Prepare confidential Sales pricing conditions", ["owner"]),
  sensitive: true,
};
export const PRICING_APPROVE = {
  ...permission("sales.pricing.approve", "Publish Sales prices and approve exact overrides", ["owner"]),
  sensitive: true,
};
export const PRICING_EXECUTE = {
  ...permission("sales.pricing.execute", "Execute an approved Sales price change", ["owner"]),
  sensitive: true,
};
export const CALCULATION_READ = {
  ...permission("sales.calculation.read", "Read article profitability and calculation previews", ["owner"]),
  sensitive: true,
};
export const CALCULATION_MANAGE = {
  ...permission("sales.calculation.manage", "Manage article minimum margin policies", ["owner"]),
  sensitive: true,
};
export const permissions = [
  READ, WRITE, SETTINGS, PRICING_READ, PRICING_WRITE, CONDITIONS_READ,
  CONDITIONS_WRITE, PRICING_APPROVE, PRICING_EXECUTE, CALCULATION_READ, CALCULATION_MANAGE,
];
