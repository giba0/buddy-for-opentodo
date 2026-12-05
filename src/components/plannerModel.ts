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
  labels: { name: string; color: string | null }[];
  estimate: number | null;
};

export type DayGroup = { date: string; rows: PlanRow[] };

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
