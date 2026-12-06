import { minuteAt, type Drop } from "./dragModel";

/**
 * The day under a pointer, and the quarter hour when it is over an hourly column: an element with
 * `data-plan-day` is a day, and one that also holds `data-plan-grid` has hours. `lift` is how far
 * above the pointer the top of the dragged block sits, in pixels.
 */
export function placeAt(x: number, y: number, hour: number, lift = 0): Drop | null {
  const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-plan-day]");
  const day = target?.dataset.planDay;
  if (!target || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  if (target.dataset.planGrid === undefined) return { day, start: null };
  return { day, start: minuteAt(y - lift - target.getBoundingClientRect().top, hour) };
}

/** Scrolls a box a little when the pointer is near its top or bottom edge, so a drag can reach further. */
export function edgeScroll(box: HTMLElement | null, y: number, margin = 28, step = 14) {
  if (!box) return;
  const { top, bottom } = box.getBoundingClientRect();
  if (y < top + margin) box.scrollTop -= step;
  else if (y > bottom - margin) box.scrollTop += step;
}

/**
 * The day of the Week lane under a horizontal position. The bars of tasks over several days sit above
 * the lane, outside any day, so a drag that is over a bar reads its day from the lane's columns.
 */
export function laneDayAt(x: number): string | null {
  for (const cell of document.querySelectorAll<HTMLElement>(".cal-lane [data-plan-day]")) {
    const { left, right } = cell.getBoundingClientRect();
    const day = cell.dataset.planDay ?? "";
    if (x >= left && x < right && /^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  }
  return null;
}
