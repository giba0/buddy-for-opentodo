export type PlanRow = {
  id: string;
  title: string;
  priority: number;
  date: string | null;
  time: string | null;
  due: string | null;
  deadline: string | null;
  recurring: boolean;
  subtask: boolean;
  depth?: number;
  hasDescription: boolean;
  completed: boolean;
  project: string | null;
  projectColor: string | null;
  /** The workspace's id; null for the default one. */
  workspace?: string | null;
  labels: { name: string; color: string | null }[];
  estimate: number | null;
  /** The section it is filed under. */
  section?: string | null;
  /** Where it sits in OpenTodo's manual order. */
  position?: number;
  /** How many of its direct subtasks are done. */
  subtasks?: { done: number; total: number } | null;
};

export type Heading = { id: string; name: string };

/**
 * The Inbox under its sections, what has none first. Without sections it is one
 * list, keyed "inbox", which is drawn with no heading.
 */
export function inboxGroups(rows: PlanRow[], headings: readonly Heading[]): { key: string; name: string; rows: PlanRow[] }[] {
  if (headings.length === 0) return [{ key: "inbox", name: "Inbox", rows }];
  const known = new Set(headings.map((heading) => heading.id));
  return [
    { key: "none", name: "No section", rows: rows.filter((row) => !row.section || !known.has(row.section)) },
    ...headings.map(({ id, name }) => ({ key: id, name, rows: rows.filter((row) => row.section === id) })),
  ];
}

export type DayGroup = { date: string; rows: PlanRow[] };

/** Tasks of a project shown in Anytime before the rest is asked for. */
export const SHORT_LIST = 5;

export function shortened<Row>(rows: readonly Row[], whole: boolean): { shown: Row[]; more: number } {
  const shown = whole ? [...rows] : rows.slice(0, SHORT_LIST);
  return { shown, more: rows.length - shown.length };
}

/** Consecutive rows of the same day, from a list already in date order. */
export function byDay(rows: readonly PlanRow[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const row of rows) {
    if (!row.date) continue;
    const last = groups[groups.length - 1];
    if (last && last.date === row.date) last.rows.push(row);
    else groups.push({ date: row.date, rows: [row] });
  }
  return groups;
}

/** Overdue tasks whose do date can be moved to today from here. */
export function movable(rows: readonly PlanRow[], today: string): PlanRow[] {
  return rows.filter((row) => !row.recurring && row.due !== null && row.due.slice(0, 10) < today);
}

/** "45m", "2h", "1h 30m". */
export function minutesText(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 60)}h ${rest}m`;
}
