type CssLength = `${number}px` | `${number}rem`;
type TokenGroup = Readonly<Record<string, string>>;

function px<const Value extends number>(value: Value): `${Value}px` {
  return `${value}px`;
}

function media<
  const Bound extends "min" | "max",
  const Width extends CssLength,
>(bound: Bound, width: Width): `(${Bound}-width: ${Width})` {
  return `(${bound}-width: ${width})`;
}

// Numeric sizes also consumed by TypeScript layout defaults.
export const controlSizes = {
  buttonDefault: 44,
  buttonSmall: 34,
  buttonIcon: 40,
  fieldDefault: 36,
  mobileTarget: 44,
  erpSidebarDefault: 256,
  topbarDefault: 64,
  erpTopbarMobile: 63,
} as const;

export const primitiveTokens = {
  color: {
    "ice-50": "#f7fcff",
    "ice-100": "#eaf4fb",
    "ice-200": "#dceaf4",
    white: "#fff",
    "white-translucent": "rgba(255, 255, 255, 0.76)",
    "ink-950": "#071522",
    "slate-600": "#60738a",
    "navy-950": "#0b1724",
    "navy-900": "#132638",
    "navy-850": "#192e43",
    "navy-800": "#20374e",
    "navy-700": "#30495f",
    "slate-500": "#66829a",
    "slate-300": "#a9bed1",
    "ice-150": "#e6f1fa",
    "blue-500": "#0969ff",
    "blue-300": "#89bdff",
    "blue-850": "#1b3957",
    "green-700": "#17725a",
    "green-200": "#88d6b6",
    "green-950": "#183b35",
    "amber-200": "#f6d48c",
    "amber-950": "#41351f",
    "red-700": "#ae3647",
    "red-200": "#ffadba",
    "red-950": "#442936",
    "violet-200": "#d8c5ff",
    "violet-950": "#352c50",
    "blue-shadow": "rgba(42, 83, 126, 0.045)",
    "black-shadow": "#0005",
    "blue-400": "#1685ff",
    "blue-550": "#0979f0",
    "blue-600": "#075ee8",
    "blue-650": "#0758d4",
    "blue-675": "#1969d4",
    "blue-700": "#1263c9",
    "blue-750": "#074db9",
    "blue-shadow-faint": "#0969ff10",
    "blue-shadow-strong": "#0969ff25",
    "slate-200": "#c3d6e6",
    "slate-400": "#8fb6d8",
    "navy-875": "#173149",
    "blue-350": "#378ff6",
    "blue-shadow-select": "rgba(42, 83, 126, 0.06)",
    "white-hex-overlay": "#ffffff90",
    "white-hex-glass": "#ffffff99",
    "white-hex-topbar": "#ffffff60",
    "ice-glass": "#eaf6ff99",
    "ice-75": "#f1f8ff",
    "ice-125": "#eaf3fb",
    "ice-225": "#d0e0ec",
    "ice-250": "#bdd4e8",
    "slate-650": "#536b83",
    "navy-750": "#244563",
    "red-50": "#fff4f5",
    "red-100": "#f1d5da",
    "navy-shadow-modal": "#0b314747",
  },
  asset: {
    "chevron-light":
      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%234a6782' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")",
    "chevron-dark":
      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23a9bed1' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")",
  },
  space: {
    2: "2px",
    4: "4px",
    8: "8px",
    12: "12px",
    16: "16px",
    20: "20px",
    24: "24px",
    32: "32px",
    40: "40px",
    48: "48px",
    64: "64px",
  },
  length: {
    3: "3px",
    4: "4px",
    5: "5px",
    9: "9px",
    11: "11px",
    12: "12px",
    14: "14px",
    17: "17px",
    18: "18px",
    22: "22px",
    24: "24px",
    30: "30px",
    38: "38px",
    58: "58px",
  },
  "font-family": {
    sans: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    monospace: "ui-monospace, SFMono-Regular, monospace",
  },
  "font-size": {
    12: "12px",
    13: "13px",
    14: "14px",
    16: "16px",
    29: "29px",
    31: "31px",
    36: "36px",
  },
  "line-height": {
    16: "16px",
    18: "18px",
    21: "21px",
    24: "24px",
    "tight-legacy": "1.18",
    "control-legacy": "1.4",
    "mobile-title-legacy": "1.24",
  },
  weight: {
    semibold: "600",
    "title-legacy": "720",
  },
  size: {
    "button-default": px(controlSizes.buttonDefault),
    "button-small": px(controlSizes.buttonSmall),
    "button-icon": px(controlSizes.buttonIcon),
    "field-default": px(controlSizes.fieldDefault),
    "mobile-target": px(controlSizes.mobileTarget),
    "erp-sidebar-default": px(controlSizes.erpSidebarDefault),
    "topbar-default": px(controlSizes.topbarDefault),
    "erp-topbar-mobile": px(controlSizes.erpTopbarMobile),
  },
  duration: {
    fast: "0.12s",
    standard: "0.15s",
    spinner: "1.1s",
    shimmer: "1.8s",
  },
  easing: {
    linear: "linear",
    "ease-in-out": "ease-in-out",
  },
} as const satisfies Readonly<Record<string, TokenGroup>>;

