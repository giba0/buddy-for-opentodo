/** Keys shared with the OpenTodo web app, so the same habits work in both. */

import type { Finding } from "./sidebarModel";

export type PlannerView = "today" | "upcoming" | "anytime" | "habits" | "notes" | "trash" | "inbox" | "agenda" | "day" | "week" | "month" | "quarter" | "plan";

/** A place the Planner can be opened on: a view, or its sidebar looking for a list. */
export type PlannerEntry = PlannerView | Finding | "workspaces";

export type Destination = PlannerEntry | "settings";

/** The second key of "g", as in OpenTodo. */
/** A capital `key` needs Shift; the others work with or without it. */
export const GO_TO: readonly { key: string; label?: string; to: Destination; name: string }[] = [
  { key: "t", to: "today", name: "Today" },
  { key: "u", to: "upcoming", name: "Upcoming" },
  { key: "n", to: "anytime", name: "Anytime" },
  { key: "h", to: "habits", name: "Habits" },
  { key: "e", to: "notes", name: "Notes" },
  { key: "x", to: "trash", name: "Trash" },
  { key: "A", label: "⇧A", to: "agenda", name: "Agenda" },
  { key: "d", to: "day", name: "Day" },
  { key: "w", to: "week", name: "Week" },
  { key: "m", to: "month", name: "Month" },
  { key: "q", to: "quarter", name: "Quarter" },
  { key: "C", label: "⇧C", to: "plan", name: "Plan" },
  { key: "i", to: "inbox", name: "Inbox" },
  { key: "/", to: "find", name: "Find a list" },
  { key: "P", label: "⇧P", to: "projects", name: "Projects" },
  { key: "l", to: "labels", name: "Labels" },
  { key: "W", label: "⇧W", to: "workspaces", name: "Switch workspace" },
  { key: "s", to: "settings", name: "Settings" },
];

export type KeyPress = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean };

export type ChordStep = {
  /** Whether a second key is awaited after this one. */
  pending: boolean;
  /** Whether the key was used up by the chord. */
  used: boolean;
  to?: Destination;
};

export function chordStep(pending: boolean, press: KeyPress): ChordStep {
  if (press.metaKey || press.ctrlKey || press.altKey) return { pending: false, used: false };
  if (!pending) return press.key === "g" ? { pending: true, used: true } : { pending: false, used: false };
  // Holding Shift on the way to the second key must not cancel the chord.
  if (press.key === "Shift") return { pending: true, used: false };
  // "W" is the workspaces and "w" the week, so an exact key wins.
  const to = (GO_TO.find((item) => item.key === press.key) ?? GO_TO.find((item) => item.key === press.key.toLowerCase()))?.to;
  // Any other key ends the chord without doing something unexpected.
  return { pending: false, used: true, to };
}

type TargetLike = { tagName?: string; type?: string; isContentEditable?: boolean };

/** Single-key shortcuts never fire while text is being typed. */
export function isTyping(target: unknown): boolean {
  const element = target as TargetLike | null;
  if (!element) return false;
  if (element.isContentEditable) return true;
  if (element.tagName === "TEXTAREA" || element.tagName === "SELECT") return true;
  return element.tagName === "INPUT" && !["button", "checkbox", "radio", "submit"].includes(element.type ?? "");
}

export type Box = { left: number; top: number; width: number; height: number };

