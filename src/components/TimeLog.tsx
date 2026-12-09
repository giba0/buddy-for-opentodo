import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { instantText } from "./timeFormat";

type Entry = { id: string; startedAt: number; endedAt: number | null; note: string | null };
type Log = { entries: Entry[]; minutes: number };

/** "1 h 20 min". */
function span(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** The value of a `datetime-local` input for a moment. */
function field(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A `datetime-local` value as Unix milliseconds, to the minute; NaN when empty. */
function moment(value: string): number {
  return Math.floor(new Date(value).getTime() / 60_000) * 60_000;
}

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

type Props = { taskId: string; onProblem: (message: string) => void };

/** The time spent on a task: read when opened, with entries corrected or removed. */
export function TimeLog({ taskId, onProblem }: Props) {
  const [log, setLog] = useState<Log | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [removed, setRemoved] = useState<Entry | null>(null);

  const load = async () => {
    try {
      setLog(await invoke<Log>("time_entries", { taskId }));
    } catch (reason) {
      onProblem(typeof reason === "string" ? reason : "Could not read the time entries.");
    }
  };

  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (!log) await load();
  };

  const run = async (work: () => Promise<void>, fallback: string): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      await load();
      return true;
    } catch (reason) {
      onProblem(typeof reason === "string" ? reason : fallback);
      await load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const start = (entry: Entry) => {
    setEditing(entry.id);
    setFrom(field(entry.startedAt));
    setTo(field(entry.endedAt ?? entry.startedAt));
    setNote(entry.note ?? "");
  };

  const startedAt = moment(from);
  const endedAt = moment(to);
  const valid = Number.isFinite(startedAt) && Number.isFinite(endedAt) && endedAt > startedAt;

  const save = async (entry: Entry) => {
    if (!valid) return;
    const saved = await run(async () => {
      await invoke("edit_time_entry", { taskId, entryId: entry.id, startedAt, endedAt, note: note.trim() || null });
    }, "Could not change the time entry.");
    if (saved) setEditing(null);
  };

  const remove = async (entry: Entry) => {
    if (entry.endedAt === null) return;
    const done = await run(async () => {
      await invoke("delete_time_entry", { taskId, entryId: entry.id });
    }, "Could not delete the time entry.");
    if (done) setRemoved(entry);
  };

  const undo = async (entry: Entry) => {
    setRemoved(null);
    await run(async () => {
      await invoke("restore_time_entry", { taskId, startedAt: entry.startedAt, endedAt: entry.endedAt, note: entry.note });
    }, "Could not bring the time entry back.");
  };

  return (
    <section className="task-time" aria-label="Time spent">
      <button type="button" className="time-toggle" aria-expanded={open} onClick={() => void toggle()}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> Time spent{log && log.minutes > 0 ? ` · ${span(log.minutes)}` : ""}
      </button>
      {open && log && log.entries.length === 0 && <p className="time-note">No time recorded.</p>}
      {open && log && log.entries.map((entry) => (
        <div className="time-row" key={entry.id}>
          {editing === entry.id ? (
            <>
              <label>Start<input type="datetime-local" className="picker-input" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
              <label>End<input type="datetime-local" className="picker-input" value={to} onChange={(event) => setTo(event.target.value)} /></label>
              <label>Note<input type="text" className="picker-input" value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} /></label>
              <div className="comment-actions">
                <button type="button" disabled={busy || !valid} onClick={() => void save(entry)}>Save</button>
                <button type="button" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <div className="time-line">
                <strong>{day(entry.startedAt)}</strong>
                <span>{instantText(entry.startedAt)}{entry.endedAt === null ? " – running" : `–${instantText(entry.endedAt)}`}</span>
                {entry.endedAt !== null && <small>{span(Math.max(0, Math.round((entry.endedAt - entry.startedAt) / 60_000)))}</small>}
              </div>
              {entry.note && <p className="comment-body">{entry.note}</p>}
              {entry.endedAt !== null && (
                <div className="comment-actions">
                  <button type="button" disabled={busy} onClick={() => start(entry)}>Edit</button>
                  <button type="button" disabled={busy} onClick={() => void remove(entry)}>Delete</button>
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {open && removed && (
        <p className="reminder-undo" role="status">
          Time entry deleted.
          <button type="button" onClick={() => void undo(removed)}>Undo</button>
        </p>
      )}
    </section>
  );
}
