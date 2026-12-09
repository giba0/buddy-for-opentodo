/** Dates, layout, and keyboard moves of the calendar. */
import type { PlanRow } from "./plannerModel";
import { clockText } from "./timeFormat.ts";

export type CalendarMode = "agenda" | "day" | "week" | "month" | "quarter" | "plan";

export type CalendarTask = PlanRow & {
  day: string;
  start: number | null;
  /** The date as the task or series writes it; actions on one date name it. */
  occurrence: string | null;
  /** The first day of a task over several days; `day` is its last. */
  first?: string | null;
  /** Its start date as written, which a move checks. */
  starts?: string | null;
};

/** The first and last day of a task over several days. */
export type Days = { first: string; last: string };

export type CalendarEvent = {
  key: string;
  day: string;
  /** Minutes after midnight; both absent for an event that fills the day. */
  start: number | null;
  end: number | null;
  title: string;
  location: string | null;
  calendarId: string;
  free: boolean;
  begins: string;
  ends: string;
};

export type CalendarFeed = { id: string; name: string; color: string | null };

export type CalendarData = {
  from: string;
  to: string;
  tasks: CalendarTask[];
  events: CalendarEvent[];
  repeats: CalendarTask[];
  /** Open tasks on the day they must be finished by. */
  deadlines: CalendarTask[];
  calendars: CalendarFeed[];
  eventsState: "ready" | "off" | "failed";
  repeatsPartial: boolean;
  truncated: boolean;
};

/** Anything drawn on a day. `key` is stable across reads, to keep the selection. */
export type Item =
  | { kind: "task"; key: string; day: string; start: number | null; end: number | null; task: CalendarTask; span?: Days }
  | { kind: "repeat"; key: string; day: string; start: number | null; end: number | null; task: CalendarTask }
  | { kind: "deadline"; key: string; day: string; start: null; end: null; task: CalendarTask }
  | { kind: "event"; key: string; day: string; start: number | null; end: number | null; event: CalendarEvent };

export type Place = { day: string; start: number | null };

/** The length drawn for a timed task without an estimate, as in OpenTodo. */
export const DEFAULT_MINUTES = 30;
export const STEP_MINUTES = 15;
const DAY_MINUTES = 24 * 60;
const FIRST_TIME = 9 * 60;

function parts(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, date!));
}

export function addDays(day: string, count: number): string {
  const date = parts(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** The Agenda lists a week from the day it is on. */
export const AGENDA_DAYS = 7;

/** The lengths the Plan offers, in days. */
export const PLAN_SPANS = [3, 7, 14, 21] as const;
export const DEFAULT_PLAN_DAYS = 14;

/**
 * `firstDay` is the weekday a week starts on: 0 for Sunday, 1 for Monday. The Plan
 * starts on the given day and covers `planDays`.
 */
export function rangeFor(mode: CalendarMode, day: string, firstDay = 1, planDays: number = DEFAULT_PLAN_DAYS): { from: string; to: string; days: string[] } {
  const weekStart = (date: string) => addDays(date, -((parts(date).getUTCDay() - firstDay + 7) % 7));
  let from = day;
  let count = 1;
  if (mode === "plan") count = planDays;
  else if (mode === "agenda") count = AGENDA_DAYS;
  else if (mode === "week") {
    from = weekStart(day);
    count = 7;
  } else if (mode === "month") {
    // The whole weeks that hold the month.
    const first = `${day.slice(0, 7)}-01`;
    from = weekStart(first);
    const last = addDays(addMonths(first, 1), -1);
    count = (parts(weekStart(last)).getTime() - parts(from).getTime()) / 86_400_000 + 7;
  }
  else if (mode === "quarter") {
    // The three months of the calendar quarter.
    from = quarterStart(day);
    count = (parts(addMonths(from, 3)).getTime() - parts(from).getTime()) / 86_400_000;
  }
  const days = Array.from({ length: count }, (_, index) => addDays(from, index));
  return { from, to: days[days.length - 1]!, days };
}

/** The same day of another month, or its last day when that one is shorter. */
export function addMonths(day: string, count: number): string {
  const date = parts(day);
  const wanted = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count);
  const length = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(wanted, length));
  return date.toISOString().slice(0, 10);
}

function quarterStart(day: string): string {
  const month = Number(day.slice(5, 7));
  return `${day.slice(0, 4)}-${String(month - ((month - 1) % 3)).padStart(2, "0")}-01`;
}

