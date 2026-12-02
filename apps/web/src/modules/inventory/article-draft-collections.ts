import type {
  ArticleDetail,
  ArticleIdentifierInput,
  ArticleUnitInput,
} from "./api";

export type IdentifierDraft = ArticleIdentifierInput & { clientKey: string };
export type ArticleUnitDraft = Required<ArticleUnitInput> & {
  clientKey: string;
};

export function identifierDrafts(article: ArticleDetail | null) {
  return (article?.identifiers ?? []).map((row) => ({
    ...row,
    clientKey: row.id,
  }));
}

export function unitDrafts(article: ArticleDetail | null) {
  return (article?.units ?? []).map((row) => ({
    ...row,
    clientKey: row.unitCode,
  }));
}

export function sameIdentifier(a: IdentifierDraft, b: IdentifierDraft) {
  return a.kind === b.kind && a.value === b.value && a.unitCode === b.unitCode;
}

export function sameKeys<T>(a: T[], b: T[]) {
  return a.length === b.length && a.every((value) => b.includes(value));
}

export function sameUnit(a: ArticleUnitDraft, b: ArticleUnitDraft) {
  return (
    a.unitCode === b.unitCode &&
    sameKeys(a.roles, b.roles) &&
    a.numerator === b.numerator &&
    a.denominator === b.denominator
  );
}

export function sameRows<T extends { clientKey: string }>(
  a: T[],
  b: T[],
  equal: (a: T, b: T) => boolean,
) {
  const match = new Map(b.map((row) => [row.clientKey, row]));
  return (
    a.length === b.length &&
    a.every((row) => {
      const other = match.get(row.clientKey);
      return other !== undefined && equal(row, other);
    })
  );
}

function rebaseRows<T>(
  local: T[],
  before: T[],
  current: T[],
  key: (row: T) => string,
  equal: (a: T, b: T) => boolean,
  apply: (intent: T, initial: T, latest: T) => T,
  restore: (row: T) => T,
) {
  const old = new Map(before.map((row) => [key(row), row]));
  const edited = new Map(local.map((row) => [key(row), row]));
  const remote = new Set(current.map(key));
  const result: T[] = [];
  for (const latest of current) {
    const id = key(latest);
    const initial = old.get(id);
    const intent = edited.get(id);
    if (!initial) result.push(intent ?? latest);
    else if (intent) result.push(apply(intent, initial, latest));
  }
  for (const intent of local) {
    const id = key(intent);
    const initial = old.get(id);
    if (!remote.has(id) && (!initial || !equal(intent, initial))) {
      result.push(initial ? restore(intent) : intent);
    }
  }
  return result;
}

function applyIdentifier(
  intent: IdentifierDraft,
  initial: IdentifierDraft,
  latest: IdentifierDraft,
): IdentifierDraft {
  return {
    ...latest,
    kind: intent.kind === initial.kind ? latest.kind : intent.kind,
    value: intent.value === initial.value ? latest.value : intent.value,
    unitCode:
      intent.unitCode === initial.unitCode ? latest.unitCode : intent.unitCode,
  };
}

export function rebaseIdentifiers(
  local: IdentifierDraft[],
  before: ArticleDetail,
  current: ArticleDetail,
) {
  return rebaseRows(
    local,
    identifierDrafts(before),
    identifierDrafts(current),
    (row) => row.clientKey,
    sameIdentifier,
    applyIdentifier,
    (row) => ({ ...row, id: undefined }),
  );
}

function applyUnit(
  intent: ArticleUnitDraft,
  initial: ArticleUnitDraft,
  latest: ArticleUnitDraft,
): ArticleUnitDraft {
  const changedRatio =
    intent.numerator !== initial.numerator ||
    intent.denominator !== initial.denominator;
  const roles = [
    ...latest.roles.filter(
      (role) => !initial.roles.includes(role) || intent.roles.includes(role),
    ),
    ...intent.roles.filter(
      (role) => !initial.roles.includes(role) && !latest.roles.includes(role),
    ),
  ];
  return {
    ...latest,
    roles,
    numerator: changedRatio ? intent.numerator : latest.numerator,
    denominator: changedRatio ? intent.denominator : latest.denominator,
  };
}

export function rebaseUnits(
  local: ArticleUnitDraft[],
  before: ArticleDetail,
  current: ArticleDetail,
) {
  return rebaseRows(
    local,
    unitDrafts(before),
    unitDrafts(current),
    (row) => row.unitCode || row.clientKey,
    sameUnit,
    applyUnit,
    (row) => row,
  );
}
