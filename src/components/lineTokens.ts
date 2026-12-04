// Edits to the Quick Add line made by the toolbar. They only write the same words a
// person would type; OpenTodo's parser remains the one that reads them.

export type Range = { start: number; end: number };

const TIME = /(?:\bat\s+)?\b(?:\d{1,2}:\d{2}(?:\s*[ap]m\b)?|\d{1,2}\s*[ap]m\b|noon\b|midnight\b)|\bat\s+\d{1,2}\b/i;
const PRIORITY = /^p[1-4]$/i;

function join(base: string, token: string): string {
  const kept = base.replace(/\s{2,}/g, " ").trim();
  const next = [kept, token].filter(Boolean).join(" ");
  return next ? `${next} ` : "";
}

function without(line: string, ranges: readonly Range[]): string {
  return [...ranges]
    .sort((left, right) => right.start - left.start)
    .reduce((text, { start, end }) => `${text.slice(0, start)} ${text.slice(end)}`, line);
}

function words(line: string): string[] {
  return line.split(/\s+/).filter(Boolean);
}

/**
 * Replaces the date the line already has. A part left `undefined` is kept from that
 * date; `null` removes it.
 */
export function setDue(
  line: string,
  dueRanges: readonly Range[],
  change: { date?: string | null; time?: string | null },
): string {
  const current = [...dueRanges]
    .sort((left, right) => left.start - right.start)
    .map(({ start, end }) => line.slice(start, end))
    .join(" ");
  const currentTime = TIME.exec(current)?.[0] ?? null;
  const currentDate = current.replace(TIME, " ").replace(/\s+/g, " ").trim() || null;
  const date = change.date === undefined ? currentDate : change.date;
  const time = change.time === undefined ? currentTime : change.time;
  return join(without(line, dueRanges), [date, time].filter(Boolean).join(" "));
}

export function setPriority(line: string, priority: string): string {
  const kept = words(line).filter((word) => !PRIORITY.test(word)).join(" ");
  // p4 is the default, so choosing it only removes another priority.
  return join(kept, priority === "p4" ? "" : priority);
}

export function setProject(line: string, token: string): string {
  return join(words(line).filter((word) => !word.startsWith("#")).join(" "), token);
}

export function hasToken(line: string, token: string): boolean {
  return words(line).some((word) => word.toLowerCase() === token.toLowerCase());
}

export function toggleToken(line: string, token: string): string {
  if (!hasToken(line, token)) return join(line, token);
  return join(words(line).filter((word) => word.toLowerCase() !== token.toLowerCase()).join(" "), "");
}

export function isoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Six Sunday-first weeks that cover the month. */
export function monthGrid(year: number, month: number): Date[] {
  const offset = new Date(year, month, 1).getDay();
  return Array.from({ length: 42 }, (_, index) => new Date(year, month, 1 - offset + index));
}
