/** Calendar preferences of this computer; the web app keeps its own per device. */
import { DEFAULT_PLAN_DAYS, PLAN_SPANS } from "./calendarModel";

export type FirstDay = 0 | 1;

const WEEK_KEY = "buddy.weekStart";
const HOURS_KEY = "buddy.dayHours";
export const DEFAULT_DAY_HOURS = 8;
export const DAY_HOURS = [4, 5, 6, 7, 8, 9, 10, 12];

/** 0 for Sunday, 1 for Monday. */
export function readFirstDay(): FirstDay {
  return localStorage.getItem(WEEK_KEY) === "0" ? 0 : 1;
}

export function writeFirstDay(day: FirstDay): void {
  localStorage.setItem(WEEK_KEY, String(day));
}

export function readDayHours(): number {
  const saved = Number(localStorage.getItem(HOURS_KEY));
  return DAY_HOURS.includes(saved) ? saved : DEFAULT_DAY_HOURS;
}

export function writeDayHours(hours: number): void {
  localStorage.setItem(HOURS_KEY, String(hours));
}

export type ColourBy = "project" | "label" | "priority";

/** What the view menu of the calendar holds. */
export type ViewChoices = { completed: boolean; repeats: boolean; deadlines: boolean; colourBy: ColourBy; planDays: number };

const VIEW_KEY = "buddy.calendarShows";
const COLOURS: readonly ColourBy[] = ["project", "label", "priority"];

export function readViewChoices(): ViewChoices {
  let saved: Partial<ViewChoices> = {};
  try {
    saved = (JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") ?? {}) as Partial<ViewChoices>;
  } catch {
    // An unreadable choice falls back to showing everything.
  }
  return {
    completed: saved.completed !== false,
    repeats: saved.repeats !== false,
    deadlines: saved.deadlines !== false,
    colourBy: COLOURS.find((item) => item === saved.colourBy) ?? "project",
    planDays: PLAN_SPANS.find((days) => days === saved.planDays) ?? DEFAULT_PLAN_DAYS,
  };
}

export function writeViewChoices(choices: ViewChoices): void {
  localStorage.setItem(VIEW_KEY, JSON.stringify(choices));
}
