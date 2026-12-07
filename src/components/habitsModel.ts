export type HabitDay = { date: string; state: string; amount: number | null };

export type Habit = {
  id: string;
  title: string;
  unit: string;
  projectId: string | null;
  amount: number | null;
  step: number | null;
  todayAmount: number | null;
  current: string | null;
  pending: boolean;
  target: number | null;
  period: string | null;
  kept: number;
  days: HabitDay[];
};

export type HabitBoard = { today: string; habits: Habit[]; more: number };

const STATES: Record<string, string> = {
  done: "Done",
  tiny: "Tiny version",
  partial: "Partly done",
  skipped: "Skipped",
  missed: "Missed",
  rest: "No check-in",
  pending: "To do",
  upcoming: "Later",
};

export const stateName = (state: string): string => STATES[state] ?? state;

const round = (value: number) => String(Math.round(value * 100) / 100);

export const amountText = (habit: Habit, value: number): string => `${round(value)} of ${round(habit.amount ?? 0)} ${habit.unit}`.trim();

export type HabitStatus = { text: string; tone: "done" | "due" | "late" | "quiet" };

/** Where a habit stands today, from what the server says. */
export function habitStatus(habit: Habit, today: string, dayText: (day: string) => string): HabitStatus {
  const state = habit.days.find((day) => day.date === today)?.state;
  const period = habit.target ? ` · ${habit.kept} of ${habit.target} this ${habit.period ?? "period"}` : "";
  const late = habit.pending && habit.current !== null && habit.current < today;
  const due = habit.pending && habit.current !== null && habit.current <= today;
  if (habit.amount !== null) {
    const done = (habit.todayAmount ?? 0) >= habit.amount;
    return { text: amountText(habit, habit.todayAmount ?? 0) + period, tone: done ? "done" : late ? "late" : due ? "due" : "quiet" };
  }
  if (state === "done" || state === "tiny") return { text: stateName(state) + period, tone: "done" };
  if (state === "skipped") return { text: "Skipped today" + period, tone: "quiet" };
  if (late) return { text: `Due since ${dayText(habit.current!)}` + period, tone: "late" };
  if (due) return { text: "To do" + period, tone: "due" };
  return { text: (habit.current ? `Next: ${dayText(habit.current)}` : "Nothing due") + period, tone: "quiet" };
}

/** A typed amount, with a point or a comma; none when it is not one. */
export function parseAmount(text: string): number | null {
  const value = text.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}

/** Habits of the workspace shown; `projects` are its own, and one without a project belongs to the default one. */
export function habitsShown(habits: readonly Habit[], projects: ReadonlySet<string>, narrowed: boolean, inDefault: boolean): Habit[] {
  return narrowed ? habits.filter((habit) => (habit.projectId ? projects.has(habit.projectId) : inDefault)) : [...habits];
}
