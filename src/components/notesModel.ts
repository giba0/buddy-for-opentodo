export type NoteRow = {
  id: string;
  title: string;
  excerpt: string;
  projectId: string | null;
  workspaceId: string | null;
  createdAt: number;
};

/** The first words of a note, without its Markdown. */
export function plainPreview(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s*(?:\[![a-z]+\])?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|```.*|---+\s*$)/, ""))
    .join(" ")
    .replace(/[*`~]|==/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const day = (time: Date) => Date.UTC(time.getFullYear(), time.getMonth(), time.getDate()) / 86_400_000;

/** Today, the previous seven days, then by month; by the day a note was created. */
export function noteGroups(notes: readonly NoteRow[], now: Date): { name: string; notes: NoteRow[] }[] {
  const groups: { name: string; notes: NoteRow[] }[] = [];
  for (const note of notes) {
    const made = new Date(note.createdAt);
    const age = day(now) - day(made);
    const name = !note.createdAt ? "Undated"
      : age <= 0 ? "Today"
      : age <= 7 ? "Previous 7 days"
      : made.toLocaleDateString("en", { month: "long", year: made.getFullYear() === now.getFullYear() ? undefined : "numeric" });
    const last = groups[groups.length - 1];
    if (last?.name === name) last.notes.push(note);
    else groups.push({ name, notes: [note] });
  }
  return groups;
}

/** Notes of the workspace shown; `projects` are its own. */
export function notesShown(notes: readonly NoteRow[], projects: ReadonlySet<string>, workspace: string | null, inDefault: boolean): NoteRow[] {
  if (workspace === null) return [...notes];
  return notes.filter((note) => (note.projectId ? projects.has(note.projectId) : note.workspaceId ? note.workspaceId === workspace : inDefault));
}
