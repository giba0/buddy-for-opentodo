import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { instantText } from "./timeFormat";

type Event = { at: number | null; text: string; lines: string[] };
type Activity = { events: Event[]; more: boolean };

function when(ms: number | null): string {
  if (ms === null) return "";
  const day = new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day}, ${instantText(ms)}`;
}

/** What people did on a task, comments included, or in a project: read from the server only when asked for. */
export function ActivityList({ scope, id, always = false }: { scope: "task" | "project"; id: string; always?: boolean }) {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [open, setOpen] = useState(always);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");

  const read = useCallback(async () => {
    setState("loading");
    try {
      setActivity(await invoke<Activity>(scope === "task" ? "task_activity" : "project_activity", scope === "task" ? { taskId: id } : { projectId: id }));
      setState("idle");
    } catch {
      setState("failed");
    }
  }, [id, scope]);

  useEffect(() => {
    if (always) void read();
  }, [always, read]);

  const toggle = () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (!activity) void read();
  };

  return (
    <section className="task-history" aria-label="Activity">
      {!always && (
        <button type="button" className="history-toggle" aria-expanded={open} onClick={toggle}>
          <span aria-hidden="true">{open ? "▾" : "▸"}</span> Activity
        </button>
      )}
      {open && state === "loading" && <p className="history-note" role="status">Loading…</p>}
      {open && state === "failed" && (
        <p className="history-note" role="status">
          Could not read the activity. <button type="button" className="history-retry" onClick={() => void read()}>Try again</button>
        </p>
      )}
      {open && activity && (
        activity.events.length === 0 ? (
          <p className="history-note">Nothing has happened yet.</p>
        ) : (
          <ol className="history-list">
            {activity.events.map((event, index) => (
              <li key={`${event.at}:${index}`}>
                <div className="history-head">
                  <strong>{event.text}</strong>
                  <small>{when(event.at)}</small>
                </div>
                {event.lines.map((line, row) => <p key={row}>{line}</p>)}
              </li>
            ))}
          </ol>
        )
      )}
      {open && activity?.more && <p className="history-note">Older activity is in OpenTodo.</p>}
    </section>
  );
}
