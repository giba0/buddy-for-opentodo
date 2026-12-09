import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CaptureSuggestion } from "./captureSuggestions";
import { Choices } from "./QuickToolbar";
import { instantText, timeText } from "./timeFormat";
import { useDismiss } from "./useDismiss";

type Reminder = { id: string; kind: string; offsetMinutes: number | null; fireAt: number | null; editable: boolean };

const BELL = "M10 3.500a4.500 4.500 0 0 0-4.500 4.500v2.500L4 13h12l-1.500-2.500V8A4.500 4.500 0 0 0 10 3.500ZM8.500 15.500a1.500 1.500 0 0 0 3 0";
const CLOSE = "m5.5 5.5 9 9m0-9-9 9";

const RELATIVE = [0, -10, -30, -60, -1440];
const DEADLINE = [0, -1440, -2880];

/** "30 minutes before", "1 day before". */
function before(minutes: number): string {
  const amount = -minutes;
  const unit = (count: number, name: string) => `${count} ${name}${count === 1 ? "" : "s"}`;
  if (amount % 1440 === 0) return `${unit(amount / 1440, "day")} before`;
  if (amount < 60) return `${unit(amount, "minute")} before`;
  if (amount % 60 === 0) return `${unit(amount / 60, "hour")} before`;
  return `${Math.floor(amount / 60)} h ${amount % 60} min before`;
}

function describe(reminder: Reminder): string {
  const offset = reminder.offsetMinutes ?? 0;
  if (reminder.kind === "relative") return offset === 0 ? "At the due time" : before(offset);
  if (reminder.kind === "deadline") return offset === 0 ? `On the deadline day, ${timeText("09:00")}` : `${before(offset)} the deadline`;
  if (reminder.kind === "arrive") return "When you arrive somewhere";
  if (reminder.kind === "leave") return "When you leave somewhere";
  return "At a chosen time";
}

