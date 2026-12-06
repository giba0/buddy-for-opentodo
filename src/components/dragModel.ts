/** Pixels the pointer must travel before a press becomes a drag; less is a click. */
export const DRAG_THRESHOLD = 4;

export type Point = { x: number; y: number };

/** Where a drop would put a task: a day, and a minute of it, or null for any time. */
export type Drop = { day: string; start: number | null };

const DAY_MINUTES = 24 * 60;

/** The quarter hour under a pointer `offset` pixels below the top of a day, `hour` pixels tall per hour. */
export function minuteAt(offset: number, hour: number, step = 15): number {
  const minutes = Math.floor(((offset / hour) * 60) / step) * step;
  return Math.max(0, Math.min(DAY_MINUTES - step, minutes));
}

/** Whether the pointer has left the press far enough to count as a drag. */
export function pulled(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;
}

/** The day a drop would give a task, or null: past days and anything that is not a day refuse it, as the keyboard does. */
export function dropDay(day: string | null | undefined, today: string): string | null {
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today ? day : null;
}