export type Direction = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/** The closest box in the direction of an arrow key, or -1 when there is none. */
export function nextBox(boxes: readonly Box[], from: number, direction: Direction): number {
  const origin = boxes[from];
  if (!origin) return -1;
  const vertical = direction === "ArrowUp" || direction === "ArrowDown";
  const sign = direction === "ArrowDown" || direction === "ArrowRight" ? 1 : -1;
  const middle = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  const start = middle(origin);
  let best = -1;
  let bestScore = Infinity;
  boxes.forEach((box, index) => {
    if (index === from) return;
    const point = middle(box);
    const along = (vertical ? point.y - start.y : point.x - start.x) * sign;
    const across = Math.abs(vertical ? point.x - start.x : point.y - start.y);
    // Sideways moves stay on their row.
    if (along <= 2 || (!vertical && across > origin.height / 2)) return;
    // The nearest row wins first, then the nearest column in it.
    const score = along * 1000 + across;
    if (score < bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}

export type ShortcutSection = { name: string; keys: readonly (readonly [string, string])[] };

const GO_SECTION: ShortcutSection = {
  name: "Go to",
  keys: GO_TO.map((item) => [`g ${item.label ?? item.key}`, item.name] as const),
};

const TASK_KEYS: ShortcutSection["keys"] = [
  ["c", "Complete or reopen"],
  ["1 – 4", "Priority"],
  ["s", "Schedule (do date)"],
  ["d", "Deadline"],
  ["⇧ L", "Labels"],
  ["m", "Move to a project"],
  ["⇧ M", "Move to a section, in a project or the Inbox"],
  ["Alt ↑ ↓", "Move the task up or down its list; with Shift, to the top or bottom (Option on a Mac)"],
  ["y", "Start or stop the timer"],
];

export function plannerShortcuts(mod: string): ShortcutSection[] {
  return [
    {
      name: "Tasks in the list",
      keys: [["j / k", "Move down and up"], ["Enter", "Open the task"], ["⌫", "Move to the Trash, with its subtasks"], ...TASK_KEYS, ["F2", "Edit the title"], ["+", "In Anytime, show all of a project or fewer"]],
    },
    {
      name: "Habits",
      keys: [["j / k", "Move down and up"], ["c", "Check in, or add the step of an amount"], ["Enter or a", "Another amount, and correct the last days"], ["Esc", "Close the habit"]],
    },
    {
      name: "Notes",
      keys: [["j / k", "Move down and up"], ["Space / ⇧ Space", "Scroll the note"], ["e / s / p", "Edit, Split, or Preview"], [`${mod} S / Esc`, "Save the text being written"], ["t", "Today's daily note"], ["c", "Show or hide the calendar"], [`${mod} O`, "Open the note in OpenTodo"]],
    },
    GO_SECTION,
    {
      name: "Sidebar",
      keys: [["h", "Move to it, on the open view"], ["[", "Hide or show it"], ["← / →", "Fold sub-projects"], ["f", "Add the open project or label to Favourites, or remove it"], ["e", "Edit the open project or label"], ["i", "See the activity of the open project"], ["⇧ S", "Add a section to the open project"]],
    },
    {
      name: "Everywhere",
      keys: [["q", "Add a task, into the open list"], [`${mod} K`, "Find a task"], [`${mod} Z`, "Undo a completion"], [`${mod} R`, "Refresh"], ["Esc", "Back to Quick Add"], ["?", "This list"]],
    },
  ];
}

export function calendarShortcuts(mod: string): ShortcutSection[] {
  return [
    {
      name: "On the calendar",
      keys: [["Arrows", "Select: a day left or right, the next item up or down; in Month and Plan, a week up or down"], ["j / k", "Select the previous or next item"], ["Enter", "Open"], ["p", "Pick up the selected task; then the arrows move it: 15 minutes or a day; in Month and Plan, a day or a week"], ["⇧ ↑ ↓", "Length: 15 minutes"], ["⇧ ← →", "Last day of a task over several days"], [mod === "⌘" ? "⌥ ⇧ ← →" : "Alt ⇧ ← →", "Its first day"], ["Enter / Esc", "Save or cancel a move"], ["u", "Remove the time"], ["⇧ K", "Skip a repeating date"], ["[ / ]", "Previous or next"], ["t", "Today"], ["q", "Add a task on this day"], ["l", "Plan from the Inbox, in Plan; show the Inbox to drag from, in Day and Week"], ["PgUp / PgDn", "A month, in Quarter"], ["Home / End", "Ends of the month, in Quarter"], ["v", "View menu"], ["a", "Choose calendars"]],
    },
    { name: "This task", keys: [...TASK_KEYS, ["F2", "Edit the title"]] },
    GO_SECTION,
    {
      name: "Everywhere",
      keys: [[`${mod} K`, "Find a task"], [`${mod} Z`, "Undo"], [`${mod} R`, "Refresh"], ["Esc", "Back to Quick Add"], ["?", "This list"]],
    },
  ];
}

export function taskShortcuts(mod: string, deletable = false): ShortcutSection[] {
  return [
    { name: "This task", keys: [...TASK_KEYS, ["+", "Add a deadline or link"], ["a", "Add a subtask"], ["⇧ S", "Start date, and drawing it across days"], ["r", "Choose how it repeats"], ["⇧ A", "Assign it, when its project has other members"], ...(deletable ? [[`${mod} ⌫`, "Move to the Trash, with its subtasks"] as [string, string]] : [])] },
    {
      name: "Text",
      keys: [["F2", "Edit the title"], ["Enter", "Edit the description"], ["Esc", "Leave the field, then go back"], [`${mod} Enter`, "Save"], [`${mod} O`, "Open in OpenTodo"]],
    },
    { name: "Pickers", keys: [["Type", "Filter, or write a date such as “next fri”"], ["Arrows", "Move"], ["Enter", "Choose"], ["Esc", "Close"]] },
  ];
}
