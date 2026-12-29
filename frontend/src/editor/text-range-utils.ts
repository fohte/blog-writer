export function rangesOverlap(
  first: Readonly<{ from: number; to: number }>,
  second: Readonly<{ from: number; to: number }>,
): boolean {
  if (first.from === first.to) {
    return second.from === second.to
      ? first.from === second.from
      : first.from >= second.from && first.from < second.to
  }
  if (second.from === second.to) {
    return second.from >= first.from && second.from < first.to
  }
  return first.from < second.to && second.from < first.to
}
