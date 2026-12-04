export type PaletteCommandId = "note" | "find" | "timer" | "stop" | "planner";

export type PaletteCommand = {
  id: PaletteCommandId;
  alias: string;
  name: string;
  hint: string;
  /** Runs only when chosen, so that typing a space after it does nothing. */
  confirm?: boolean;
};

export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { id: "note", alias: "n", name: "Note", hint: "Capture a Markdown note" },
  { id: "find", alias: "f", name: "Find", hint: "Search your tasks" },
  { id: "timer", alias: "t", name: "Timer", hint: "Time a task of yours, or a new one" },
  { id: "stop", alias: "s", name: "Stop", hint: "Stop the running timer", confirm: true },
  { id: "planner", alias: "p", name: "Planner", hint: "Today, upcoming, and inbox", confirm: true },
];

export function isCommandLine(line: string): boolean {
  return line.startsWith(">");
}

/** Commands matching a line that is still being typed, such as ">" or ">no". */
export function matchingCommands(line: string): PaletteCommand[] {
  if (!isCommandLine(line)) return [];
  const query = line.slice(1).trim().toLowerCase();
  return PALETTE_COMMANDS.filter((command) =>
    command.alias.startsWith(query) || command.name.toLowerCase().startsWith(query));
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