type PrimitiveGroup = keyof typeof primitiveTokens;
type PrimitiveName = {
  [
    Group in PrimitiveGroup
  ]: `${Group}-${keyof (typeof primitiveTokens)[Group] & (string | number)}`;
}[PrimitiveGroup];
type ColorName = keyof typeof primitiveTokens.color;

function primitive<const Name extends PrimitiveName>(name: Name) {
  return `var(--ods-${name})` as const;
}

function color<const Name extends ColorName>(name: Name) {
  return primitive(`color-${name}`);
}

function lightDark<const Light extends ColorName, const Dark extends ColorName>(
  light: Light,
  dark: Dark,
) {
  return `light-dark(${color(light)}, ${color(dark)})` as const;
}

export const appearanceTokens = {
  "color-canvas": lightDark("ice-50", "navy-950"),
  "color-text": lightDark("ink-950", "ice-150"),
  "color-action": lightDark("blue-500", "blue-300"),
  "color-on-action": lightDark("white", "navy-950"),
  "color-muted-surface": lightDark("ice-100", "navy-850"),
  "color-muted-text": lightDark("slate-600", "slate-300"),
  "color-border-default": lightDark("ice-200", "navy-700"),
  "color-panel": lightDark("white-translucent", "navy-900"),
  "color-surface": lightDark("white", "navy-900"),
  "color-focus": lightDark("blue-500", "blue-300"),
  "color-danger": lightDark("red-700", "red-200"),
  "color-danger-solid": color("red-700"),
  "color-success": lightDark("green-700", "green-200"),
  "shadow-panel": `0 10px 32px ${lightDark("blue-shadow", "black-shadow")}`,
  "select-chevron-light": primitive("asset-chevron-light"),
  "select-chevron-dark": primitive("asset-chevron-dark"),
} as const satisfies TokenGroup;

function appearance<const Name extends keyof typeof appearanceTokens>(
  name: Name,
) {
  return `var(--ods-${name})` as const;
}

