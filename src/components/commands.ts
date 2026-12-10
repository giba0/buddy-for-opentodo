export type PaletteCommandId = "note" | "daily" | "append" | "find" | "timer" | "stop" | "planner" | "today" | "upcoming" | "anytime" | "agenda" | "day" | "week" | "month" | "quarter" | "plan" | "inbox" | "workspaces" | "settings";

export type PaletteCommand = {
  id: PaletteCommandId;
  alias: string;
  name: string;
  hint: string;
  /** Runs only when chosen, so that typing a space after it does nothing. */
  confirm?: boolean;
  /** A "go to" command, listed once its "g" is typed. */
  goTo?: boolean;
};

export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { id: "note", alias: "n", name: "Note", hint: "Capture a Markdown note" },
  { id: "daily", alias: "d", name: "Daily", hint: "Add a line to today's note" },
  { id: "append", alias: "a", name: "Append", hint: "Add a line to a note or a task" },
  { id: "find", alias: "f", name: "Find", hint: "Search your tasks" },
  { id: "timer", alias: "t", name: "Timer", hint: "Time a task of yours, or a new one" },
  { id: "stop", alias: "s", name: "Stop", hint: "Stop the running timer", confirm: true },
  { id: "planner", alias: "p", name: "Planner", hint: "Today, upcoming, calendar, and inbox", confirm: true },
  { id: "today", alias: "gt", name: "Today", hint: "Go to Today", confirm: true, goTo: true },
  { id: "upcoming", alias: "gu", name: "Upcoming", hint: "Go to Upcoming", confirm: true, goTo: true },
  { id: "anytime", alias: "gn", name: "Anytime", hint: "Go to tasks with no date", confirm: true, goTo: true },
  { id: "agenda", alias: "ga", name: "Agenda", hint: "Go to the agenda", confirm: true, goTo: true },
  { id: "day", alias: "gd", name: "Day", hint: "Go to the calendar day", confirm: true, goTo: true },
  { id: "week", alias: "gw", name: "Week", hint: "Go to the calendar week", confirm: true, goTo: true },
  { id: "month", alias: "gm", name: "Month", hint: "Go to the calendar month", confirm: true, goTo: true },
  { id: "quarter", alias: "gq", name: "Quarter", hint: "Go to the quarter", confirm: true, goTo: true },
  { id: "plan", alias: "gc", name: "Plan", hint: "Go to the coming days", confirm: true, goTo: true },
  { id: "inbox", alias: "gi", name: "Inbox", hint: "Go to the Inbox", confirm: true, goTo: true },
  { id: "workspaces", alias: "gh", name: "Workspace", hint: "Switch workspace", confirm: true, goTo: true },
  { id: "settings", alias: "gs", name: "Settings", hint: "Go to Settings", confirm: true, goTo: true },
];

export function isCommandLine(line: string): boolean {
  return line.startsWith(">");
}

/** Commands matching a line that is still being typed, such as ">" or ">no". */
export function matchingCommands(line: string): PaletteCommand[] {
  if (!isCommandLine(line)) return [];
  const query = line.slice(1).trim().toLowerCase();
  // "> g t" reads like ">gt".
  const alias = query.replace(/^g\s+/, "g");
  // "Go to" commands answer to their "g" alias or full name, never to a lone
  // letter that already names another command, such as ">s".
  return PALETTE_COMMANDS.filter((command) => (command.goTo
    ? alias.startsWith("g") && command.alias.startsWith(alias) || query.length > 1 && command.name.toLowerCase().startsWith(query)
    : command.alias.startsWith(query) || command.name.toLowerCase().startsWith(query)));
}

/** A command followed by a space, such as ">n Groceries", plus the text after it. */
export function typedCommand(line: string): { command: PaletteCommand; rest: string } | null {
  const match = /^>(\S+)\s([\s\S]*)$/.exec(line);
  if (!match) return null;
  const word = match[1]!.toLowerCase();
  const command = PALETTE_COMMANDS.find((candidate) =>
    candidate.alias === word || candidate.name.toLowerCase() === word);
  return command && !command.confirm ? { command, rest: match[2]! } : null;
}

/** Removes a chosen suggestion token from a line without leaving doubled spaces. */
export function removeToken(line: string, start: number, end: number): { line: string; caret: number } {
  const before = line.slice(0, start);
  const after = line.slice(end).replace(/^\s+/, "");
  return { line: `${before}${after}`, caret: before.length };
}