/** The days of a month as "2026-12", and the empty cells before its first one. */
export function monthDays(month: string, firstDay = 1): { blank: number; days: string[] } {
  const first = `${month}-01`;
  const count = (parts(addMonths(first, 1)).getTime() - parts(first).getTime()) / 86_400_000;
  return { blank: (parts(first).getUTCDay() - firstDay + 7) % 7, days: Array.from({ length: count }, (_, index) => addDays(first, index)) };
}

/** Where a key takes the chosen day of the Quarter, or null when it is not one. */
export function quarterStep(day: string, key: string): string | null {
  const days: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  if (key in days) return addDays(day, days[key]!);
  if (key === "PageUp" || key === "PageDown") return addMonths(day, key === "PageUp" ? -1 : 1);
  if (key === "Home") return `${day.slice(0, 7)}-01`;
  if (key === "End") return addDays(addMonths(`${day.slice(0, 7)}-01`, 1), -1);
  return null;
}

/** The ISO 8601 week number and the year it belongs to. */
export function isoWeek(day: string): { week: number; year: number } {
  const thursday = parts(day);
  thursday.setUTCDate(thursday.getUTCDate() + 3 - ((thursday.getUTCDay() + 6) % 7));
  const year = thursday.getUTCFullYear();
  return { year, week: 1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * 86_400_000)) };
}

export function dayLabel(day: string, options: Intl.DateTimeFormatOptions): string {
  return parts(day).toLocaleDateString("en", { ...options, timeZone: "UTC" });
}

/** The first day of the Plan page that holds `day`, paging from `from`. */
export function planPage(from: string, span: number, day: string): string {
  const distance = (parts(day).getTime() - parts(from).getTime()) / 86_400_000;
  return addDays(from, Math.floor(distance / span) * span);
}

export function rangeTitle(mode: CalendarMode, day: string, firstDay = 1, planDays: number = DEFAULT_PLAN_DAYS): string {
  if (mode === "day") return dayLabel(day, { weekday: "long", month: "long", day: "numeric" });
  if (mode === "month") return dayLabel(day, { month: "long", year: "numeric" });
  if (mode === "quarter") return `Q${Math.ceil(Number(day.slice(5, 7)) / 3)} ${day.slice(0, 4)}`;
  const { from, to } = rangeFor(mode, day, firstDay, planDays);
  const start = dayLabel(from, { month: "short", day: "numeric" });
  const end = from.slice(0, 7) === to.slice(0, 7) ? String(Number(to.slice(8))) : dayLabel(to, { month: "short", day: "numeric" });
  return `${start} – ${end}`;
}