export const appearanceAliases = {
  "dark-canvas": color("navy-950"),
  "dark-surface": color("navy-900"),
  "dark-raised": color("navy-850"),
  "dark-hover": color("navy-800"),
  "dark-border": color("navy-700"),
  "dark-border-strong": color("slate-500"),
  "dark-text": color("ice-150"),
  "dark-muted-text": color("slate-300"),
  "dark-accent": color("blue-300"),
  "dark-accent-surface": color("blue-850"),
  "dark-success": color("green-200"),
  "dark-success-surface": color("green-950"),
  "dark-warning": color("amber-200"),
  "dark-warning-surface": color("amber-950"),
  "dark-danger": color("red-200"),
  "dark-danger-surface": color("red-950"),
  "dark-violet": color("violet-200"),
  "dark-violet-surface": color("violet-950"),
  background: appearance("color-canvas"),
  foreground: appearance("color-text"),
  primary: appearance("color-action"),
  "primary-foreground": appearance("color-on-action"),
  muted: appearance("color-muted-surface"),
  "muted-foreground": appearance("color-muted-text"),
  border: appearance("color-border-default"),
  panel: appearance("color-panel"),
  surface: appearance("color-surface"),
  ring: appearance("color-focus"),
  danger: appearance("color-danger"),
  "danger-solid": appearance("color-danger-solid"),
  success: appearance("color-success"),
  shadow: appearance("shadow-panel"),
  "select-chevron-light": appearance("select-chevron-light"),
  "select-chevron-dark": appearance("select-chevron-dark"),
} as const satisfies TokenGroup;

export const semanticTokens = {
  "radius-control": primitive("length-4"),
  "radius-panel": primitive("length-12"),
  "radius-modal": primitive("length-18"),
  "radius-modal-mobile": primitive("length-14"),
  "page-gutter-default": primitive("length-30"),
  "page-gutter-compact": primitive("length-22"),
  "page-gutter-mobile": primitive("length-18"),
  "page-gutter-wide": primitive("length-38"),
  "font-family-ui": primitive("font-family-sans"),
  "font-family-mono": primitive("font-family-monospace"),
  "font-size-root": primitive("font-size-14"),
  "font-size-metadata": primitive("font-size-12"),
  "font-size-label": primitive("font-size-13"),
  "font-size-body": primitive("font-size-14"),
  "font-size-mobile-field": primitive("font-size-16"),
  "font-size-title": primitive("font-size-36"),
  "font-size-title-compact": primitive("font-size-31"),
  "font-size-title-mobile": primitive("font-size-29"),
  "line-height-metadata": primitive("line-height-16"),
  "line-height-label": primitive("line-height-18"),
  "line-height-body": primitive("line-height-21"),
  "line-height-mobile-field": primitive("line-height-24"),
  "heading-font-weight": primitive("weight-title-legacy"),
  "heading-line-height": primitive("line-height-tight-legacy"),
  "heading-line-height-mobile": primitive("line-height-mobile-title-legacy"),
  "focus-outline-width": primitive("length-3"),
  "focus-outline-offset": primitive("length-3"),
  "mobile-touch-target": primitive("size-mobile-target"),
  "sidebar-blur": primitive("length-24"),
  "topbar-blur": primitive("length-18"),
  "topbar-height": primitive("size-topbar-default"),
  "erp-sidebar-width-default": primitive("size-erp-sidebar-default"),
  "erp-topbar-height-mobile": primitive("size-erp-topbar-mobile"),
  "motion-skeleton-duration": primitive("duration-shimmer"),
  "motion-skeleton-easing": primitive("easing-ease-in-out"),
  "motion-spinner-duration": primitive("duration-spinner"),
  "motion-spinner-easing": primitive("easing-linear"),
} as const satisfies TokenGroup;

