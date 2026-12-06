import { Fragment, type ReactNode } from "react";
import { addDays, agendaPart, dayLabel, meetingMinutes, plannedMinutes, type Item } from "./calendarModel";
import { minutesText } from "./plannerModel";
import { clockText } from "./timeFormat";

/** A week as a list: each day's whole-day items, then its times, then the rest. */
export function CalendarAgenda({ days, today, now, items, render, chip, onDay }: {
  days: readonly string[];
  today: string;
  /** Minutes after midnight. */
  now: number;
  items: readonly Item[];
  render: (item: Item) => ReactNode;
  chip: (item: Item) => ReactNode;
  onDay: (day: string) => void;
}) {
  const line = <div className="cal-agenda-now" aria-label={`Now, ${clockText(now)}`}><span>{clockText(now)}</span></div>;
  return (
    <>
      {days.map((day) => {
        const own = items.filter((item) => item.day === day);
        const top = own.filter((item) => agendaPart(item) === "top");
        const rest = own.filter((item) => agendaPart(item) !== "top");
        // The line stands before the first time still to come.
        const ahead = rest.findIndex((item) => item.start === null || item.start > now);
        const at = day !== today || !rest.some((item) => item.start !== null) ? -1 : ahead < 0 ? rest.length : ahead;
        const tasks = plannedMinutes(own);
        const meetings = meetingMinutes(own);
        const long = dayLabel(day, { weekday: "long", month: "short", day: "numeric" });
        return (
          <section key={day} className="cal-agenda-day" aria-label={long}>
            <h2>
              <button type="button" tabIndex={-1} title="Open the day" onClick={() => onDay(day)}>
                {day === today ? `Today · ${long}` : day === addDays(today, 1) ? `Tomorrow · ${long}` : long}
              </button>
              <small>{[tasks > 0 ? `${minutesText(tasks)} tasks` : null, meetings > 0 ? `${minutesText(meetings)} meetings` : null].filter(Boolean).join(" · ")}</small>
            </h2>
            {top.length > 0 && <div className="cal-agenda-top">{top.map(chip)}</div>}
            {rest.map((item, index) => (
              <Fragment key={item.key}>
                {index === at && line}
                {render(item)}
              </Fragment>
            ))}
            {at === rest.length && line}
            {own.length === 0 && <p>Nothing planned</p>}
          </section>
        );
      })}
    </>
  );
}
