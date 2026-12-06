import type { ReactNode } from "react";
import {
  cellItems, dayLabel, meetingMinutes, plannedMinutes, pressure, spanOf, spanRows, type Item,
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
        {days.map((day, index) => {
          const all = items.filter((item) => item.day === day);
          const incoming = ghostDay === day;
          const room = incoming ? ROOM - 1 : ROOM;
          // Pieces of a bar keep one row across the week, with a gap where a day has none.
          const start = index - (index % 7);
          const { rows, count } = spanRows(items, days.slice(start, start + 7));
          const chosen = selected === null ? undefined : rows.get(selected);
          const lanes = Array.from({ length: Math.min(count, room - 1) }, (_, row) => {
            const wanted = chosen !== undefined && chosen >= room - 1 && row === room - 2 ? chosen : row;
            return all.find((item) => spanOf(item) && rows.get(item.key) === wanted);
          });
          while (lanes.length > 0 && !lanes[lanes.length - 1]) lanes.pop();
          const others = all.filter((item) => !spanOf(item));
          const unshown = all.length - others.length - lanes.filter(Boolean).length;
          const space = room - lanes.length;
          // Hidden bars share the "+N more" line.
          const fitted = cellItems(others, selected, unshown > 0 && others.length >= space ? space - 1 : space);
          const shown = fitted.shown;
          const more = fitted.more + unshown;
          const planned = day >= today ? plannedMinutes(all) : 0;
          return (
            <div
              key={day}
              className="cal-cell"
              data-plan-day={day}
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
              {lanes.map((item, row) => (item ? render(item) : <i key={`gap-${row}`} className="cal-gap" />))}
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