export function clock(minutes: number): string {
  const wrapped = minutes % DAY_MINUTES;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

export function length(task: PlanRow): number {
  return task.estimate && task.estimate > 0 ? task.estimate : DEFAULT_MINUTES;
}

function taskItem(kind: "task" | "repeat", task: CalendarTask): Item {
  return {
    kind,
    key: kind === "task" ? task.id : `repeat-${task.id}-${task.day}`,
    day: task.day,
    start: task.start,
    end: task.start === null ? null : Math.min(DAY_MINUTES, task.start + length(task)),
    task,
  };
}

/** A task over several days, once for each shown day. It is never a block of the grid. */
function pieces(task: CalendarTask, first: string, days: readonly string[]): Item[] {
  const span = { first, last: task.day };
  return days.filter((day) => day >= span.first && day <= span.last)
    .map((day) => ({ kind: "task", key: task.id, day, start: null, end: null, task, span }));
}

export const spanOf = (item: Item): Days | undefined => (item.kind === "task" ? item.span : undefined);

export function daysBetween(first: string, last: string): number {
  return Math.round((parts(last).getTime() - parts(first).getTime()) / 86_400_000);
}

/** "Day 2 of 3", with the due time on the last day. */
export function spanNote(item: Item): string {
  const span = spanOf(item);
  if (!span) return "";
  const place = `Day ${daysBetween(span.first, item.day) + 1} of ${daysBetween(span.first, span.last) + 1}`;
  const time = item.kind === "task" && item.day === span.last ? item.task.start : null;
  return time === null ? place : `${place} · until ${clockText(time)}`;
}

/** "Dec 1 – 3" */
export function daysText(span: Days): string {
  const start = dayLabel(span.first, { month: "short", day: "numeric" });
  if (span.first === span.last) return start;
  const sameMonth = span.first.slice(0, 7) === span.last.slice(0, 7);
  return `${start} – ${sameMonth ? Number(span.last.slice(8)) : dayLabel(span.last, { month: "short", day: "numeric" })}`;
}

/**
 * The row each task over several days takes among consecutive days, so that its
 * pieces line up. Earlier and longer ones come first.
 */
export function spanRows(items: readonly Item[], days: readonly string[]): { rows: Map<string, number>; count: number } {
  const found = new Map<string, Days>();
  for (const item of items) {
    const span = spanOf(item);
    if (span && days.includes(item.day)) found.set(item.key, span);
  }
  const rows = new Map<string, number>();
  const ends: string[] = [];
  const sorted = [...found].sort(([a, x], [b, y]) => x.first.localeCompare(y.first) || y.last.localeCompare(x.last) || a.localeCompare(b));
  for (const [key, span] of sorted) {
    let row = ends.findIndex((last) => last < span.first);
    if (row < 0) row = ends.length;
    ends[row] = span.last;
    rows.set(key, row);
  }
  return { rows, count: ends.length };
}

/** The days of a task over several, all moved by a number of days (dragging a bar). */
export function shifted(span: Days, by: number): Days {
  return { first: addDays(span.first, by), last: addDays(span.last, by) };
}

export type SpanPart = "all" | "last" | "first";

/** Where an arrow takes the days of a task, or one end of them. The ends never cross. */
export function movedSpan(span: Days, arrow: Arrow, part: SpanPart, byWeeks: boolean): Days | null {
  const sideways = arrow === "ArrowLeft" || arrow === "ArrowRight";
  if (!sideways && (part !== "all" || !byWeeks)) return null;
  const count = arrow === "ArrowLeft" ? -1 : arrow === "ArrowRight" ? 1 : arrow === "ArrowUp" ? -7 : 7;
  if (part === "all") return { first: addDays(span.first, count), last: addDays(span.last, count) };
  if (part === "last") {
    const last = addDays(span.last, count);
    return { ...span, last: last < span.first ? span.first : last };
  }
  const first = addDays(span.first, count);
  return { ...span, first: first > span.last ? span.last : first };
}

/** The days after one end is dragged to `day`; an end never passes the other. */
export function resizedSpan(span: Days, end: "first" | "last", day: string): Days {
  return end === "first"
    ? { ...span, first: day > span.last ? span.last : day }
    : { ...span, last: day < span.first ? span.first : day };
}

/** One of each item, for moving the selection past the pieces of a task. */
export function onePerKey(items: readonly Item[]): Item[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.key) && Boolean(seen.add(item.key)));
}

/**
 * The item an arrow selects, with nothing picked up. Left and right go to the
 * nearest day that has something, keeping the time of day; up and down go to
 * the next item, or in Month and Plan to the day a week away.
 */
export function arrowTarget(items: readonly Item[], current: Item | undefined, arrow: Arrow, byDays: boolean): Item | undefined {
  const walk = onePerKey(items);
  if (!current) return walk[0];
  const here = Date.parse(`${current.day}T00:00:00Z`) / 86_400_000;
  const apart = (item: Item) => Date.parse(`${item.day}T00:00:00Z`) / 86_400_000 - here;
  const others = walk.filter((item) => item.key !== current.key);
  const sideways = arrow === "ArrowLeft" || arrow === "ArrowRight";
  if (!sideways && !byDays) {
    const index = walk.findIndex((item) => item.key === current.key);
    return walk[Math.max(0, Math.min(index + (arrow === "ArrowDown" ? 1 : -1), walk.length - 1))];
  }
  const forward = arrow === "ArrowRight" || arrow === "ArrowDown";
  const beyond = others.filter((item) => (forward ? apart(item) > 0 : apart(item) < 0));
  if (beyond.length === 0) return current;
  // A day away, or the day nearest to a week away.
  const goal = sideways ? 1 : 7;
  const day = Math.min(...beyond.map((item) => Math.abs(Math.abs(apart(item)) - goal)));
  const there = beyond.filter((item) => Math.abs(Math.abs(apart(item)) - goal) === day);
  const nearest = Math.min(...there.map((item) => Math.abs(apart(item))));
  const column = there.filter((item) => Math.abs(apart(item)) === nearest);
  const time = current.start ?? -1;
  return column.reduce((best, item) => (Math.abs((item.start ?? -1) - time) < Math.abs((best.start ?? -1) - time) ? item : best));
}

const ORDER = { event: 0, deadline: 1, task: 2, repeat: 3 } as const;

