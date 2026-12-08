import { useEffect, useState, type ReactNode } from "react";
import { addMonths, dayLabel } from "./calendarModel";
import { readFirstDay } from "./calendarSettings";
import { monthWeeks } from "./notesModel";

type Props = {
  today: string;
  /** The day whose note is shown or asked for. */
  chosen: string | null;
  /** Days that have a note. */
  written: ReadonlySet<string>;
  onChoose: (day: string) => void;
  children?: ReactNode;
};

export function DailyCalendar({ today, chosen, written, onChoose, children }: Props) {
  const [month, setMonth] = useState(chosen ?? today);
  useEffect(() => {
    if (chosen) setMonth(chosen);
  }, [chosen]);
  const weeks = monthWeeks(month, readFirstDay());

  return (
    <aside className="daily-calendar" aria-label="Daily notes">
      <header>
        <button type="button" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <strong>{dayLabel(month, { month: "long", year: "numeric" })}</strong>
        <button type="button" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>›</button>
      </header>
      <div className="daily-grid">
        <span>W</span>
        {weeks[0]!.days.map((day) => <span key={day}>{dayLabel(day, { weekday: "narrow" })}</span>)}
        {weeks.map((row) => [
          <span key={`w${row.days[0]}`}>{row.week}</span>,
          ...row.days.map((day) => (
            <button
              type="button"
              key={day}
              aria-label={`${dayLabel(day, { weekday: "long", month: "long", day: "numeric" })}${written.has(day) ? ", has a note" : ""}`}
              aria-current={day === today ? "date" : undefined}
              aria-pressed={day === chosen}
              data-written={written.has(day) || undefined}
              data-outside={day.slice(0, 7) !== month.slice(0, 7) || undefined}
              onClick={() => onChoose(day)}
            >
              {Number(day.slice(8))}
            </button>
          )),
        ])}
      </div>
      <button type="button" className="daily-today" onClick={() => onChoose(today)}>Today's note (t)</button>
      {children}
    </aside>
  );
}
