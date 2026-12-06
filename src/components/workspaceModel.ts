/** Workspaces as the Planner and Quick Add know them. */

export type WorkspaceInfo = {
  id: string;
  name: string;
  color: string | null;
  default: boolean;
  /** False where an owner or admin switched the feature off. */
  calendar: boolean;
  timeTracking: boolean;
  /** Open Inbox tasks, and tasks due today or earlier. */
  inbox: number;
  today: number;
};

/** The choice that shows every workspace together. */
export const ALL_WORKSPACES = "all";

const CHOICE_KEY = "buddy.workspace";
const NAMES_KEY = "buddy.workspaces";

/** Views that look across workspaces, as in the web. */
const IN_ALL = new Set(["today", "upcoming", "agenda", "day", "week", "month", "quarter", "plan"]);

export const allowedInAll = (view: string): boolean => IN_ALL.has(view);

export function readWorkspace(): string | null {
  try {
    return localStorage.getItem(CHOICE_KEY);
  } catch {
    return null;
  }
}

export function writeWorkspace(id: string): void {
  try {
    localStorage.setItem(CHOICE_KEY, id);
  } catch {
    // The choice is only remembered.
  }
}

/** What Quick Add needs to say where a task without a project goes. */
export function rememberWorkspaces(list: readonly WorkspaceInfo[], chosen: string): void {
  try {
    localStorage.setItem(NAMES_KEY, JSON.stringify({ chosen, list: list.slice(0, 20).map(({ id, name, default: isDefault }) => ({ id, name, default: isDefault })) }));
  } catch {
    // Only a hint.
  }
}

type Remembered = { chosen: string; list: { id: string; name: string; default: boolean }[] };

function remembered(): Remembered | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(NAMES_KEY) ?? "null");
    return saved && typeof saved === "object" && "list" in saved ? (saved as Remembered) : null;
  } catch {
    return null;
  }
}

/**
 * The workspace a task added without a project lands in when that is not the one
 * in view: the server files it in the default workspace's Inbox.
 */
export function inboxNotice(saved: Remembered | null = remembered()): string | null {
  if (!saved || saved.list.length < 2 || saved.chosen === ALL_WORKSPACES || !saved.chosen) return null;
  const home = saved.list.find((workspace) => workspace.default);
  return home && home.id !== saved.chosen ? `To ${home.name}'s Inbox` : null;
}

/** The first letter, which stands for a workspace that has no picture here. */
export const faceLetter = (name: string): string => Array.from(name.trim())[0]?.toUpperCase() ?? "?";

/** The workspace a row belongs to; a row naming none belongs to the default one. */
export function workspaceOf(list: readonly WorkspaceInfo[], id: string | null): WorkspaceInfo | undefined {
  return id ? list.find((workspace) => workspace.id === id) : list.find((workspace) => workspace.default);
}
