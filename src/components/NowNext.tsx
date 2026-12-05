import { useEffect, useState } from "react";
import { clock, nowOrNext, type CalendarEvent, type CalendarTask } from "./calendarModel";

export type Schedule = { tasks: CalendarTask[]; events: CalendarEvent[] };

const minutesNow = () => {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
};

/** At the foot of the sidebar: what is under way today, or what comes next. */
export function NowNext({ schedule, hidden, onOpen }: { schedule: Schedule; hidden: ReadonlySet<string>; onOpen: () => void }) {
  const [now, setNow] = useState(minutesNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(minutesNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const found = nowOrNext(schedule.tasks, schedule.events, hidden, now);
  if (!found) return null;
  const when = found.when === "now" ? `until ${found.end >= 1440 ? "24:00" : clock(found.end)}` : `at ${clock(found.start)}`;
  return (
    <button type="button" className="side-now" title="Open the Agenda (g ⇧A)" onClick={onOpen}>
      <small>{found.when === "now" ? `Now · ${clock(now)}` : "Next"}</small>
      <span><b>{found.title}</b> {when}</span>
    </button>
  );
}
