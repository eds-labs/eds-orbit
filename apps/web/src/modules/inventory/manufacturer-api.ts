import { useEffect, useRef, useState } from "react";
import { api, ApiError, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { TableView } from "@/platform/ui/record-workspace";
import { inventoryHref } from "./article-navigation";

export type DirectoryKind = "manufacturers" | "brands";
export type DirectoryColumn =
  | "name"
  | "partnerName"
  | "ownerName"
  | "countryCode"
  | "email"
  | "phone"
  | "articleCount"
  | "brandCount"
  | "manufacturerCount"
  | "active";
export type DirectoryView = TableView<DirectoryColumn>;
export type DirectoryStatus = "" | "true" | "false";
export type DirectoryPage<Row> = {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
};
export type IdentityChoice = { id: string; name: string };
export type MemberChoice = { userId: string; name: string };
export type DirectoryChoice = IdentityChoice & { active: boolean };
export type AddressKind = "business" | "registered" | "postal" | "shipping";
export type ContactKind = "general" | "contact" | "support";
export type PartnerAddress = {
  id?: string;
  kind: AddressKind;
  street: string;
  houseNumber: string | null;
  extra: string | null;
  postalCode: string;
  city: string;
  region: string | null;
  countryCode: string;
};
export type PartnerContact = {
  id?: string;
  kind: ContactKind;
  name: string | null;
  department: string | null;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  preferred: boolean;
};

type DirectoryCommon = DirectoryChoice & {
  website: string | null;
  description: string | null;
  logoFileId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  articleCount: number;
};
export type ManufacturerRow = DirectoryCommon & {
  partnerId: string;
  partnerName: string;
  displayName: string | null;
  responsibleUserId: string | null;
  countryCode: string | null;
  email: string | null;
  phone: string | null;
  brandCount: number;
};
export type Manufacturer = ManufacturerRow & {
  addresses: PartnerAddress[];
  contacts: PartnerContact[];
  brandIds: string[];
};
export type BrandRow = DirectoryCommon & {
  ownerPartnerId: string | null;
  ownerName: string | null;
  manufacturerCount: number;
};
export type Brand = BrandRow & { manufacturerIds: string[] };
export type DirectoryRow = ManufacturerRow | BrandRow;
export type DirectoryRecord = Manufacturer | Brand;
export type DirectoryChanges = Partial<
  Pick<DirectoryCommon, "website" | "description" | "active"> &
    Pick<
      Manufacturer,
      | "displayName"
      | "responsibleUserId"
      | "addresses"
      | "contacts"
      | "brandIds"
    > &
    Pick<Brand, "name" | "ownerPartnerId" | "manufacturerIds">
>;

type ColumnPreset = [DirectoryColumn, width: number, visible?: boolean];
function defaultView(presets: ColumnPreset[]): DirectoryView {
  return {
    columns: presets.map(([id, width, visible = true]) => ({
      id,
      width,
      visible,
    })),
    sort: { id: "name", direction: "asc" },
  };
}

export const directoryDefaults = {
  manufacturers: defaultView([
    ["name", 255],
    ["partnerName", 200, false],
    ["countryCode", 95],
    ["email", 190],
    ["phone", 145, false],
    ["articleCount", 100],
    ["brandCount", 95],
    ["active", 100],
  ]),
  brands: defaultView([
    ["name", 255],
    ["ownerName", 200],
    ["articleCount", 100],
    ["manufacturerCount", 115],
    ["active", 100],
  ]),
};

export function directoryHref(
  projectId: string,
  kind: DirectoryKind,
  id?: string,
) {
  return `${inventoryHref(projectId)}/${kind}${id ? `/${encodeURIComponent(id)}` : ""}`;
}

export function recordPath(base: string, kind: DirectoryKind, id: string) {
  return `${base}/${kind}/${encodeURIComponent(id)}`;
}

export function directoryPath(
  base: string,
  kind: DirectoryKind,
  {
    q = "",
    active = "",
    page = 1,
    pageSize = 25,
    sort = { id: "name", direction: "asc" },
    linked,
  }: {
    q?: string;
    active?: DirectoryStatus;
    page?: number;
    pageSize?: number;
    sort?: DirectoryView["sort"];
    linked?: string;
  } = {},
) {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    sort: sort.id,
    direction: sort.direction,
  });
  if (q) params.set("q", q);
  if (active) params.set("active", active);
  if (linked)
    params.set(kind === "manufacturers" ? "brandId" : "manufacturerId", linked);
  return `${base}/${kind}?${params}`;
}