function compare(a: Item, b: Item): number {
  // All-day items come first: events, then tasks, then coming dates.
  return (a.start ?? -1) - (b.start ?? -1)
    || ORDER[a.kind] - ORDER[b.kind]
    || priority(a) - priority(b)
    || title(a).localeCompare(title(b));
}

const priority = (item: Item) => (item.kind === "event" ? 0 : item.task.priority);

export function title(item: Item): string {
  return item.kind === "event" ? item.event.title : item.task.title;
}

/** Everything on the given days, in reading order: by day, all-day first, then by time. */
export function itemsFor(data: CalendarData, days: readonly string[], hidden: ReadonlySet<string>): Item[] {
  const events: Item[] = data.events
    .filter((event) => !hidden.has(event.calendarId))
    .map((event) => ({ kind: "event", key: event.key, day: event.day, start: event.start, end: event.end, event }));
  const tasks = data.tasks.flatMap((task) => (task.first ? pieces(task, task.first, days) : [taskItem("task", task)]));
  // A task planned on its deadline carries the mark itself.
  const planned = new Set(data.tasks.map((task) => `${task.id} ${task.day}`));
  const deadlines: Item[] = data.deadlines.filter((task) => !planned.has(`${task.id} ${task.day}`))
    .map((task) => ({ kind: "deadline", key: `deadline-${task.id}`, day: task.day, start: null, end: null, task }));
  const all = [...events, ...deadlines, ...tasks, ...data.repeats.map((task) => taskItem("repeat", task))];
  return days.flatMap((day) => all.filter((item) => item.day === day).sort(compare));
}

/** A day of the Month reads: all-day events, then by time, then tasks without one. */
export function monthOrder(items: readonly Item[]): Item[] {
  // Deadlines close the day.
  const group = (item: Item) => (spanOf(item) ? -1 : item.kind === "deadline" ? 3 : item.start !== null ? 1 : item.kind === "event" ? 0 : 2);
  return [...items].sort((a, b) => a.day.localeCompare(b.day) || group(a) - group(b) || compare(a, b));
}

/** Where the Agenda lists an item on its day: above the times, at one, or after them. */
export function agendaPart(item: Item): "top" | "timed" | "anytime" {
  if (spanOf(item) || item.kind === "deadline" || (item.kind === "event" && item.start === null)) return "top";
  return item.start === null ? "anytime" : "timed";
}

export function agendaOrder(items: readonly Item[]): Item[] {
  const group = (item: Item) => ({ top: 0, timed: 1, anytime: 2 })[agendaPart(item)];
  return [...items].sort((a, b) => a.day.localeCompare(b.day) || group(a) - group(b) || compare(a, b));
}

/** Whether a timed item of today has ended or is under way. */
export function timeState(item: Item, today: string, now: number): "past" | "now" | undefined {
  if (item.day !== today || spanOf(item) || item.start === null || item.end === null) return undefined;
  if (item.end <= now) return "past";
  return item.start <= now ? "now" : undefined;
}

export type Upcoming = { when: "now" | "next"; title: string; start: number; end: number };

/** What is under way, the one ending first; otherwise what starts next today. */
export function nowOrNext(tasks: readonly CalendarTask[], events: readonly CalendarEvent[], hidden: ReadonlySet<string>, now: number): Upcoming | null {
  const timed = [
    ...events.filter((event) => !hidden.has(event.calendarId) && event.start !== null)
      .map((event) => ({ title: event.title, start: event.start!, end: event.end! })),
    ...tasks.filter((task) => task.start !== null && !task.completed)
      .map((task) => ({ title: task.title, start: task.start!, end: Math.min(DAY_MINUTES, task.start! + length(task)) })),
  ];
  const running = timed.filter((entry) => entry.start <= now && entry.end > now).sort((a, b) => a.end - b.end)[0];
  if (running) return { when: "now", ...running };
  const next = timed.filter((entry) => entry.start > now).sort((a, b) => a.start - b.start || a.end - b.end)[0];
  return next ? { when: "next", ...next } : null;
}

/** Which of a day's items fit in its cell; the selected one is always among them. */
export function cellItems(items: readonly Item[], selected: string | null, room: number): { shown: Item[]; more: number } {
  if (items.length <= room) return { shown: [...items], more: 0 };
  const shown = items.slice(0, room - 1);
  const chosen = items.findIndex((item) => item.key === selected);
  if (chosen >= shown.length) shown[shown.length - 1] = items[chosen]!;
  return { shown, more: items.length - shown.length };
}

