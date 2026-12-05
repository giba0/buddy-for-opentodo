import type { CSSProperties } from "react";
import {
  dayLabel, meetingMinutes, monthDays, plannedMinutes, pressure, title, type Item,
} from "./calendarModel";
import type { FirstDay } from "./calendarSettings";
import { minutesText } from "./plannerModel";

/** Bars a day holds before "+N". */
const ROOM = 3;
const NAMED = 6;

const count = (amount: number, name: string) => `${amount} ${name}${amount === 1 ? "" : "s"}`;

/** "7h 45m planned · 1 event", with the tasks counted when none has an estimate. */
export function daySummary(all: readonly Item[]): string {
  const items = all.filter((item) => item.kind !== "deadline");
  const planned = plannedMinutes(items);
  const events = items.filter((item) => item.kind === "event").length;
  const tasks = items.length - events;
  const deadlines = all.length - items.length;
  return [
    planned > 0 ? `${minutesText(planned)} planned` : null,
    planned === 0 && tasks > 0 ? count(tasks, "task") : null,
    events > 0 ? count(events, "event") : null,
    deadlines > 0 ? count(deadlines, "deadline") : null,
  ].filter(Boolean).join(" · ") || "nothing planned";
}

/** Three months side by side, to be read: choosing a day opens it. */
export function CalendarQuarter({ months, today, chosen, firstDay, items, dayMinutes, color, onDay, onMonth }: {
  /** As "2026-10". */
  months: readonly string[];
  today: string;
  chosen: string;
  firstDay: FirstDay;
  /** In reading order. */
  items: readonly Item[];
  dayMinutes: number;
  color: (item: Item) => string;
  onDay: (day: string) => void;
  onMonth: (day: string) => void;
}) {
  const byDay = new Map<string, Item[]>();
  for (const item of items) {
    const found = byDay.get(item.day);
    if (found) found.push(item);
    else byDay.set(item.day, [item]);
  }
  return (
    <div className="cal-quarter">
      {months.map((month) => {
        const { blank, days } = monthDays(month, firstDay);
        const cells = Math.ceil((blank + days.length) / 7) * 7;
        const name = dayLabel(`${month}-01`, { month: "long" });
        return (
          <section key={month} aria-label={name}>
            <button type="button" tabIndex={-1} className="cal-quarter-name" title="Open in Month" onClick={() => onMonth(`${month}-01`)}>{name}</button>
            <div className="cal-quarter-weekdays" aria-hidden="true">
              {Array.from({ length: 7 }, (_, index) => (
                // 2026-11-01 was a Sunday.
                <span key={index}>{dayLabel(`2026-11-0${1 + firstDay + index}`, { weekday: "short" }).slice(0, 2)}</span>
              ))}
            </div>
            <div className="cal-quarter-days" style={{ gridTemplateRows: `repeat(${cells / 7}, minmax(0, 1fr))` }}>
              {Array.from({ length: blank }, (_, index) => <span key={`before-${index}`} />)}
              {days.map((day) => {
                const all = byDay.get(day) ?? [];
                const bars = all.filter((item) => item.kind === "task" || item.kind === "repeat");
                const events = all.some((item) => item.kind === "event");
                const room = bars.length > ROOM ? ROOM : bars.length;
                const strain = day >= today ? pressure(plannedMinutes(all), meetingMinutes(all), dayMinutes) : undefined;
                const label = `${dayLabel(day, { weekday: "long", month: "long", day: "numeric" })}: ${daySummary(all)}${strain === "over" ? ", over the day" : strain === "tight" ? ", over the day with meetings" : ""}`;
                const named = all.slice(0, NAMED).map(title);
                if (all.length > NAMED) named.push(`+${all.length - NAMED} more`);
                return (
                  <button
                    type="button"
                    tabIndex={-1}
                    key={day}
                    className="cal-quarter-day"
                    data-today={day === today || undefined}
                    data-past={day < today || undefined}
                    data-chosen={day === chosen || undefined}
                    aria-current={day === chosen ? "date" : undefined}
                    aria-label={label}
                    title={named.join("\n") || undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onDay(day)}
                  >
                    <b>{Number(day.slice(8))}</b>
                    {strain ? <i className="dot" data-pressure={strain} /> : events && <i className="ring" />}
                    {strain && events && <i className="ring second" />}
                    {bars.slice(0, room).map((item) => (
                      <i
                        key={item.key}
                        className={item.kind === "repeat" ? "bar repeat" : item.kind === "task" && item.task.completed ? "bar done" : "bar"}
                        style={{ "--c": color(item) } as CSSProperties}
                      />
                    ))}
                    {bars.length > room && <small>+{bars.length - room}</small>}
                  </button>
                );
              })}
              {Array.from({ length: cells - blank - days.length }, (_, index) => <span key={`after-${index}`} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
