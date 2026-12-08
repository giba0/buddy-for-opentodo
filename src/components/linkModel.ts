export type LinkTarget = { kind: "note" | "task" | "project"; id: string; title: string; detail?: string };

/**
 * What is being linked before the cursor: `[[` finds notes, tasks, and projects,
 * `&&` finds tasks only. `from` is where the trigger starts in the text given.
 */
export function linkTrigger(before: string): { from: number; query: string; tasksOnly: boolean } | null {
  // One space may follow `&&`; the list waits for the first letter after it.
  const found = /\[\[([^[\]\n]{0,60})$|(?:^|\s)&&((?: ?[^\s&][^&\n]{0,60})?)$/.exec(before);
  if (!found) return null;
  const tasksOnly = found[1] === undefined;
  const query = (tasksOnly ? found[2] : found[1]) ?? "";
  return { from: before.length - query.length - 2, query, tasksOnly };
}

/** The Markdown the web writes for a link inside OpenTodo. */
export function linkMarkdown({ kind, id, title }: LinkTarget): string {
  const name = (title.trim() || "Untitled").replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&");
  return `[${name}](?${kind}=${id})`;
}