/** In the Month an arrow moves by a day or a week and keeps the time. */
export function movedByDays(place: Place, arrow: Arrow): Place {
  const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[arrow];
  return { ...place, day: addDays(place.day, days) };
}

/** Whether planned tasks pass the length of a day, or only do with the meetings. */
export function pressure(planned: number, meetings: number, dayMinutes: number): "over" | "tight" | undefined {
  if (planned > dayMinutes) return "over";
  return planned > 0 && planned + meetings > dayMinutes ? "tight" : undefined;
}

/** What a day of the Plan holds, in minutes. The series' own date counts as a task. */
export function dayLoad(items: readonly Item[]): { tasks: number; meetings: number; repeats: number; total: number } {
  const tasks = plannedMinutes(items.filter((item) => item.kind === "task"));
  const repeats = plannedMinutes(items.filter((item) => item.kind === "repeat"));
  const meetings = meetingMinutes(items);
  return { tasks, meetings, repeats, total: tasks + meetings + repeats };
}

/** Tasks that wait for a do date and can be given one here. */
export function unplanned(rows: readonly PlanRow[]): PlanRow[] {
  return rows.filter((row) => !row.completed && !row.recurring && row.due === null);
}

export type Shown = { completed: boolean; repeats: boolean; deadlines: boolean };

/** The items the view menu leaves visible. */
export function visibleItems(items: readonly Item[], shown: Shown): Item[] {
  return items.filter((item) =>
    item.kind === "event" || (item.kind === "deadline" ? shown.deadlines : item.kind === "repeat" ? shown.repeats : shown.completed || !item.task.completed));
}

export type Slot = { column: number; columns: number };

/** Places overlapping blocks side by side; each cluster shares its width. */
export function columns(blocks: readonly { key: string; start: number; end: number }[]): Map<string, Slot> {
  const placed = new Map<string, Slot>();
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster: { key: string; column: number }[] = [];
  let ends: number[] = [];
  let until = -1;
  const close = () => {
    for (const block of cluster) placed.set(block.key, { column: block.column, columns: ends.length });
    cluster = [];
    ends = [];
  };
  for (const block of sorted) {
    // A very short block still takes the room it is drawn with.
    const end = Math.max(block.end, block.start + STEP_MINUTES);
    if (block.start >= until) close();
    let column = ends.findIndex((taken) => taken <= block.start);
    if (column < 0) column = ends.length;
    ends[column] = end;
    until = Math.max(until, end);
    cluster.push({ key: block.key, column });
  }
  close();
  return placed;
}

/** Open tasks' estimates plus those of the coming dates of repeating tasks. */
export function plannedMinutes(items: readonly Item[]): number {
  return items.reduce((total, item) =>
    // The estimate of a task over several days counts on its last one.
    item.kind === "event" || item.kind === "deadline" || item.task.completed || (spanOf(item) && item.day !== spanOf(item)!.last) ? total : total + (item.task.estimate ?? 0), 0);
}

/** Time taken by timed busy events, counting overlaps once. */
export function meetingMinutes(items: readonly Item[]): number {
  let total = 0;
  let until = 0;
  let day = "";
  for (const item of items) {
    if (item.kind !== "event" || item.event.free || item.start === null || item.end === null) continue;
    if (item.day !== day) {
      day = item.day;
      until = 0;
    }
    total += Math.max(0, item.end - Math.max(item.start, until));
    until = Math.max(until, item.end);
  }
  return total;
}

const DEADLINE_REASON = "Deadlines are not moved on the calendar. Press d to change it.";

/** Whether a task is planned on the very day of its deadline. */
export function dueOnDeadline(item: Item): boolean {
  return item.kind === "task" && !item.task.completed && item.task.deadline === item.day;
}

/** How far under a block another must start to leave its title readable. */
const CLEAR_MINUTES = 30;

export type Layer = {
  /** Where the block starts across its column, in percent; it runs to the end. */
  left: number;
  /** Minutes of the block above the first one drawn over it. */
  clear: number | null;
  /** Share of its width left for a title when another starts almost with it. */
  room: number;
  order: number;
};

