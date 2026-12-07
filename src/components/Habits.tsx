import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { formatDay } from "./TaskProperties";
import { amountText, habitStatus, habitsShown, parseAmount, stateName, type Habit, type HabitBoard, type HabitDay } from "./habitsModel";

export type HabitsHandle = {
  /** Whether the key was used. */
  handle: (event: KeyboardEvent) => boolean;
  /** Closes the card of a habit; false when none was open. */
  cancel: () => boolean;
};

type Entry = { kind: "done" | "skipped" | "clear" } | { kind: "add" | "set"; value: number };

type Props = {
  /** Changes whenever the Planner reads again. */
  stamp: unknown;
  projects: ReadonlySet<string>;
  narrowed: boolean;
  inDefault: boolean;
  actions: ReactNode;
  alert: ReactNode;
  onChanged: () => void;
  onMessage: (text: string, failed?: boolean) => void;
};

export const Habits = forwardRef<HabitsHandle, Props>(function Habits({ stamp, projects, narrowed, inDefault, actions, alert, onChanged, onMessage }, ref) {
  const [board, setBoard] = useState<HabitBoard | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);

  const read = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await invoke<HabitBoard>("habit_board");
      if (mine !== sequence.current) return;
      setBoard(next);
      setError("");
    } catch (reason) {
      if (mine === sequence.current) setError(String(reason));
    }
  }, []);
  useEffect(() => void read(), [read, stamp]);

  const habits = board ? habitsShown(board.habits, projects, narrowed, inDefault) : [];
  const current = habits.find((habit) => habit.id === selected) ?? habits[0] ?? null;
  const card = habits.find((habit) => habit.id === opened) ?? null;

  const log = async (habit: Habit, day: string, entry: Entry, said: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await invoke("log_habit_day", { habitId: habit.id, day, entry });
      onMessage(said);
    } catch (reason) {
      onMessage(String(reason), true);
    }
    await read();
    setBusy(false);
    // Today and the other lists may have changed with it.
    onChanged();
  };

  const checkIn = (habit: Habit) => {
    if (!board) return;
    if (habit.amount !== null) {
      const total = (habit.todayAmount ?? 0) + (habit.step ?? 1);
      void log(habit, board.today, { kind: "add", value: habit.step ?? 1 }, `“${habit.title}”: ${amountText(habit, total)}.`);
    } else if (habitStatus(habit, board.today, formatDay).tone === "done") {
      onMessage("Already done today. Press Enter to correct it.");
    } else void log(habit, board.today, { kind: "done" }, `Checked in “${habit.title}”.`);
  };

  useImperativeHandle(ref, () => ({
    cancel: () => {
      if (opened === null) return false;
      setOpened(null);
      return true;
    },
    handle: (event) => {
      // The open card is used with Tab, Enter, and Escape.
      if (card || !current) return false;
      const down = event.key === "ArrowDown" || event.key === "j";
      if (down || event.key === "ArrowUp" || event.key === "k") {
        const next = habits[Math.max(0, Math.min(habits.indexOf(current) + (down ? 1 : -1), habits.length - 1))]!;
        setSelected(next.id);
        document.getElementById(`habit-${next.id}`)?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "c") checkIn(current);
      else if (event.key === "a" || (event.key === "Enter" && !(event.target instanceof HTMLButtonElement))) setOpened(current.id);
      else return false;
      return true;
    },
  }));

  return (
    <main className="planner-main">
      <div className="planner-content">
        <header className="planner-header" data-tauri-drag-region>
          <div data-tauri-drag-region>
            <h1 data-tauri-drag-region>Habits</h1>
            <p data-tauri-drag-region>{board ? `${habits.length} ${habits.length === 1 ? "habit" : "habits"}` : ""}</p>
          </div>
          {actions}
        </header>
        {alert}
        {error && <p className="planner-error" role="alert">{error} <button type="button" onClick={() => void read()}>Try again</button></p>}
        {!board ? (!error && <p className="planner-loading">Loading your habits…</p>)
          : habits.length === 0 ? (
            <div className="tray-empty planner-empty">
              <strong>No habits</strong>
              <p>Make a repeating task a habit in OpenTodo and it appears here.</p>
            </div>
          ) : (
            <ul className="habit-list">
              {habits.map((habit) => {
                const status = habitStatus(habit, board.today, formatDay);
                return (
                  <li key={habit.id} id={`habit-${habit.id}`} className="habit-row" data-selected={habit === current || undefined} data-tone={status.tone} data-amount={habit.amount !== null || undefined} onMouseMove={() => { if (selected !== habit.id) setSelected(habit.id); }}>
                    <button type="button" className="tray-check" data-priority="4" disabled={busy} aria-label={`Check in ${habit.title}`} title={habit.amount !== null ? `Add ${habit.step} (c)` : "Check in (c)"} onClick={() => checkIn(habit)}>
                      <svg viewBox="0 0 20 20" aria-hidden="true"><path d={habit.amount !== null && status.tone !== "done" ? "M10 5.500v9M5.500 10h9" : "M5.5 10.5l3 3 6-6.5"} /></svg>
                    </button>
                    <button type="button" className="habit-title" title="Days and amounts (Enter)" onClick={() => setOpened(habit.id)}>
                      <span>{habit.title}</span>
                      <small>{status.text}</small>
                    </button>
                    {habit.amount !== null && <progress max={habit.amount} value={Math.min(habit.todayAmount ?? 0, habit.amount)} aria-label={status.text} />}
                  </li>
                );
              })}
            </ul>
          )}
        {board && board.more > 0 && <p className="planner-loading">{board.more} more in OpenTodo.</p>}
      </div>
      {card && board && <HabitCard habit={card} today={board.today} busy={busy} onLog={(day, entry, said) => void log(card, day, entry, said)} onClose={() => setOpened(null)} />}
    </main>
  );
});

