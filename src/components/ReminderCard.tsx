import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PRIORITY_HUES } from "./SearchPanel";
import { formatDay } from "./TaskProperties";
import { instantText, timeText } from "./timeFormat";
import { useTimeFormat } from "./timeFormatSync";

type Card = {
  id: string;
  title: string;
  fireAt: number;
  due: string | null;
  priority: number;
  recurring: boolean;
  project: string | null;
  projectColor: string | null;
};

type Data = { card: Card | null; waiting: number };

type Action =
  | { type: "done" | "dismiss" | "startTimer" | "open"; id: string }
  | { type: "snooze"; id: string; choice: "tenMinutes" | "oneHour" | "tomorrow" };

/** "Tomorrow" snoozes to 09:00 (reminders.rs); its label shows that time in the account's format. */
const SNOOZES = [["tenMinutes", "10 min"], ["oneHour", "1 hour"], ["tomorrow", "Tomorrow"]] as const;

function dueText(due: string): string {
  const [date, time] = due.split(" ");
  return time ? `${formatDay(date!)} ${timeText(time)}` : formatDay(date!);
}

export function ReminderCard() {
  useTimeFormat();
  const cardRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<Data>({ card: null, waiting: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shownRef = useRef("");

  const load = useCallback(() => {
    void invoke<Data>("reminder_data")
      .then((next) => {
        const id = next.card ? `${next.card.id}:${next.card.fireAt}` : "";
        if (id !== shownRef.current) setError("");
        shownRef.current = id;
        setData(next);
      })
      .catch(() => setError("Could not read the reminder."));
  }, []);

  useEffect(() => {
    document.documentElement.classList.add("capture-mode");
    document.body.classList.add("capture-mode");
    load();
    window.addEventListener("buddy-for-opentodo-reminders", load);
    return () => window.removeEventListener("buddy-for-opentodo-reminders", load);
  }, [load]);

  // The window appears once the card has been drawn and measured.
  useLayoutEffect(() => {
    if (!data.card || !cardRef.current) return;
    void invoke("reminder_resize", { height: cardRef.current.offsetHeight + 24 }).catch(() => undefined);
  }, [data, error]);

  const answer = useCallback(async (action: Action) => {
    setBusy(true);
    setError("");
    try {
      await invoke("reminder_action", { action });
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "That did not work.");
    } finally {
      setBusy(false);
      load();
    }
  }, [load]);

  const card = data.card;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !card || busy) return;
      event.preventDefault();
      void answer({ type: "dismiss", id: card.id });
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [answer, busy, card]);

  if (!card) return null;
  const id = card.id;

  return (
    <div className="reminder-shell">
      <div className="reminder-card" ref={cardRef} role="alertdialog" aria-label={`Reminder: ${card.title}`} key={`${card.id}:${card.fireAt}`}>
        <header>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3a5 5 0 0 0-5 5v3.500L3.500 14h13L15 11.500V8a5 5 0 0 0-5-5ZM8.200 16.500a2 2 0 0 0 3.600 0" /></svg>
          <span>Reminder · {instantText(card.fireAt)}</span>
          {data.waiting > 0 && <b>+{data.waiting} more</b>}
          <button type="button" aria-label="Dismiss" title="Dismiss (Escape)" disabled={busy} onClick={() => void answer({ type: "dismiss", id })}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.500 5.500 9 9m0-9-9 9" /></svg>
          </button>
        </header>
        <button type="button" className="reminder-task" title="Open the task" disabled={busy} onClick={() => void answer({ type: "open", id })}>
          <i aria-hidden="true" data-hue={PRIORITY_HUES[card.priority - 1]} />
          <span>
            <strong>{card.title}</strong>
            <small>
              {[card.due ? `Due ${dueText(card.due)}` : null, card.recurring ? "Repeats" : null].filter(Boolean).join(" · ")}
              {card.project && (
                <em><u aria-hidden="true" style={card.projectColor?.startsWith("#") ? { background: card.projectColor } : undefined} />{card.project}</em>
              )}
            </small>
          </span>
        </button>
        <div className="reminder-actions">
          <button type="button" className="reminder-done" disabled={busy} onClick={() => void answer({ type: "done", id })}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.500l3.200 3.200L15 7" /></svg>
            Done
          </button>
          <button type="button" disabled={busy} onClick={() => void answer({ type: "startTimer", id })}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.500 5.500 14 10l-6.500 4.500Z" /></svg>
            Start timer
          </button>
        </div>
        <div className="reminder-snooze" role="group" aria-label="Snooze">
          <span>Snooze</span>
          {SNOOZES.map(([choice, label]) => (
            <button key={choice} type="button" disabled={busy} onClick={() => void answer({ type: "snooze", id, choice })}>{choice === "tomorrow" ? `${label} ${timeText("09:00")}` : label}</button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}