/** Insets each overlapping block over the one before it, as a stack. */
export function cascade(blocks: readonly { key: string; start: number; end: number }[]): Map<string, Layer> {
  const placed = new Map<string, Layer>();
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end);
  let running: { key: string; start: number; end: number }[] = [];
  sorted.forEach((block, order) => {
    running = running.filter((other) => other.end > block.start);
    const under = running.reduce<{ key: string; start: number } | null>(
      (top, other) => (top === null || placed.get(other.key)!.left >= placed.get(top.key)!.left ? other : top), null);
    let left = 0;
    if (under) {
      const below = placed.get(under.key)!;
      const gap = block.start - under.start;
      const near = gap < CLEAR_MINUTES;
      left = Math.min(70, below.left + (near ? (100 - below.left) * 0.4 : 22));
      if (below.clear === null) {
        below.clear = gap;
        if (near) below.room = Math.max(0, left - below.left) / (100 - below.left);
      }
    }
    placed.set(block.key, { left, clear: null, room: 1, order });
    running.push({ ...block, end: Math.max(block.end, block.start + STEP_MINUTES) });
  });
  return placed;
}

/** Why an item cannot be placed from here, or null when it can. A coming date moves alone. */
export function fixedReason(item: Item): string | null {
  if (item.kind === "event") return "Events of other calendars are read-only.";
  if (item.kind === "deadline") return DEADLINE_REASON;
  if (item.kind === "repeat") return null;
  if (item.task.recurring) return "This is the series’ own date. Move a coming date, or change it in OpenTodo.";
  if (item.task.completed) return "Reopen the task before moving it.";
  return null;
}

/** Why an item's length cannot be changed from here, or null when it can. */
export function sizeReason(item: Item): string | null {
  if (item.kind === "event") return "Events of other calendars are read-only.";
  if (item.kind === "deadline") return DEADLINE_REASON;
  if (item.kind === "repeat") return "Change the length on the series’ own date; it applies to its dates.";
  if (item.task.completed) return "Reopen the task before changing it.";
  if (spanOf(item)) return "A task over several days has no block to stretch.";
  return null;
}

export type DateAction = "complete" | "skip";

/** Why one date cannot be completed or skipped, or null when it can. */
export function dateReason(item: Item, action: DateAction): string | null {
  if (item.kind === "event") return "Events of other calendars are read-only.";
  if (item.kind === "deadline") return "This marks a deadline. Open the task to complete it.";
  if (item.kind === "task" && !item.task.recurring) return action === "skip" ? "Only a repeating task has dates to skip." : null;
  if (item.task.completed) return "This date is already done.";
  return item.task.occurrence ? null : "This date cannot be changed here.";
}

const LONGEST = DAY_MINUTES;

/** The next quarter hour of length in a direction, from a quarter up to a day. */
export function resized(minutes: number, longer: boolean): number {
  const line = longer ? Math.floor(minutes / STEP_MINUTES) + 1 : Math.ceil(minutes / STEP_MINUTES) - 1;
  return Math.max(STEP_MINUTES, Math.min(line * STEP_MINUTES, LONGEST));
}

export type Arrow = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/**
 * Where an arrow takes a task being moved. A task without a time first gets one:
 * `soon` when it is given, otherwise the start of a working day.
 */
export function moved(place: Place, arrow: Arrow, soon: number | null = null): Place {
  if (arrow === "ArrowLeft" || arrow === "ArrowRight") {
    return { ...place, day: addDays(place.day, arrow === "ArrowLeft" ? -1 : 1) };
  }
  if (place.start === null) return { ...place, start: Math.min(soon ?? FIRST_TIME, DAY_MINUTES - STEP_MINUTES) };
  const down = arrow === "ArrowDown";
  // A time off the grid snaps to the next line in the direction of travel.
  const line = down ? Math.floor(place.start / STEP_MINUTES) + 1 : Math.ceil(place.start / STEP_MINUTES) - 1;
  return { ...place, start: Math.max(0, Math.min(line * STEP_MINUTES, DAY_MINUTES - STEP_MINUTES)) };
}

export function nextQuarter(now: number): number {
  return Math.ceil((now + 1) / STEP_MINUTES) * STEP_MINUTES;
}

/** The item to select when a range appears: what is next today, else the first open task. */
export function firstChoice(items: readonly Item[], today: string, now: number): string | null {
  const open = items.filter((item) => item.kind === "task" && !item.task.completed);
  const ahead = open.find((item) => item.day === today && item.end !== null && item.end > now);
  return (ahead ?? open.find((item) => item.day === today && !spanOf(item)) ?? open.find((item) => item.day === today) ?? open[0] ?? items[0])?.key ?? null;
}