/** Another amount for today, and correcting the last days. */
function HabitCard({ habit, today, busy, onLog, onClose }: {
  habit: Habit;
  today: string;
  busy: boolean;
  onLog: (day: string, entry: Entry, said: string) => void;
  onClose: () => void;
}) {
  const [add, setAdd] = useState("");
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector<HTMLElement>("input, button")?.focus(), []);
  const dayText = (day: string) => (day === today ? "Today" : formatDay(day));

  const amount = (event: FormEvent, text: string, kind: "add" | "set", day: string) => {
    event.preventDefault();
    const value = parseAmount(text);
    if (value === null || (kind === "add" && value === 0)) return setProblem("Enter an amount, such as 2 or 0.5.");
    setProblem("");
    setAdd("");
    onLog(day, { kind, value }, kind === "add" ? `Added ${value} to today.` : `${dayText(day)} set to ${value}.`);
  };

  const total = (day: HabitDay) => day.amount ?? (day.date === today ? habit.todayAmount ?? 0 : 0);

  return (
    <div className="planner-modal" role="dialog" aria-modal="true" aria-label={habit.title} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="capture-card list-form habit-card" ref={box}>
        <h2>{habit.title}</h2>
        {habit.amount !== null && (
          <form className="habit-add" onSubmit={(event) => amount(event, add, "add", today)}>
            <input type="text" inputMode="decimal" value={add} aria-label="Amount to add today" placeholder={`Add to today${habit.unit ? ` (${habit.unit})` : ""}`} onChange={(event) => setAdd(event.target.value)} />
            <button type="submit" disabled={busy}>Add</button>
          </form>
        )}
        {problem && <p className="list-error" role="alert">{problem}</p>}
        <ul className="habit-days">
          {habit.days.filter((day) => day.state !== "upcoming").map((day) => (
            <li key={day.date}>
              <span>{dayText(day.date)}</span>
              <small>{stateName(day.state)}</small>
              {habit.amount !== null ? (
                <form onSubmit={(event) => amount(event, new FormData(event.currentTarget as HTMLFormElement).get("total") as string, "set", day.date)}>
                  <input key={total(day)} name="total" type="text" inputMode="decimal" defaultValue={total(day)} aria-label={`Total on ${dayText(day.date)}`} />
                  <button type="submit" disabled={busy}>Set</button>
                </form>
              ) : (
                <span className="habit-states">
                  {([["done", "Done"], ["skipped", "Skip"], ["clear", "Clear"]] as const).map(([kind, name]) => (
                    <button type="button" key={kind} disabled={busy} aria-pressed={day.state === kind} onClick={() => onLog(day.date, { kind }, `${dayText(day.date)}: ${kind === "clear" ? "cleared" : stateName(kind).toLowerCase()}.`)}>{name}</button>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
        <p>A repeating date that moved on does not come back when you clear a day.</p>
        <div className="list-actions"><button type="button" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
