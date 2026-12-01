/** Clip attendance to an allocation interval and deduct only intersecting breaks. */
export function attendedMinutes(
  start: number,
  end: number,
  shifts: { startsAt: Date; endsAt: Date; breaks: unknown }[],
) {
  const overlap = (a: number, b: number) =>
    Math.max(0, Math.min(end, b) - Math.max(start, a));
  return (
    shifts.reduce(
      (sum, row) =>
        sum +
        overlap(+row.startsAt, +row.endsAt) -
        (row.breaks as { startsAt: string; endsAt: string }[]).reduce(
          (rest, b) =>
            rest + overlap(Date.parse(b.startsAt), Date.parse(b.endsAt)),
          0,
        ),
      0,
    ) / 60000
  );
}