/** When it fires, for display. */
function firing(reminder: Reminder): string {
  if (reminder.fireAt === null) return reminder.editable ? "Needs a date" : "On your phone";
  const day = new Date(reminder.fireAt).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${day}, ${instantText(reminder.fireAt)}`;
}

const item = (id: string, label: string): CaptureSuggestion => ({ id, label, token: "", color: null });

type Props = {
  taskId: string;
  /** What the task has, which decides the reminders that can follow it. */
  due: string | null;
  deadline: string | null;
  onProblem: (message: string) => void;
};

/** The reminders of a task, with a menu to add or change one. */
export function ReminderList({ taskId, due, deadline, onProblem }: Props) {
  const [listed, setListed] = useState<Reminder[] | null>(null);
  /** The menu is open to add, or to change the reminder it holds. */
  const [menu, setMenu] = useState<{ change: Reminder | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<Reminder | null>(null);
  const [chosen, setChosen] = useState("");
  const close = () => setMenu(null);
  const root = useDismiss<HTMLDivElement>(menu !== null, close);
  const menuRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setListed(await invoke<Reminder[]>("task_reminders", { taskId }));
    } catch {
      setListed([]);
    }
  }, [taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The menu opens below the list, which may be past the edge of the card.
  useEffect(() => {
    if (menu) menuRef.current?.scrollIntoView({ block: "nearest" });
  }, [menu]);

  useEffect(() => {
    if (!removed) return;
    const timer = window.setTimeout(() => setRemoved(null), 8000);
    return () => window.clearTimeout(timer);
  }, [removed]);

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try {
      await work();
    } catch (reason) {
      onProblem(typeof reason === "string" ? reason : fallback);
    } finally {
      await load();
      setBusy(false);
    }
  };

  const write = (kind: string, offsetMinutes: number | null, fireAt: number | null) => {
    const change = menu?.change;
    close();
    void run(async () => {
      if (change) await invoke("change_reminder", { taskId, reminderId: change.id, offsetMinutes, fireAt });
      else await invoke("add_reminder", { taskId, kind, offsetMinutes, fireAt, idempotencyKey: crypto.randomUUID() });
    }, change ? "Could not change the reminder." : "Could not add the reminder.");
  };

  const remove = (reminder: Reminder) => void run(async () => {
    await invoke("remove_reminder", { taskId, reminderId: reminder.id });
    setRemoved(reminder);
  }, "Could not remove the reminder.");

  const undo = (reminder: Reminder) => {
    setRemoved(null);
    void run(async () => {
      await invoke("add_reminder", {
        taskId,
        kind: reminder.kind,
        offsetMinutes: reminder.kind === "absolute" ? null : reminder.offsetMinutes,
        fireAt: reminder.kind === "absolute" ? reminder.fireAt : null,
        idempotencyKey: crypto.randomUUID(),
      });
    }, "Could not bring the reminder back.");
  };

  const choose = (choice: CaptureSuggestion) => {
    const [kind, minutes] = choice.id.split(":");
    write(kind!, Number(minutes), null);
  };

  if (!listed) return null;
  const change = menu?.change ?? null;
  const kinds = change ? [change.kind] : ["relative", "deadline", "absolute"];
  const relative = kinds.includes("relative") && due ? RELATIVE.map((minutes) => item(`relative:${minutes}`, minutes === 0 ? "At the due time" : before(minutes))) : [];
  const onDeadline = kinds.includes("deadline") && deadline ? DEADLINE.map((minutes) => item(`deadline:${minutes}`, minutes === 0 ? `On the deadline day, ${timeText("09:00")}` : `${before(minutes)} the deadline`)) : [];
  const absolute = kinds.includes("absolute");

  return (
    <section className="task-reminders" aria-label="Reminders" ref={root}>
      <h3>
        Reminders
        {listed.length > 0 && <span>{listed.length}</span>}
      </h3>
      {listed.map((reminder) => (
        <div className="reminder-row" key={reminder.id}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={BELL} /></svg>
          {reminder.editable ? (
            <button type="button" className="reminder-text" disabled={busy} onClick={() => setMenu({ change: reminder })}>{describe(reminder)}</button>
          ) : (
            <span className="reminder-text">{describe(reminder)}</span>
          )}
          <small>{firing(reminder)}</small>
          {reminder.editable && (
            <button type="button" className="reminder-remove" aria-label={`Remove: ${describe(reminder)}`} title="Remove" disabled={busy} onClick={() => remove(reminder)}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d={CLOSE} /></svg>
            </button>
          )}
        </div>
      ))}
      {removed && (
        <p className="reminder-undo" role="status">
          Reminder removed.
          <button type="button" onClick={() => undo(removed)}>Undo</button>
        </p>
      )}
      <button type="button" className="reminder-add" disabled={busy || listed.length >= 10} onClick={() => setMenu(menu ? null : { change: null })}>
        {listed.length >= 10 ? "A task has at most 10 reminders" : "Add a reminder"}
      </button>
      {menu && (
        <div className="toolbar-popover" data-menu="reminder" ref={menuRef}>
          {relative.length > 0 && <Choices items={relative} empty="" onChoose={choose} />}
          {onDeadline.length > 0 && <Choices items={onDeadline} empty="" onChoose={choose} />}
          {relative.length === 0 && onDeadline.length === 0 && !absolute && <p className="toolbar-empty">Give the task a date to use this.</p>}
          {!change && !due && !deadline && <p className="toolbar-empty">With a date on the task, reminders can follow it.</p>}
          {absolute && (
            <div className="reminder-absolute">
              <label>
                At a chosen time
                <input type="datetime-local" className="picker-input" value={chosen} onChange={(event) => setChosen(event.target.value)} />
              </label>
              <button
                type="button"
                disabled={!chosen || Number.isNaN(new Date(chosen).getTime())}
                onClick={() => write("absolute", null, Math.floor(new Date(chosen).getTime() / 60_000) * 60_000)}
              >
                {change ? "Change time" : "Add"}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
