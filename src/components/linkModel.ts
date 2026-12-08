export type LinkTarget = {
  kind: "note" | "task" | "project";
  id: string;
  title: string;
  /** Said at the right: the project, or that the task is done. */
  detail?: string;
  /** A task's priority hue, or a project's colour, for its dot. */
  hue?: string;
  color?: string | null;
};

/** What is being linked before the cursor, after `[[`. `from` is where that starts. */
export function linkTrigger(before: string): { from: number; query: string } | null {
  const found = /\[\[([^[\]\n]{0,60})$/.exec(before);
  return found && { from: found.index, query: found[1]! };
}

/** The Markdown the web writes for a link inside OpenTodo. */
export function linkMarkdown({ kind, id, title }: LinkTarget): string {
  const name = (title.trim() || "Untitled").replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&");
  return `[${name}](?${kind}=${id})`;
}
