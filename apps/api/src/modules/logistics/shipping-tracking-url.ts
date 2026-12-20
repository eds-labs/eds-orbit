import { loadConfig } from "../../../../../packages/config/src/index.ts";

const placeholder = "{trackingNumber}";
const marker = "orbit-tracking-placeholder";
const dnsName =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

function approvedTrackingHosts() {
  return new Set(
    loadConfig()
      .ORBIT_LOGISTICS_TRACKING_HOSTS.split(",")
      .map((host) => host.trim().toLowerCase())
      .filter((host) => dnsName.test(host)),
  );
}

function trackingUrl(template: string | null, value: string): string | null {
  if (
    !template ||
    !template.startsWith("https://") ||
    template.length > 1000 ||
    template.includes("#") ||
    template.includes(marker) ||
    /[\\\s\u0000-\u001f\u007f]/u.test(template)
  )
    return null;
  const [before, after, ...extra] = template.split(placeholder);
  if (after === undefined || extra.length || /[{}]/u.test(before + after))
    return null;

  try {
    const url = new URL(before + marker + after);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      !approvedTrackingHosts().has(url.hostname) ||
      !(url.pathname.includes(marker) || url.search.includes(marker)) ||
      [...url.searchParams.keys()].some((key) => key.includes(marker))
    )
      return null;
    return url.href.replace(marker, () => encodeURIComponent(value));
  } catch {
    return null;
  }
}

export function validShippingTrackingTemplate(template: string) {
  return trackingUrl(template, "test") !== null;
}

export function formatShippingTrackingUrl(
  template: string | null,
  trackingNumber: string,
) {
  const number = trackingNumber.trim();
  return number &&
    number !== "." &&
    number !== ".." &&
    number.length <= 250 &&
    !/[\u0000-\u001f\u007f]/u.test(number)
    ? trackingUrl(template, number)
    : null;
}
