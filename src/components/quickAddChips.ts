export type QuickAddChip = {
  kind: string;
  text: string;
  start?: number;
  end?: number;
};

export function rebaseQuickAddChips(
  sourceLine: string,
  nextLine: string,
  chips: readonly QuickAddChip[],
): QuickAddChip[] {
  if (sourceLine === nextLine) return [...chips];

  let prefix = 0;
  while (prefix < sourceLine.length && prefix < nextLine.length && sourceLine[prefix] === nextLine[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < sourceLine.length - prefix
    && suffix < nextLine.length - prefix
    && sourceLine[sourceLine.length - suffix - 1] === nextLine[nextLine.length - suffix - 1]
  ) {
    suffix += 1;
  }

  const sourceChangeEnd = sourceLine.length - suffix;
  const offsetDelta = nextLine.length - sourceLine.length;
  return chips.flatMap((chip) => {
    if (!Number.isInteger(chip.start) || !Number.isInteger(chip.end)) return [];
    const start = chip.start!;
    const end = chip.end!;
    if (start < 0 || end <= start || end > sourceLine.length) return [];
    let rebased: QuickAddChip;
    if (end <= prefix) rebased = chip;
    else if (start >= sourceChangeEnd) rebased = { ...chip, start: start + offsetDelta, end: end + offsetDelta };
    else return [];
    return keepsWordBoundaries(sourceLine, chip, nextLine, rebased) ? [rebased] : [];
  });
}

// Typing against a recognised word ("p1" -> "p12") changes its meaning even though
// the original characters are untouched.
function keepsWordBoundaries(
  sourceLine: string,
  source: QuickAddChip,
  nextLine: string,
  next: QuickAddChip,
): boolean {
  const isBoundary = (character: string | undefined) => character === undefined || /\s/.test(character);
  return (!isBoundary(sourceLine[source.start! - 1]) || isBoundary(nextLine[next.start! - 1]))
    && (!isBoundary(sourceLine[source.end!]) || isBoundary(nextLine[next.end!]));
}

/**
 * The chips to keep on screen while a newer preview is pending: those whose source
 * text the latest edit did not touch. Chips without a source range cannot be
 * checked, so they stay until the next preview replaces them.
 */
export function retainPreviewChips(
  sourceLine: string,
  nextLine: string,
  chips: readonly QuickAddChip[],
): QuickAddChip[] {
  if (!nextLine) return [];
  return chips.flatMap((chip) => chip.start === undefined || chip.end === undefined
    ? [chip]
    : rebaseQuickAddChips(sourceLine, nextLine, [chip]));
}
