import type { ReactNode } from "react";
import {
  cellItems, dayLabel, meetingMinutes, plannedMinutes, pressure, type Item,
} from "./calendarModel";
import { minutesText } from "./plannerModel";

/** Items a cell holds before the rest fold into "+N more". */
const ROOM = 3;

/** Whole weeks of a month, a day in each cell. */
export function CalendarMonth({ days, month, today, items, selected, dayMinutes, ghostDay, ghost, render, onDay }: {
  days: readonly string[];
  /** The shown month, as "2026-12". */
  month: string;
  today: string;
  /** In reading order. */
  items: readonly Item[];
  selected: string | null;
  dayMinutes: number;
  /** The day a move in progress would put its task on. */
  ghostDay: string | null;
  ghost: ReactNode;
  render: (item: Item) => ReactNode;
  onDay: (day: string) => void;
}) {
  return (
    <div className="cal-month">
      <div className="cal-month-names">
        {days.slice(0, 7).map((day) => <span key={day}>{dayLabel(day, { weekday: "short" })}</span>)}
      </div>
      <div className="cal-month-days" style={{ gridTemplateRows: `repeat(${days.length / 7}, minmax(0, 1fr))` }}>
        {days.map((day) => {
          const all = items.filter((item) => item.day === day);
          const incoming = ghostDay === day;
          const { shown, more } = cellItems(all, selected, incoming ? ROOM - 1 : ROOM);
          const planned = day >= today ? plannedMinutes(all) : 0;
          return (
            <div
              key={day}
              className="cal-cell"
              data-today={day === today || undefined}
              data-past={day < today || undefined}
              data-outside={!day.startsWith(month) || undefined}
            >
              <div className="cal-cell-head">
                <button type="button" tabIndex={-1} aria-label={dayLabel(day, { weekday: "long", month: "long", day: "numeric" })} onClick={() => onDay(day)}>
                  {Number(day.slice(8))}
                </button>
                {planned > 0 && (
                  <small data-pressure={pressure(planned, meetingMinutes(all), dayMinutes)}>
                    {minutesText(planned)} / {minutesText(dayMinutes)}
                  </small>
                )}
              </div>
              {shown.map(render)}
              {incoming && ghost}
              {more > 0 && <button type="button" className="cal-more" onClick={() => onDay(day)}>+{more} more</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