export function directoryError(error: unknown, locale: Locale): string {
  const de = locale === "de";
  if (!(error instanceof ApiError))
    return de
      ? "Die Änderung konnte nicht gespeichert werden."
      : "The change could not be saved.";
  switch (error.code) {
    case "VERSION_CONFLICT":
    case "INVENTORY_FILE_VERSION_CONFLICT":
      return de
        ? "Der Datensatz wurde inzwischen geändert. Dein Entwurf bleibt erhalten."
        : "The record changed in the meantime. Your draft is still here.";
    case "PARTNER_NAME_CONFLICT":
      return de
        ? "Ein Partner mit einem ähnlichen Namen ist vorhanden. Wähle ihn aus oder bestätige einen eigenständigen Partner."
        : "A partner with a similar name exists. Select that partner or confirm that this is a distinct company.";
    case "INVENTORY_MANUFACTURER_EXISTS":
      return de
        ? "Dieser Partner hat bereits ein Herstellerprofil."
        : "This partner already has a manufacturer profile.";
    case "INVENTORY_BRAND_NAME_CONFLICT":
      return de
        ? "Dieser Markenname wird im Projekt bereits verwendet."
        : "This project already has a brand with that name.";
    case "INVENTORY_IDENTITY_INACTIVE":
      return de
        ? "Für diese Zuordnung ist ein aktiver Eintrag erforderlich."
        : "This relationship requires an active record.";
    case "MODULE_MEMBER_INVALID":
      return de
        ? "Wähle ein berechtigtes Mitglied der Warenwirtschaft."
        : "Choose a member with Inventory access.";
    default:
      if (error.status === 401 || error.status === 403 || error.status === 404)
        return de
          ? "Der Datensatz oder die Aktion ist für deine Rolle nicht verfügbar."
          : "This record or action is unavailable for your role.";
      if (error.status === 400 || error.status === 422)
        return de
          ? "Prüfe die markierten und ausgefüllten Felder."
          : "Review the highlighted and completed fields.";
      return de
        ? "Die Änderung konnte nicht gespeichert werden."
        : "The change could not be saved.";
  }
}

function normalizePreference(
  raw: DirectoryView | null,
  defaults: DirectoryView,
): DirectoryView {
  if (!raw || !Array.isArray(raw.columns)) return defaults;
  const permitted = new Set(defaults.columns.map(({ id }) => id));
  const seen = new Set<DirectoryColumn>();
  const columns = raw.columns.filter(({ id, width, visible }) => {
    if (
      !permitted.has(id) ||
      seen.has(id) ||
      !Number.isInteger(width) ||
      width < 80 ||
      width > 600 ||
      typeof visible !== "boolean"
    )
      return false;
    seen.add(id);
    return true;
  });
  if (!columns.some(({ visible }) => visible)) return defaults;
  return {
    columns: [
      ...columns,
      ...defaults.columns.filter(({ id }) => !seen.has(id)),
    ],
    sort:
      raw.sort &&
      permitted.has(raw.sort.id) &&
      (raw.sort.direction === "asc" || raw.sort.direction === "desc")
        ? raw.sort
        : defaults.sort,
  };
}

const pendingViews = new Map<string, Promise<void>>();
type PreferenceStatus =
  "loading" | "ready" | "saving" | "load-error" | "save-error";

export function useDirectoryPreference(
  base: string,
  scope: string,
  kind: DirectoryKind,
) {
  const defaults = directoryDefaults[kind];
  const path = `${base}/${kind === "manufacturers" ? "manufacturer" : "brand"}-list-preference`;
  const key = `${scope}:${path}`;
  const [view, setView] = useState(defaults);
  const [status, setStatus] = useState<PreferenceStatus>("loading");
  const [attempt, setAttempt] = useState(0);
  const version = useRef(0);
  useEffect(() => {
    const abort = new AbortController();
    const started = version.current;
    async function read() {
      try {
        await pendingViews.get(key);
        if (abort.signal.aborted) return;
        const response = await api<{ preference: DirectoryView | null }>(path, {
          signal: abort.signal,
        });
        if (!abort.signal.aborted && started === version.current) {
          setView(normalizePreference(response.preference, defaults));
          setStatus("ready");
        }
      } catch {
        if (!abort.signal.aborted && started === version.current)
          setStatus("load-error");
      }
    }
    void read();
    return () => abort.abort();
  }, [path, key, defaults, attempt]);

  function update(next: DirectoryView) {
    setView(next);
    setStatus("saving");
    const revision = ++version.current;
    const queued = (pendingViews.get(key) ?? Promise.resolve()).then(
      async () => {
        if (version.current !== revision) return;
        try {
          const preference =
            JSON.stringify(next) === JSON.stringify(defaults) ? null : next;
          await put(path, { preference });
          if (version.current === revision) setStatus("ready");
        } catch {
          if (version.current === revision) setStatus("save-error");
        }
      },
    );
    pendingViews.set(key, queued);
    void queued.then(() => {
      if (pendingViews.get(key) === queued) pendingViews.delete(key);
    });
  }

  return {
    view,
    status,
    defaults,
    update,
    retry: () => {
      if (status === "save-error") update(view);
      if (status === "load-error") {
        setStatus("loading");
        setAttempt((value) => value + 1);
      }
    },
  };
}
