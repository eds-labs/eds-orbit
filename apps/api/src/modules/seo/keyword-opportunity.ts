type Month = { month: string; searchVolume: number };
type Metric = {
  searchVolume: number | null;
  organicDifficulty: number | null;
  intent: string | null;
  monthlySearchVolumes: Month[];
};
type Strategy = {
  intent: string | null;
  businessRelevance: number | null;
  priority: number | null;
};

const average = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const monthIndex = (key: string) =>
  Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));

export function keywordTrend(history: Month[]) {
  const sorted = [...history].sort((a, b) => a.month.localeCompare(b.month));
  const recent = sorted.slice(-6);
  const comparable =
    recent.length === 6 &&
    recent.every(
      (row, i) =>
        i === 0 ||
        monthIndex(row.month) - monthIndex(recent[i - 1]!.month) === 1,
    );
  const prior = comparable
    ? average(recent.slice(0, 3).map((row) => row.searchVolume))
    : null;
  const current = comparable
    ? average(recent.slice(3).map((row) => row.searchVolume))
    : null;
  const change =
    current !== null && prior !== null && prior > 0
      ? Math.round((current / prior - 1) * 1000) / 1000
      : null;
  const last = sorted.at(-1);
  const lastYear =
    last &&
    sorted.find((row) => monthIndex(row.month) === monthIndex(last.month) - 12);
  const direction: "growing" | "declining" | "stable" | null =
    change === null
      ? null
      : change >= 0.1
        ? "growing"
        : change <= -0.1
          ? "declining"
          : "stable";
  return {
    change,
    direction,
    yearOverYear:
      last && lastYear && lastYear.searchVolume > 0
        ? Math.round((last.searchVolume / lastYear.searchVolume - 1) * 1000) /
          1000
        : null,
    peakMonths: [...sorted]
      .sort((a, b) => b.searchVolume - a.searchVolume)
      .filter((row) => row.searchVolume > 0)
      .slice(0, 3)
      .map((row) => row.month),
  };
}

export function keywordOpportunity(
  strategy: Strategy,
  measurement: Metric | null,
  observedPosition: number | null = null,
) {
  const trend = keywordTrend(measurement?.monthlySearchVolumes ?? []);
  const intent = strategy.intent ?? measurement?.intent ?? null;
  const intentValue = new Map([
    ["transactional", 1],
    ["commercial", 0.85],
    ["informational", 0.55],
    ["navigational", 0.35],
  ]);
  const volume = measurement?.searchVolume ?? null;
  const difficulty = measurement?.organicDifficulty ?? null;
  const quality = measurement
    ? [volume, difficulty, measurement.intent, trend.change].filter(
        (value) => value !== null,
      ).length / 4
    : null;
  const operands: [string, number, number | null][] = [
    [
      "searchVolume",
      20,
      volume === null ? null : clamp(Math.log10(1 + volume) / 5),
    ],
    ["trend", 15, trend.change === null ? null : clamp(0.5 + trend.change / 2)],
    [
      "visibility",
      10,
      observedPosition === null
        ? null
        : clamp(1 - Math.abs(14 - observedPosition) / 50),
    ],
    [
      "organicDifficulty",
      15,
      difficulty === null ? null : clamp(1 - difficulty / 100),
    ],
    ["intent", 10, intent === null ? null : (intentValue.get(intent) ?? null)],
    [
      "businessRelevance",
      15,
      strategy.businessRelevance === null
        ? null
        : strategy.businessRelevance / 5,
    ],
    ["priority", 10, strategy.priority === null ? null : strategy.priority / 5],
    ["dataQuality", 5, quality],
  ];
  const usedWeight = operands.reduce(
    (sum, [, weight, value]) => sum + (value === null ? 0 : weight),
    0,
  );
  const points = operands.reduce(
    (sum, [, weight, value]) => sum + weight * (value ?? 0),
    0,
  );
  return {
    version: "seo-opportunity-v1",
    score: usedWeight ? Math.round((100 * points) / usedWeight) : null,
    complete: usedWeight === 100,
    points,
    usedWeight,
    factors: operands.map(([factor, weight, value]) => ({
      factor,
      weight,
      value,
    })),
    trend,
    quickWin:
      observedPosition !== null &&
      observedPosition > 3 &&
      observedPosition <= 20,
    highBusinessPotential:
      strategy.businessRelevance !== null &&
      strategy.businessRelevance >= 4 &&
      volume !== null &&
      volume > 0,
  };
}
