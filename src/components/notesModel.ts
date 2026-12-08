import { addDays, isoWeek, rangeFor } from "./calendarModel.ts";

export type NoteRow = {
  id: string;
  title: string;
  excerpt: string;
  projectId: string | null;
  workspaceId: string | null;
  labels: string[];
  createdAt: number;
  /** Set for a daily note. */
  day: string | null;
};

/** The first words of a note, without its Markdown. */
export function plainPreview(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split("\n")
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s*(?:\\?\[![A-Za-z]+\])?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|```.*|---+\s*$)/, ""))
    .join(" ")
    .replace(/\[\^[^\]\s[]+\]:?/g, "")
    .replace(/\\(?=[[\]*_`~|])/g, "")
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

/** `all`, `p:` and a project, or `l:` and a label. */
export function filterNotes(notes: readonly NoteRow[], filter: string): NoteRow[] {
  const id = filter.slice(2);
  if (filter.startsWith("p:")) return notes.filter((note) => note.projectId === id);
  if (filter.startsWith("l:")) return notes.filter((note) => note.labels.includes(id));
  return [...notes];
}

/** The choices of the filter: the projects and labels that have notes, and the one chosen. */
export function noteFilters(notes: readonly NoteRow[], projects: readonly { id: string; name: string }[], labels: readonly { id: string; name: string }[], chosen: string): [string, string][] {
  const used = (filter: string) => filter === chosen || filterNotes(notes, filter).length > 0;
  return [
    ["all", "All notes"],
    ...projects.filter((project) => used(`p:${project.id}`)).map((project): [string, string] => [`p:${project.id}`, `# ${project.name}`]),
    ...labels.filter((label) => used(`l:${label.id}`)).map((label): [string, string] => [`l:${label.id}`, `@ ${label.name}`]),
  ];
}

/** The stored pictures a text shows, at most 20. */
export function pictureIds(markdown: string): string[] {
  const ids = [...markdown.matchAll(/!\[[^\]]*\]\(attachment:([A-Za-z0-9_-]+)\)/g)].map((found) => found[1]!);
  return [...new Set(ids)].slice(0, 20);
}

/** The weeks of a month for the small calendar, each with its ISO number. */
export function monthWeeks(day: string, firstDay: 0 | 1): { week: number; days: string[] }[] {
  const { days } = rangeFor("month", day, firstDay);
  return Array.from({ length: days.length / 7 }, (_, index) => {
    const row = days.slice(index * 7, index * 7 + 7);
    // The Thursday of a row names its week, whichever day it starts on.
    return { week: isoWeek(addDays(row[0]!, firstDay === 0 ? 4 : 3)).week, days: row };
  });
}

/** A link to something in OpenTodo, written as `?note=`, `?task=`, or `?project=`. */
export function internalLink(link: string): { kind: "note" | "task" | "project"; id: string } | null {
  const found = /^\?(note|task|project)=([A-Za-z0-9_-]+)$/.exec(link);
  return found && { kind: found[1] as "note" | "task" | "project", id: found[2]! };
}

export const DRAWING_SUFFIX = ".excalidraw.png";

export function drawingName(now: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `Drawing ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}${DRAWING_SUFFIX}`;
}

/**
 * The text with a stored drawing in it: a new one goes on its own line at the
 * end, a changed one takes the old one's place. Unchanged when the old drawing
 * was only attached, never written in the text.
 */
export function withDrawing(text: string, name: string, id: string, replaced: string | null): string {
  if (replaced) return text.split(`](attachment:${replaced})`).join(`](attachment:${id})`);
  const line = `![${name}](attachment:${id})`;
  return text.trim() ? `${text.replace(/\s+$/, "")}\n\n${line}` : line;
}
