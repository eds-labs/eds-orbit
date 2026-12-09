import {
  articleConditions,
  articleLifecycles,
  articleQualities,
  articleTypes,
} from "./article-master-api";
import { initialArticleList, type ListContext } from "./article-navigation";
import { contentSummaryFields } from "./content-draft";
import { articleMediaBooleanFilters, mediaRoles } from "./media-api";

type FilterDefaults = Readonly<Record<string, unknown>>;

/** Use the same typed arguments as native article search, never registry IDs as arbitrary query keys. */
export function articleTableDefaults(values: FilterDefaults): ListContext {
  function text(id: string) {
    const value = values[id];
    return typeof value === "string" && value !== "" ? value : undefined;
  }
  function boolean(id: string) {
    const value = values[id];
    return typeof value === "boolean" ? value : undefined;
  }
  function choose<const T extends string>(id: string, choices: readonly T[]) {
    const value = text(id);
    return choices.find((choice) => choice === value);
  }

  const tags = values.tagIds;
  const location = text("location") ?? "";
  const mediaDocumentType = choose("mediaDocumentType", mediaRoles.document);
  return {
    ...initialArticleList,
    q: text("q") ?? "",
    category: text("category") ?? "all",
    descendants: boolean("descendants") ?? initialArticleList.descendants,
    location,
    manufacturerId: text("manufacturerId"),
    brandId: text("brandId"),
    mpn: text("mpn"),
    itemGroupId: text("itemGroupId"),
    tagIds: Array.isArray(tags)
      ? tags.filter((tag): tag is string => typeof tag === "string")
      : undefined,
    withoutItemGroup: boolean("withoutItemGroup"),
    withoutTags: boolean("withoutTags"),
    masterFilters: {
      articleType: choose("articleType", articleTypes),
      lifecycle: choose("lifecycle", articleLifecycles),
      condition: choose("condition", articleConditions),
      salesEnabled: boolean("salesEnabled"),
      purchasingEnabled: boolean("purchasingEnabled"),
      stockMode: choose("stockMode", ["tracked", "none"]),
      taxClassId: text("taxClassId"),
      originCountry: text("originCountry"),
      customsCode: text("customsCode"),
      releaseDate: text("releaseDate"),
      discontinueDate: text("discontinueDate"),
      quality: choose("quality", articleQualities),
    },
    bundleFilters: {
      bundleStatus: choose("bundleStatus", ["active", "draft", "missing", "expired"]),
      bundleMissingComponents: location ? boolean("bundleMissingComponents") : undefined,
    },
    contentFilters: {
      ...Object.fromEntries(contentSummaryFields.map((id) => [id, boolean(id)])),
      contentLocale: text("contentLocale"),
    },
    mediaFilters: {
      ...Object.fromEntries(articleMediaBooleanFilters.map((id) => [id, boolean(id)])),
      mediaDocumentType,
      mediaDocumentMissing: mediaDocumentType
        ? boolean("mediaDocumentMissing")
        : undefined,
    },
  };
}

/** Ordered groups keep their native controls, including additional filters. */
export function articleFilterRegions<const Group extends string>(
  groups: readonly Group[],
  registered: readonly { id: string; group: Group | string }[],
  configured: readonly { id: string; visible: boolean }[],
) {
  const available = new Map(registered.map(({ id, group }) => [id, group]));
  const region = (group: Group) => {
    const firstShown = configured.findIndex(
      ({ id, visible }) => visible && available.get(id) === group,
    );
    const firstConfigured = configured.findIndex(
      ({ id }) => available.get(id) === group,
    );
    return {
      group,
      shown: firstShown >= 0,
      index: firstShown >= 0
        ? firstShown
        : firstConfigured >= 0 ? firstConfigured : configured.length,
    };
  };
  return groups.map(region).sort(
    (a, b) => Number(b.shown) - Number(a.shown) || a.index - b.index,
  );
}
