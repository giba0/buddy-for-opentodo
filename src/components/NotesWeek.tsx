import { readHidden } from "./Calendar";
import { dayLabel, itemsFor, rangeFor, title, visibleItems, type CalendarData, type Item } from "./calendarModel";
import { readFirstDay, readViewChoices } from "./calendarSettings";
import type { PlanRow } from "./plannerModel";
import { clockText } from "./timeFormat";

export type WeekActions = {
  /** What the Planner last read for a range of days. */
  data: CalendarData | null;
  busy: ReadonlySet<string>;
  onAdd: (day: string) => void;
  onComplete: (row: PlanRow) => void;
  onOpenTask: (id: string) => void;
  onShow: (mode: "day" | "week", day: string) => void;
};

/** The week of the chosen day: its tasks and events. */
export function NotesWeek({ day, today, week }: { day: string; today: string; week: WeekActions }) {
  const range = rangeFor("week", day, readFirstDay());
  const data = week.data?.from === range.from && week.data.to === range.to ? week.data : null;
  const items = data ? visibleItems(itemsFor(data, range.days, readHidden()), readViewChoices()) : [];
  const short = (date: string) => dayLabel(date, { month: "short", day: "numeric" });

  const line = (item: Item) => {
    const time = item.start === null ? "" : clockText(item.start);
    if (item.kind === "event") {
      return <li key={item.key} data-kind="event"><span aria-hidden="true">•</span><span>{title(item)}</span><small>{time}</small></li>;
    }
    const { task, kind } = item;
    return (
      <li key={item.key} data-kind={kind} data-done={task.completed || undefined}>
        {kind === "task"
          ? <input type="checkbox" aria-label={`Complete ${task.title}`} checked={task.completed} disabled={week.busy.has(task.id)} onChange={() => week.onComplete(task)} />
          : <span aria-label={kind === "repeat" ? "Repeats" : "Deadline"}>{kind === "repeat" ? "↻" : "⚑"}</span>}
        <button type="button" onClick={() => week.onOpenTask(task.id)}>{task.title}</button>
        <small>{time}</small>
      </li>
    );
  };

  return (
    <section className="notes-week" aria-label="Week">
      <header>
        <strong>{short(range.from)} – {short(range.to)}</strong>
        <button type="button" onClick={() => week.onShow("day", day)}>Day →</button>
        <button type="button" onClick={() => week.onShow("week", day)}>Week →</button>
      </header>
      <button type="button" className="notes-week-add" onClick={() => week.onAdd(day)}>
        Add a task for {dayLabel(day, { weekday: "short" })} {Number(day.slice(8))}…
      </button>
      {range.days.map((date) => {
        const own = items.filter((item) => item.day === date);
        return (
          <div key={date}>
            <h3 aria-current={date === day ? "true" : undefined}>
              {Number(date.slice(8))} {dayLabel(date, { weekday: "short" })}
              {date === today && <em>Today</em>}
            </h3>
            {own.length > 0 && <ul>{own.map(line)}</ul>}
          </div>
        );
      })}
      {!data && <p>Loading…</p>}
    </section>
  );
}