export const componentTokens = {
  // 1px border + 9px top padding + 48px entries above safe-area padding.
  "mobile-nav-height": `calc(${primitive("length-58")} + max(${primitive("length-9")}, env(safe-area-inset-bottom)))`,
  "button-height-default": primitive("size-button-default"),
  "button-height-small": primitive("size-button-small"),
  "button-height-icon": primitive("size-button-icon"),
  "button-font-size": primitive("font-size-13"),
  "button-font-size-compact": primitive("font-size-12"),
  "button-font-weight": primitive("weight-semibold"),
  "button-line-height": primitive("line-height-control-legacy"),
  "button-gap": primitive("length-9"),
  "button-padding": `10px ${primitive("length-18")}`,
  "button-padding-small": `6px ${primitive("space-12")}`,
  "button-padding-icon": primitive("length-9"),
  "button-icon-size": primitive("length-17"),
  "button-transition-duration": primitive("duration-standard"),
  // The gradient button currently uses white text in both appearance modes.
  "button-primary-text": color("white"),
  "button-primary-background": `linear-gradient(105deg, ${lightDark("blue-500", "blue-650")}, ${lightDark("blue-400", "blue-675")})`,
  "button-primary-background-hover": `linear-gradient(105deg, ${lightDark("blue-600", "blue-750")}, ${lightDark("blue-550", "blue-700")})`,
  "button-primary-shadow": `0 2px 3px ${color("blue-shadow-faint")}`,
  "button-primary-shadow-hover": `0 4px 12px ${color("blue-shadow-strong")}`,
  "button-outline-background": lightDark("white-hex-overlay", "navy-900"),
  "button-outline-border": lightDark("ice-225", "navy-700"),
  "button-outline-text": lightDark("navy-750", "blue-300"),
  "button-outline-background-hover": lightDark("ice-75", "navy-850"),
  "button-outline-border-hover": lightDark("ice-250", "navy-700"),
  "button-ghost-text": lightDark("slate-650", "slate-300"),
  "button-ghost-background-hover": lightDark("ice-125", "navy-850"),
  "button-danger-background": lightDark("red-50", "red-950"),
  "button-danger-border": lightDark("red-100", "slate-500"),
  "sidebar-background": `linear-gradient(160deg, ${lightDark("white-hex-glass", "navy-900")}, ${lightDark("ice-glass", "navy-900")})`,
  "topbar-background": lightDark("white-hex-topbar", "navy-900"),
  "modal-shadow": `0 24px 120px ${color("navy-shadow-modal")}`,
  "select-min-height": primitive("size-field-default"),
  "select-padding": `7px 34px 7px ${primitive("length-11")}`,
  "select-chevron-size": primitive("length-14"),
  "select-chevron-inset": primitive("length-11"),
  "select-font-size": primitive("font-size-13"),
  "select-line-height": primitive("line-height-control-legacy"),
  "select-transition-duration": primitive("duration-fast"),
  "select-shadow": `0 1px 2px ${color("blue-shadow-select")}`,
  "select-border": lightDark("slate-200", "slate-500"),
  "select-text": lightDark("navy-875", "ice-150"),
  "select-border-hover": lightDark("slate-400", "slate-500"),
  "select-border-focus": color("blue-350"),
} as const satisfies TokenGroup;

const erpDrawer = media("max", "900px");
const studioFormMedium = media("min", "32rem");

export const mediaQueries = {
  "orbit-shell-mobile": media("max", "760px"),
  "orbit-shell-desktop": media("min", "761px"),
  "orbit-shell-wide": media("min", "1600px"),
  "orbit-shell-compact": media("max", "1200px"),
  "orbit-shell-tablet": media("max", "960px"),
  "orbit-shell-narrow": media("max", "350px"),
  "orbit-erp-drawer": erpDrawer,
  "orbit-erp-drawer-or-print": `${erpDrawer}, print`,
  "orbit-erp-inline-filters-compact": media("max", "1020px"),
  "orbit-erp-inline-filters-wide": media("min", "1021px"),
  "orbit-studio-table-compact": media("max", "1180px"),
  "orbit-studio-dashboard-designer-compact": media("max", "1230px"),
  "orbit-studio-puck-desktop": media("min", "638px"),
} as const satisfies TokenGroup;

export const containerQueries = {
  "orbit-shell-home-two-columns": media("min", "740px"),
  "orbit-shell-home-three-columns": media("min", "1120px"),
  "orbit-shell-home-four-columns": media("min", "1500px"),
  "orbit-studio-form-medium": studioFormMedium,
  "orbit-studio-form-wide": media("min", "49rem"),
  "orbit-studio-form-compact": media("max", "31.999rem"),
  "orbit-studio-form-tablet": `${studioFormMedium} and ${media("max", "48.999rem")}`,
  "orbit-studio-dashboard-medium": media("max", "50rem"),
  "orbit-studio-dashboard-compact": media("max", "34rem"),
} as const satisfies TokenGroup;
