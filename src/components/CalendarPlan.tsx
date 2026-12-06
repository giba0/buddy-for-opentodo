import type { ReactNode } from "react";
import { cellItems, dayLabel, dayLoad, type Item } from "./calendarModel";
import { minutesText, type PlanRow } from "./plannerModel";
import type { InboxDrag } from "./useInboxDrag";

/** Items a day holds, by the number of rows of days, before "+N more". */
const ROOM: Record<number, number> = { 1: 12, 2: 6, 3: 4 };
/** Days shown beside the Inbox. */
export const PLANNING_DAYS = 8;

type Incoming = { day: string; minutes: number; card: ReactNode };

/** The coming days as columns, each with a bar of planned time against a day. */
export function CalendarPlan({ days, perRow, today, items, selected, dayMinutes, incoming, dropDay, render, onDay }: {
  days: readonly string[];
  perRow: number;
  today: string;
  /** In reading order. */
  items: readonly Item[];
  selected: string | null;
  dayMinutes: number;
  /** The task a move or planning in progress would put on a day. */
  incoming: Incoming | null;
  /** The day an Inbox task being dragged would land on. */
  dropDay?: string | null;
  render: (item: Item) => ReactNode;
  onDay: (day: string) => void;
}) {
  const columns = Math.min(days.length, perRow);
  const rows = Math.ceil(days.length / columns);
  return (
    <div className="cal-plan" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {days.map((day) => {
        const all = items.filter((item) => item.day === day);
        const arriving = incoming?.day === day ? incoming : null;
        const load = dayLoad(all);
        const total = load.total + (arriving?.minutes ?? 0);
        const over = total > dayMinutes;
        const share = (minutes: number) => `${(100 * minutes) / Math.max(dayMinutes, total)}%`;
        const { shown, more } = cellItems(all, selected, (ROOM[rows] ?? 4) - (arriving ? 1 : 0));
        const detail = [
          [load.tasks + (arriving?.minutes ?? 0), "tasks"], [load.meetings, "meetings"], [load.repeats, "repeating"],
        ].filter(([minutes]) => (minutes as number) > 0).map(([minutes, name]) => `${minutesText(minutes as number)} ${name}`).join(", ");
        return (
          <div key={day} className="cal-plan-day" data-plan-day={day} data-today={day === today || undefined} data-past={day < today || undefined} data-drop={dropDay === day || undefined}>
            <button type="button" tabIndex={-1} className="cal-plan-head" onClick={() => onDay(day)}>
              {dayLabel(day, { weekday: "short" })}
              <b>{Number(day.slice(8))}</b>
              {total > 0 && <small data-over={over || undefined}>{minutesText(total)} / {minutesText(dayMinutes)}</small>}
            </button>
            <div className="cal-bar" data-over={over || undefined} role="img" aria-label={detail || "Nothing planned"} title={detail || undefined}>
              <i className="tasks" style={{ width: share(load.tasks + (arriving?.minutes ?? 0)) }} />
              <i className="meetings" style={{ width: share(load.meetings) }} />
              <i className="repeats" style={{ width: share(load.repeats) }} />
            </div>
            {shown.map(render)}
            {arriving?.card}
            {more > 0 && <button type="button" className="cal-more" onClick={() => onDay(day)}>+{more} more</button>}
          </div>
        );
      })}
    </div>
  );
}

/** Inbox tasks without a do date, to be put on a day from the keyboard. */
export function PlanningList({ rows, selected, drag, handlers, onSelect }: {
  rows: readonly PlanRow[];
  selected: string | null;
  drag: InboxDrag | null;
  /** Pointer handlers that let a row be dragged onto a day. */
  handlers: (id: string) => object;
  onSelect: (id: string) => void;
}) {
  return (
    <aside className="cal-inbox">
      <h2>Inbox · {rows.length}</h2>
      <div>
        {rows.map((row) => (
          <button
            type="button"
            key={row.id}
            id={`inbox-${row.id}`}
            tabIndex={-1}
            aria-pressed={row.id === selected}
            data-dragging={drag?.id === row.id || undefined}
            {...handlers(row.id)}
            onClick={() => onSelect(row.id)}
          >
            {row.title}
            <small>{[row.estimate ? minutesText(row.estimate) : "No estimate", row.priority < 4 ? `P${row.priority}` : null].filter(Boolean).join(" · ")}</small>
          </button>
        ))}
        {rows.length === 0 && <p>Nothing waits for a date.</p>}
      </div>
    </aside>
  );
}
