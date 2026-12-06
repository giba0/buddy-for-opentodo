// How times of day are shown. The OpenTodo account's time format
// (`time_format` of GET /api/v1/me) is read by the native side with the tray's
// refresh and kept there; a window asks for it when it is shown
// (timeFormatSync.ts). Stored and sent times stay "HH:MM" whatever this says.

/** "12h", "24h", or "system": follow the locale, also before the account's choice is known. */
export type TimeFormat = "12h" | "24h" | "system";

const DAY = 24 * 60;
let current: TimeFormat = "system";
const listeners = new Set<() => void>();

export function timeFormat(): TimeFormat {
  return current;
}

export function setTimeFormat(next: TimeFormat): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function onTimeFormat(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether times show on a 24-hour clock: the account's choice, else the locale's. */
export function uses24Hours(locale?: string): boolean {
  if (current !== "system") return current === "24h";
  const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
  return cycle === "h23" || cycle === "h24";
}

/** A time of day from minutes after midnight: "09:05" or "9:05 AM". The end of the day (1440) is "24:00" on a 24-hour clock. */
export function clockText(minutes: number, locale?: string): string {
  const h24 = uses24Hours(locale);
  if (minutes === DAY && h24) return "24:00";
  const wrapped = ((Math.round(minutes) % DAY) + DAY) % DAY;
  const at = new Date(2000, 0, 1, Math.floor(wrapped / 60), wrapped % 60);
  return at.toLocaleTimeString(locale, h24
    ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
    : { hour: "numeric", minute: "2-digit", hour12: true });
}

/** An hour mark for a time grid: "13:00" or "1 PM". */
export function hourText(hour: number, locale?: string): string {
  if (uses24Hours(locale)) return clockText(hour * 60, locale);
  return new Date(2000, 0, 1, hour % 24).toLocaleTimeString(locale, { hour: "numeric", hour12: true });
}

/** A stored "HH:MM" time for display; anything else is returned as it is. */
export function timeText(hhmm: string, locale?: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  return match ? clockText(Number(match[1]) * 60 + Number(match[2]), locale) : hhmm;
}

/** The local time of an instant for display. */
export function instantText(ms: number, locale?: string): string {
  const at = new Date(ms);
  return clockText(at.getHours() * 60 + at.getMinutes(), locale);
}

/** A due "YYYY-MM-DD HH:MM" with its time for display; a date alone is unchanged. */
export function dueTimeText(due: string, locale?: string): string {
  const [date, time] = due.split(" ");
  return time ? `${date} ${timeText(time, locale)}` : due;
}
