import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Calendar, placeText, readHidden, type CalendarHandle, type Change } from "./Calendar";
import { addDays, clock, daysBetween, daysText, rangeFor, type CalendarData, type CalendarMode, type CalendarTask, type DateAction, type Place } from "./calendarModel";
import { readDayHours, readFirstDay, readViewChoices, writeViewChoices, type ViewChoices } from "./calendarSettings";
import type { CaptureSuggestions } from "./captureSuggestions";
import { isoDate } from "./lineTokens";
import { NowNext, type Schedule } from "./NowNext";
import { Face, WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { ALL_WORKSPACES, allowedInAll, readWorkspace, rememberWorkspaces, workspaceOf, writeWorkspace, type WorkspaceInfo } from "./workspaceModel";
import { PageButtons } from "./PageBar";
import { MOD_KEY } from "./platform";
import { byDay, minutesText, movable, shortened, SHORT_LIST, type PlanRow, inboxGroups, type Heading } from "./plannerModel";
import { DateMenu, type DueChange } from "./QuickToolbar";
import { type Running, useTimerClock } from "./RunningTimer";
import { PRIORITY_HUES } from "./SearchPanel";
import { arrowFocus, GoCard, ShortcutSheet, useGoChord } from "./ShortcutHelp";
import { calendarShortcuts, isTyping, plannerShortcuts, type Destination, type PlannerEntry, type PlannerView } from "./shortcuts";
import { ActivityList } from "./ActivityList";
import { SearchEverything } from "./SearchEverything";
import { Sidebar } from "./Sidebar";
import { ListForm } from "./ListForm";
import { Habits, type HabitsHandle } from "./Habits";
import { Trash, type TrashHandle } from "./Trash";
import { Notes, type NotesHandle } from "./Notes";
import { SectionPicker } from "./SectionPicker";
import { useSectionDrag } from "./useSectionDrag";
import { manualOrder, slotForStep, slotNear, type Slot, type Step } from "./reorderModel";
import { editList, newLabel, newProject, newSection, renameSection, type ListForm as Form } from "./manageModel";
import { isFavourite, listToken, pathText, readSidebar, subProjects, toggleFavourite, writeSidebar, type Finding, type ListCounts, type ListRef, type SidebarChoices } from "./sidebarModel";
import { formatDay, type TaskMenu } from "./TaskProperties";
import { NotificationBell } from "./NotificationBell";
import { TaskView } from "./TaskView";
import { useUpdateStatus } from "./useUpdateStatus";
import { dueTimeText, timeText } from "./timeFormat";

type PlannerData = {
  today: string;
  earlier: PlanRow[];
  dueToday: PlanRow[];
  done: PlanRow[];
  upcoming: PlanRow[];
  inbox: PlanRow[];
  inboxSections: Heading[];
  upcomingTotal: number;
  inboxTotal: number;
  plannedMinutes: number;
  suggestions: CaptureSuggestions;
  timer: Running | null;
  calendar: CalendarData | null;
  counts: ListCounts;
  list: TaskList | null;
  schedule: Schedule;
  /** Empty when the account has no second workspace. */
  workspaces: WorkspaceInfo[];
  workspace: string;
};

/** What a read asks for besides the usual lists. */
type Wanted = ListRef | { kind: "anytime"; id: "" };

const ANYTIME: Wanted = { kind: "anytime", id: "" };
const MANUAL_KEY = "buddy.plannerManualOrder";
const FOLDED_KEY = "buddy.anytimeFolded";

function readFolded(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string" && key.startsWith("anytime:")) : []);
  } catch {
    return new Set();
  }
}

type TaskList = Wanted & {
  groups: { key: string; name: string; later: boolean; rows: PlanRow[] }[];
  open: number;
  done: number;
};

/** The last one is a project or a label from the sidebar. */
type View = PlannerView | "list";

const isFinding = (entry: PlannerEntry): entry is Finding => entry === "find" || entry === "projects" || entry === "labels";

type Group = {
  key: string;
  name: string;
  rows: PlanRow[];
  tone?: "late";
  closed?: boolean;
  /** A section of a project, which can be renamed and is shown even when empty. */
  section?: boolean;
  movable?: PlanRow[];
  /** A project's colour, beside its name. */
  color?: string | null;
};

type Toast = {
  /** A task put in another place of its list, and where it was. */
  placed?: { id: string; from: number; to: number; kind?: "label" | "section" };
  /** A task moved to another section, and where it was. */
  filed?: { row: PlanRow; back: string | null };
  text: string;
  undo?: PlanRow;
  back?: Placement;
  /** The record of a repeating date to open again. */
  reopen?: string;
  /** A task given its first date, to take it away again. */
  unplan?: PlanRow;
  /** A task in the Trash, to bring back. */
  trashed?: string;
  failed?: boolean;
};
/** A written change of place or length, as undoing it needs. */
type Placement = { first?: Change["first"]; range?: Change["range"]; row: PlanRow; from: Place; to: Place; length?: { from: number | null; to: number | null } };
type Written = { due: string | null };
type DateResult = { applied: boolean; record: { id: string; due: string | null } | null; seriesDue: string | null; progress: string | null };

/** What was moved to the Trash, a task with its subtasks. */
const trashedText = (count: number) => (count > 1 ? `Task and ${count - 1} ${count === 2 ? "subtask" : "subtasks"} moved to the Trash.` : "Task moved to the Trash.");

const STALE = "This task had changed elsewhere. Nothing was written.";

const LAST_MODE_KEY = "buddy.calendarMode";
/** Below this width seven columns are too narrow to read. */
const WEEK_WIDTH = 960;

const calendarMode = (view: View): CalendarMode | null =>
  (view === "agenda" || view === "day" || view === "week" || view === "month" || view === "quarter" || view === "plan" ? view : null);

function lastMode(): CalendarMode {
  const saved = localStorage.getItem(LAST_MODE_KEY);
  if (saved === "agenda") return saved;
  if (window.innerWidth < WEEK_WIDTH) return "day";
  return saved === "day" || saved === "month" || saved === "quarter" || saved === "plan" ? saved : "week";
}

const VIEWS: { id: View; key: string; name: string; icon: string }[] = [
  { id: "inbox", key: "i", name: "Inbox", icon: "M3.500 11.500 5.500 4h9l2 7.500V16h-13ZM3.500 11.500H7l1 2h4l1-2h3.500" },
  { id: "today", key: "t", name: "Today", icon: "M10 6.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM10 2.500v1.500M10 16v1.500M2.500 10H4M16 10h1.500M4.700 4.700l1 1M14.300 14.300l1 1M15.300 4.700l-1 1M5.700 14.300l-1 1" },
  { id: "upcoming", key: "u", name: "Upcoming", icon: "M3.500 10h12M11.500 6l4 4-4 4" },
  { id: "week", key: "w", name: "Calendar", icon: "M4 5.500h12V16H4ZM4 8.500h12M7 3.500v3M13 3.500v3" },
  { id: "anytime", key: "n", name: "Anytime", icon: "M10 3.500 17 7l-7 3.500L3 7ZM3.500 10.500 10 14l6.500-3.500M3.500 13.500 10 17l6.500-3.500" },
  { id: "habits", key: "h", name: "Habits", icon: "M15.500 8A6 6 0 0 0 5 6M4.500 12A6 6 0 0 0 15 14M5 2.800V6h3.200M15 17.200V14h-3.200" },
  { id: "notes", key: "e", name: "Notes", icon: "M5.500 3.500h7l3 3v10h-10ZM8 9h5M8 12h5" },
  { id: "trash", key: "x", name: "Trash", icon: "M4.500 6h11M8 6V4h4v2M6 6l.700 10h6.600L14 6M8.500 9v4M11.500 9v4" },
];

const CHECK = "M5.5 10.5l3 3 6-6.5";
const REFRESH_DELAY_MS = 400;
/** Coming back to the window does not read again before this long after the last read. */
const FOCUS_REFRESH_MS = 60_000;

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d={path} /></svg>;
}

function problem(reason: unknown, fallback: string): string {
  return typeof reason === "string" ? reason : fallback;
}

function dayName(date: string, today: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(year!, month! - 1, day);
  const long = value.toLocaleDateString("en", {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  });
  const short = formatDay(date);
  return short === "Tomorrow" ? `Tomorrow · ${long}` : long;
}

/** The read list, once it is the one asked for. */
const readList = (data: PlannerData | null, wanted: Wanted | null) =>
  (wanted && data?.list?.kind === wanted.kind && data.list.id === wanted.id ? data.list : null);

function groupsFor(view: View, data: PlannerData, wanted: Wanted | null): Group[] {
  // The calendar, Habits, and Notes read their own.
  if (calendarMode(view) || view === "habits" || view === "notes" || view === "trash") return [];
  if (view === "anytime") {
    const { projects } = data.suggestions;
    return (readList(data, wanted)?.groups ?? []).map((group) => ({
      key: group.key,
      name: pathText(projects, group.key) || group.name,
      color: projects.find((project) => project.id === group.key)?.color,
      rows: group.rows,
    }));
  }
  if (view === "list") {
    return (readList(data, wanted)?.groups ?? []).map((group) => ({ key: group.key, name: group.name, rows: group.rows, closed: group.later, section: wanted?.kind === "project" && !group.later && group.key !== "none" }));
  }
  if (view === "inbox") return inboxGroups(data.inbox, data.inboxSections).map((group) => ({ ...group, section: group.key !== "inbox" && group.key !== "none" }));
  if (view === "upcoming") {
    return byDay(data.upcoming).map(({ date, rows }) => ({ key: date, name: dayName(date, data.today), rows }));
  }
  return [
    { key: "earlier", name: "Earlier", rows: data.earlier, tone: "late", movable: movable(data.earlier, data.today) },
    { key: "today", name: "Today", rows: data.dueToday },
    { key: "done", name: "Done today", rows: data.done, closed: true },
  ];
}

function TimerChip({ timer, onOpen, onStop }: { timer: Running; onOpen: () => void; onStop: () => void }) {
  const time = useTimerClock(timer);
  return (
    <div className="planner-timer">
      <button type="button" className="planner-timer-task" onClick={onOpen}>
        <b>{time.text}{time.left && " left"}</b>
        <span>{timer.title}</span>
      </button>
      <button type="button" aria-label="Stop timer" title="Stop timer" onClick={onStop}><i aria-hidden="true" /></button>
    </div>
  );
}

export function Planner({ initialView, windowed = false, request = null, pinned, onTogglePin, onUnsaved, onQuickAdd, onSettings, onClose }: {
  initialView: PlannerEntry;
  /** In its own window, which the system moves and closes. */
  windowed?: boolean;
  /** A view asked for while the Planner is already open. */
  request?: { view: PlannerEntry } | null;
  pinned: boolean;
  onTogglePin: () => void;
  onUnsaved: (unsaved: boolean) => void;
  /** With a day or a list's name for the new line. */
  onQuickAdd: (context?: string) => void;
  onSettings: () => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<PlannerData | null>(null);
  const [update] = useUpdateStatus();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>(isFinding(initialView) || initialView === "workspaces" ? "today" : initialView);
  const [workspace, setWorkspace] = useState<string | null>(readWorkspace);
  const [activityOf, setActivityOf] = useState<string | null>(null);
  const [manual, setManual] = useState(() => localStorage.getItem(MANUAL_KEY) === "1");
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const [switching, setSwitching] = useState(initialView === "workspaces");
  const [list, setList] = useState<ListRef | null>(null);
  const asked: Wanted | null = view === "anytime" ? ANYTIME : list;
  const wantedList = useRef<Wanted | null>(null);
  wantedList.current = asked;
  /** Projects of Anytime shown whole. */
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const [sidebar, setSidebar] = useState(readSidebar);
  const chooseSidebar = (next: SidebarChoices) => {
    setSidebar(next);
    writeSidebar(next);
  };
  const [finding, setFinding] = useState<Finding | null>(isFinding(initialView) ? initialView : null);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(readFolded);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [toast, setToast] = useState<Toast | null>(null);
  /** `from` is the task a subtask was opened from, to go back to. */
  const [opened, setOpened] = useState<{ id: string; start?: TaskMenu | "title"; from?: string } | null>(null);
  const [dating, setDating] = useState<{ id: string; top: number; left: number; deadline: boolean } | null>(null);
  const [help, setHelp] = useState(false);
  const chord = useGoChord();
  const lastIndex = useRef(0);
  const [confirmMove, setConfirmMove] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  /** The task whose section is being chosen. */
  const [filing, setFiling] = useState<PlanRow | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const latestLoad = useRef(0);
  const mode = calendarMode(view);
  const [cursor, setCursor] = useState(() => isoDate(new Date()));
  const calendarRef = useRef<CalendarHandle>(null);
  const habitsRef = useRef<HabitsHandle>(null);
  const trashRef = useRef<TrashHandle>(null);
  const notesRef = useRef<NotesHandle>(null);
  const [wantedNote, setWantedNote] = useState<{ id: string } | null>(null);
  const [searching, setSearching] = useState(false);
  const [firstDay, setFirstDay] = useState(readFirstDay);
  const [dayMinutes, setDayMinutes] = useState(() => readDayHours() * 60);
  // Settings may change in the floating window while the Planner's own window is open.
  useEffect(() => {
    const again = () => {
      setFirstDay(readFirstDay());
      setDayMinutes(readDayHours() * 60);
    };
    window.addEventListener("focus", again);
    window.addEventListener("storage", again);
    return () => {
      window.removeEventListener("focus", again);
      window.removeEventListener("storage", again);
    };
  }, []);
  const [choices, setChoices] = useState(readViewChoices);
  const chooseView = (next: ViewChoices) => {
    setChoices(next);
    writeViewChoices(next);
  };
  /** The day whose week the Notes page lists under its calendar. */
  const [notesWeek, setNotesWeek] = useState<string | null>(null);
  const range = mode ? rangeFor(mode, cursor, firstDay, choices.planDays)
    : view === "notes" && notesWeek ? rangeFor("week", notesWeek, firstDay) : null;
  const wanted = useRef<{ from: string; to: string } | null>(null);
  wanted.current = range && { from: range.from, to: range.to };
  const holding = useRef(false);
  /** When the last read finished, to leave coming back to the window alone while it is recent. */
  const lastRead = useRef(0);
  /** `fresh` also reads project and label names again, for a refresh the user asked for. */
  const load = useCallback(async (fresh = false) => {
    const request = ++latestLoad.current;
    setLoading(true);
    try {
      const next = await invoke<PlannerData>("planner_load", { ...wanted.current, list: wantedList.current, workspace: workspaceRef.current, fresh });
      if (request !== latestLoad.current) return;
      // The server may have settled on another workspace than the one remembered.
      if (next.workspace && next.workspace !== workspaceRef.current) {
        workspaceRef.current = next.workspace;
        setWorkspace(next.workspace);
        writeWorkspace(next.workspace);
      }
      rememberWorkspaces(next.workspaces, next.workspace);
      setData(next);
      lastRead.current = Date.now();
      setError("");
    } catch (reason) {
      if (request === latestLoad.current) setError(problem(reason, "Could not load your tasks."));
    } finally {
      if (request === latestLoad.current) setLoading(false);
    }
  }, []);

  // Changes made elsewhere in the companion, and coming back to the window, read
  // the list again; several in a row read it once.
  useEffect(() => {
    let pending: number | undefined;
    const later = () => {
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        if (!holding.current) void load();
      }, REFRESH_DELAY_MS);
    };
    // Coming back to the window reads again only when the last read is not recent.
    const back = () => {
      if (Date.now() - lastRead.current >= FOCUS_REFRESH_MS) later();
    };
    void load();
    window.addEventListener("buddy-for-opentodo-planner", later);
    window.addEventListener("focus", back);
    return () => {
      window.clearTimeout(pending);
      window.removeEventListener("buddy-for-opentodo-planner", later);
      window.removeEventListener("focus", back);
    };
  }, [load]);

  // Another list, or another range of the calendar, is another read.
  const listKey = asked ? `${asked.kind} ${asked.id}` : "";
  const rangeKey = range ? `${range.from} ${range.to}` : listKey;
  const readRange = useRef(rangeKey);
  useEffect(() => {
    if (readRange.current === rangeKey) return;
    readRange.current = rangeKey;
    if (rangeKey) void load();
  }, [rangeKey, load]);

  useEffect(() => {
    if (mode) localStorage.setItem(LAST_MODE_KEY, mode);
  }, [mode]);

  // Another workspace is another read.
  const readWorkspaceChoice = useRef(workspace);
  useEffect(() => {
    if (readWorkspaceChoice.current === workspace) return;
    readWorkspaceChoice.current = workspace;
    void load();
  }, [workspace, load]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const workspaces = data?.workspaces ?? [];
  const everywhere = data?.workspace === ALL_WORKSPACES;
  const inWorkspace = workspaces.find((entry) => entry.id === data?.workspace);
  const calendarOff = inWorkspace?.calendar === false;
  const timersOff = inWorkspace?.timeTracking === false;
  const dated = view === "today" || view === "upcoming";
  const plain = data ? groupsFor(view, data, asked) : [];
  // Today and Upcoming share one manual order. Earlier and Done keep theirs.
  const dayGroup = (group: Group) => view === "upcoming" || group.key === "today";
  const groups = dated && manual ? plain.map((group) => (dayGroup(group) ? { ...group, rows: manualOrder(group.rows) } : group)) : plain;
  // Where a task of this list can be filed: a project's sections, or the Inbox's.
  const sections = view === "inbox" || (view === "list" && list?.kind === "project") ? groups.filter((group) => group.section) : [];
  const sectionChoices = sections.length === 0 ? [] : [{ id: null, name: "No section" }, ...sections.map((group) => ({ id: group.key, name: group.name }))];
  // Lists OpenTodo keeps in a manual order: the Inbox, projects, and labels. Anytime has a fixed order there.
  const canOrder = (group: Group) => (dated ? dayGroup(group) : view === "inbox" || view === "list");
  const orderable = new Set(groups.filter(canOrder).flatMap((group) => group.rows.map((row) => row.id)));
  const sectionDrag = useSectionDrag((id, section, near) => {
    const group = groups.find((entry) => entry.rows.some((item) => item.id === id));
    const row = group?.rows.find((item) => item.id === id);
    if (!group || !row) return;
    // Over a task of its own group is a new place; over another section is a new section.
    if (canOrder(group) && near && group.rows.some((item) => item.id === near.id) && (section === null || section === group.key)) {
      if (needManual()) return;
      const slot = slotNear(group.rows, id, near.id, near.after);
      if (slot) place(id, slot);
    } else if (section) fileUnder(row, section === "none" ? null : section);
  });
  const shown = readList(data, asked);
  useEffect(() => {
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...toggled].filter((key) => key.startsWith("anytime:")).slice(0, 500)));
  }, [toggled]);
  const groupKey = (group: Group) => `${view === "list" ? listKey : view}:${group.key}`;
  const isOpen = (group: Group) => toggled.has(groupKey(group)) === Boolean(group.closed);
  const part = (group: Group) => shortened(group.rows, view !== "anytime" || whole.has(group.key));
  const toggleWhole = (key: string) => setWhole((current) => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const visible = groups.flatMap((group) => (isOpen(group) ? part(group).shown : []));
  const everyRow: PlanRow[] = data
    ? [...data.earlier, ...data.dueToday, ...data.done, ...data.upcoming, ...data.inbox, ...(data.calendar?.tasks ?? []), ...(data.calendar?.repeats ?? []), ...(data.calendar?.deadlines ?? []), ...(data.list?.groups.flatMap((group) => group.rows) ?? [])]
    : [];

  const hold = (id: string, held: boolean) => setBusy((current) => {
    const next = new Set(current);
    if (held) next.add(id);
    else next.delete(id);
    return next;
  });

  const act = useCallback(async (id: string, work: () => Promise<Toast | null>, fallback: string) => {
    hold(id, true);
    try {
      const result = await work();
      if (result) setToast(result);
    } catch (reason) {
      setToast({ text: problem(reason, fallback), failed: true });
    } finally {
      await load();
      hold(id, false);
    }
  }, [load]);

  const setCompleted = (row: PlanRow, completed: boolean) => void act(row.id, async () => {
    const change = await invoke<{ applied: boolean; task: { completed: boolean; due: string | null }; progress: string | null; subtasks: number }>(
      "set_task_completed", { taskId: row.id, completed, expectedDue: row.due });
    if (!change.applied) return { text: "This task had changed elsewhere. Nothing was written." };
    if (!completed) return { text: "Task reopened." };
    if (change.progress) return { text: `Checked in: ${change.progress}.` };
    if (!change.task.completed) return { text: `Done. Next: ${change.task.due ? dueTimeText(change.task.due) : "no date"}. A series cannot be moved back.` };
    const text = change.subtasks > 0 ? `Task and ${change.subtasks} ${change.subtasks === 1 ? "subtask" : "subtasks"} completed.` : "Task completed.";
    return { text, undo: { ...row, due: change.task.due, completed: true } };
  }, "Could not update the task.");

  const trashTask = (id: string) => void act(id, async () => {
    const { count } = await invoke<{ count: number }>("delete_task", { taskId: id });
    return { text: trashedText(count), trashed: id };
  }, "Could not delete the task.");

  const toggleTimer = (row: PlanRow) => timersOff && data?.timer?.taskId !== row.id ? setToast({ text: "Time tracking is off in this workspace." }) : void act(row.id, async () => {
    const running = data?.timer?.taskId !== row.id;
    await invoke("set_task_timer", { taskId: row.id, running });
    return { text: running ? `Timer started on “${row.title}”.` : "Timer stopped." };
  }, "Could not switch the timer.");

  const setPriority = (row: PlanRow, priority: number) => void act(row.id, async () => {
    await invoke("update_task", { taskId: row.id, edit: { field: "priority", value: priority } });
    return { text: priority < 4 ? `Priority ${priority} on “${row.title}”.` : `Priority removed from “${row.title}”.` };
  }, "Could not change the priority.");

  const reschedule = (row: PlanRow, change: DueChange, deadline: boolean) => {
    setDating(null);
    const edit = deadline ? { field: "deadline", value: change.date ?? null }
      : change.date === null ? { field: "dueClear" }
      : change.date !== undefined ? { field: "dueDate", value: change.date }
        : change.time ? { field: "dueTime", value: change.time } : null;
    if (!edit) return;
    void act(row.id, async () => {
      await invoke("update_task", { taskId: row.id, edit });
      return { text: deadline ? "Deadline saved." : "Date saved." };
    }, "Could not change the date.");
  };

  const chooseManual = (on: boolean) => {
    setManual(on);
    localStorage.setItem(MANUAL_KEY, on ? "1" : "0");
  };
  // Positions are only a safe guide to a neighbour when the list is drawn in that order.
  const needManual = () => {
    if (!dated || manual) return false;
    chooseManual(true);
    setToast({ text: "Manual order is on: this list now follows the order set in OpenTodo. Move the task again." });
    return true;
  };

  const place = (id: string, slot: Slot) => {
    void act(id, async () => {
      const result = await invoke<{ from: number; to: number }>("place_task", { taskId: id, previous: slot.previous, next: slot.next });
      return { text: "Moved.", placed: { id, ...result } };
    }, "Could not move the task.");
  };

  // A label or a section moves between its neighbours the same way, and is put back the same way.
  const placeItem = (kind: "label" | "section", id: string, slot: Slot) => {
    void act(`${kind}:${id}`, async () => {
      const result = await invoke<{ from: number; to: number }>("place_item", { kind, id, previous: slot.previous, next: slot.next });
      return { text: "Moved.", placed: { id, kind, ...result } };
    }, "Could not move it.");
  };
  const sectionSlots = groups.filter((group) => group.section).map((group) => ({ id: group.key }));
  const sectionOrder = useSectionDrag((id, _section, near) => {
    const slot = near && slotNear(sectionSlots, id, near.id, near.after);
    if (slot) placeItem("section", id, slot);
  }, "slot");

  const reorder = (id: string, step: Step): boolean => {
    const group = groups.find((entry) => entry.rows.some((item) => item.id === id));
    if (!group || busy.has(id)) return true;
    if (!canOrder(group)) {
      setToast({ text: dated ? "Earlier and Done today keep their order." : "This list has a fixed order. Open the Inbox, a project, or a label to reorder." });
      return true;
    }
    if (needManual()) return true;
    const slot = slotForStep(group.rows, id, step);
    if (slot) place(id, slot);
    return true;
  };

  const fileUnder = (row: PlanRow, section: string | null) => {
    setFiling(null);
    const from = row.section ?? null;
    if (section === from) return;
    const name = sectionChoices.find((choice) => choice.id === section)?.name ?? "No section";
    void act(row.id, async () => {
      const applied = await invoke<boolean>("file_task", { taskId: row.id, expected: from, section });
      if (!applied) return { text: "This task had changed elsewhere. Nothing was written." };
      return { text: `Moved to ${name}.`, filed: { row: { ...row, section }, back: from } };
    }, "Could not move the task.");
  };

  const moveToToday = async (rows: PlanRow[]) => {
    if (!data) return;
    setConfirmMove(false);
    holding.current = true;
    let moved = 0;
    let failure = "";
    for (const row of rows) {
      hold(row.id, true);
      try {
        await invoke("update_task", { taskId: row.id, edit: { field: "dueDate", value: data.today } });
        moved += 1;
      } catch (reason) {
        failure = problem(reason, "Could not move a task.");
      }
    }
    holding.current = false;
    await load();
    setBusy(new Set());
    setToast(failure
      ? { text: `Moved ${moved} of ${rows.length}. ${failure}`, failed: true }
      : { text: `Moved ${moved} ${moved === 1 ? "task" : "tasks"} to today.` });
  };

  const writeMove = async ({ row, from, to, length, first, range }: Placement) => {
    const placing = from.day !== to.day || from.start !== to.start || first?.from !== first?.to;
    const starts = (row as Partial<CalendarTask>).starts;
    const change = await invoke<{ applied: boolean; task: Written }>("move_task", {
      taskId: row.id,
      expectedDue: row.due,
      date: placing ? to.day : null,
      time: placing && to.start !== null ? clock(to.start) : null,
      length: length ?? null,
      span: !placing ? null
        : range === "drop" ? { from: starts, days: null }
          : range === "make" && first ? { from: null, days: daysBetween(first.to, to.day) }
            : first && starts ? { from: starts, days: daysBetween(first.to, to.day) } : null,
    });
    return change.applied ? change.task.due : undefined;
  };

  const writeDate = (row: PlanRow, date: string, action: { kind: DateAction } | { kind: "move"; day: string; time: string | null }) =>
    invoke<DateResult>("change_date", { taskId: row.id, expectedDue: row.due, date, action });

  const changed = (from: Place, to: Place, length?: Placement["length"]) => {
    if (from.day === to.day && from.start === to.start) return length?.to ? `Length ${minutesText(length.to)}.` : "Length removed.";
    if (to.start === null && from.day === to.day) return "Time removed.";
    return `Moved to ${placeText(to)}.`;
  };

  const changeCalendar = ({ kind, task, from, to, length, first, range }: Change) => act(task.id, async () => {
    if (kind === "repeat") {
      const result = await writeDate(task, task.occurrence!, { kind: "move", day: to.day, time: to.start === null ? null : clock(to.start) });
      if (!result.applied) return { text: STALE };
      if (!result.record) return { text: "Date moved. The series moved on and cannot be moved back." };
      const row = { ...task, id: result.record.id, due: result.record.due, recurring: false };
      return { text: `This date only: ${changed(from, to)}`, back: { row, from, to } };
    }
    const due = await writeMove({ row: task, from, to, length, first, range });
    if (due === undefined) return { text: STALE };
    // The written start stays as far before the written due date.
    const starts = first && due ? addDays(due.slice(0, 10), -daysBetween(first.to, to.day)) : task.starts;
    const days = first && daysText({ first: first.to, last: to.day });
    const text = days ? `${range === "make" ? "Now" : "Moved to"} ${days}.` : changed(from, to, length);
    return { text, back: { row: { ...task, due, starts }, from, to, length, first, range } };
  }, "Could not make the change.");

  const planTask = (row: PlanRow, day: string, start: number | null = null) => act(row.id, async () => {
    const due = await writeMove({ row, from: { day: "", start: null }, to: { day, start } });
    if (due === undefined) return { text: STALE };
    return { text: `Planned for ${placeText({ day, start }).replace(", any time", "")}.`, unplan: { ...row, due } };
  }, "Could not plan the task.");

  const changeOneDate = (task: CalendarTask, action: DateAction) => void act(task.id, async () => {
    const result = await writeDate(task, task.occurrence!, { kind: action });
    if (!result.applied) return { text: STALE };
    if (result.progress) return { text: `Checked in: ${result.progress}.` };
    const done = action === "complete" ? "completed" : "skipped";
    if (result.record) return { text: `Date ${done}.`, reopen: result.record.id };
    return { text: `Date ${done}. Next: ${result.seriesDue ? dueTimeText(result.seriesDue) : "no date"}. A series cannot be moved back.` };
  }, "Could not change this date.");

  const openDates = (row: PlanRow, anchor: HTMLElement, deadline = false) => {
    if (row.recurring && !deadline) {
      setToast({ text: "Change the dates of a repeating task in OpenTodo." });
      return;
    }
    const box = anchor.getBoundingClientRect();
    setDating({ id: row.id, top: box.bottom + 4, left: Math.max(8, box.right - 280), deadline });
  };

  // Keeps the calendar inside the window, above the row when there is no room below.
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!popover || !dating) return;
    const height = popover.offsetHeight;
    popover.style.top = `${Math.max(8, Math.min(dating.top, window.innerHeight - height - 8))}px`;
  }, [dating]);

  const openUpdate = () => {
    void invoke("open_update_page")
      .then(onClose)
      .catch((reason: unknown) => setToast({ text: problem(reason, "Could not open the download page."), failed: true }));
  };

  const openApp = () => {
    void invoke("open_configured_pwa")
      .then(onClose)
      .catch((reason: unknown) => setToast({ text: problem(reason, "Could not open OpenTodo."), failed: true }));
  };

  const openInWeb = (taskId: string) => {
    void invoke("open_task_in_pwa", { taskId })
      .then(onClose)
      .catch(() => setToast({ text: "Could not open the task in OpenTodo.", failed: true }));
  };

  const closeTask = useCallback(() => {
    setOpened((current) => (current?.from ? { id: current.from } : null));
    void load();
  }, [load]);

  const changeView = (next: View) => {
    setList(null);
    // The Plan and the Agenda look ahead from today.
    if (next === "plan" || next === "agenda") setCursor(data?.today ?? isoDate(new Date()));
    setView(next);
    setSelected(null);
    setDating(null);
    setConfirmMove(false);
  };

  // A workspace that turned the calendar off, and All workspaces, offer fewer views.
  useEffect(() => {
    if (!data) return;
    const away = (calendarOff && mode) || (everywhere && !allowedInAll(view));
    if (away) changeView("today");
    // Only a new read of the workspace can move the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.workspace, calendarOff]);

  const chooseWorkspace = (id: string) => {
    setSwitching(false);
    if (id === workspaceRef.current) return;
    workspaceRef.current = id;
    writeWorkspace(id);
    setWorkspace(id);
    // A list of the workspace left is not in the next one.
    if (view === "list" || (id === ALL_WORKSPACES && !allowedInAll(view))) changeView("today");
  };

  // A row is always selected, so that keys act at once; when it leaves the list
  // its neighbour takes over.
  const visibleKey = visible.map((row) => row.id).join(" ");
  useEffect(() => {
    const index = visible.findIndex((row) => row.id === selected);
    if (index >= 0) lastIndex.current = index;
    else if (visible.length > 0) setSelected(visible[Math.min(lastIndex.current, visible.length - 1)]!.id);
  }, [selected, visibleKey]);

  const select = (id: string) => {
    setSelected(id);
    document.getElementById(`plan-${id}`)?.scrollIntoView({ block: "nearest" });
  };

  const goTo = (to: Destination) => {
    chord.cancel();
    if (to === "settings") onSettings();
    else if (to === "workspaces") {
      if (workspaces.length > 1) setSwitching(true);
      else setToast({ text: "This account has one workspace." });
    } else if (isFinding(to)) setFinding(to);
    else changeView(to);
  };

  const goToRef = useRef(goTo);
  goToRef.current = goTo;
  useEffect(() => {
    // An open drawing or task is left alone.
    if (request && !notesRef.current?.drawing()) goToRef.current(request.view);
  }, [request]);

  const editOpenList = () => {
    if (data && list) setForm(editList(data.suggestions, list.kind, list.id));
  };
  // The first workspace is the default one.
  const otherWorkspace = data && workspaces.length > 1 && data.workspace !== workspaces[0]?.id ? data.workspace : undefined;
  const savedList = (made: Form, id: string, archived: boolean) => {
    setForm(null);
    if (archived) changeView("today");
    else if (!made.id && made.title === "New project" && !otherWorkspace) openList({ kind: "project", id });
    else if (!made.id && made.title === "New label") openList({ kind: "label", id });
    void load();
  };

  const openList = (next: ListRef) => {
    changeView("list");
    setList(next);
    setFinding(null);
    lastIndex.current = 0;
    (document.activeElement as HTMLElement | null)?.blur();
  };

  /** Quick Add, filing into the list in view. */
  const addTask = () => onQuickAdd(list && data ? listToken(data.suggestions, list) : undefined);

  const undo = () => {
    const { undo: row, back, reopen, unplan, filed, trashed, placed } = toast ?? {};
    if (trashed) {
      setToast(null);
      void act(trashed, async () => {
        await invoke("restore_task", { taskId: trashed });
        return { text: "Task restored." };
      }, "Could not restore the task.");
      return;
    }
    if (placed) {
      setToast(null);
      void act(placed.id, async () => {
        const applied = placed.kind
          ? await invoke<boolean>("restore_item", { kind: placed.kind, id: placed.id, expected: placed.to, position: placed.from })
          : await invoke<boolean>("restore_position", { taskId: placed.id, expected: placed.to, position: placed.from });
        return { text: applied ? "Moved back." : "This task had changed elsewhere. Nothing was written." };
      }, "Could not move the task back.");
      return;
    }
    if (filed) {
      setToast(null);
      void act(filed.row.id, async () => {
        const applied = await invoke<boolean>("file_task", { taskId: filed.row.id, expected: filed.row.section ?? null, section: filed.back });
        return { text: applied ? "Moved back." : "This task had changed elsewhere. Nothing was written." };
      }, "Could not move the task back.");
      return;
    }
    if (!row && !back && !reopen && !unplan) return;
    setToast(null);
    if (row) setCompleted(row, false);
    else if (unplan) {
      void act(unplan.id, async () => {
        const change = await invoke<{ applied: boolean }>("unplan_task", { taskId: unplan.id, expectedDue: unplan.due });
        return { text: change.applied ? "Date removed." : STALE };
      }, "Could not undo.");
    }
    else if (reopen) {
      void act(reopen, async () => {
        await invoke("reopen_date", { taskId: reopen });
        return { text: "Date reopened." };
      }, "Could not undo.");
    }
    else if (back) {
      void act(back.row.id, async () => {
        const length = back.length && { from: back.length.to, to: back.length.from };
        const range = back.range === "make" ? "drop" as const : undefined;
        const first = range ? undefined : back.first && { from: back.first.to, to: back.first.from };
        const due = await writeMove({ row: back.row, from: back.to, to: back.from, length, first, range });
        if (due === undefined) return { text: STALE };
        if (range) return { text: `Back to one day, ${placeText(back.from)}.` };
        const placed = back.from.day !== back.to.day || back.from.start !== back.to.start;
        if (back.first) return { text: `Moved back to ${daysText({ first: back.first.from, last: back.from.day })}.` };
        return { text: placed ? `Moved back to ${placeText(back.from)}.` : "Length put back." };
      }, "Could not undo the change.");
    }
  };

  const rowKey = (event: KeyboardEvent, row: PlanRow): boolean => {
    if (busy.has(row.id)) return false;
    const anchor = () => document.querySelector<HTMLElement>(`#plan-${CSS.escape(row.id)} .plan-date`)
      ?? document.getElementById(`plan-${row.id}`)
      ?? document.getElementById(`plan-deadline-${row.id}`);
    if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) setOpened({ id: row.id });
    else if (event.key === "c") setCompleted(row, !row.completed);
    else if (event.key === "y") toggleTimer(row);
    else if (["1", "2", "3", "4"].includes(event.key)) setPriority(row, Number(event.key));
    else if (event.key === "s" || event.key === "d") {
      const button = anchor();
      if (button && !row.completed) openDates(row, button, event.key === "d");
    } else if (event.key === "L") setOpened({ id: row.id, start: "label" });
    else if (event.key === "m") setOpened({ id: row.id, start: "project" });
    else if (event.key === "F2") setOpened({ id: row.id, start: "title" });
    else if (event.key === "Delete" || event.key === "Backspace") trashTask(row.id);
    else return false;
    return true;
  };

  useEffect(() => {
    // An open task handles its own keys.
    if (opened || searching) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || switching || notesRef.current?.drawing()) return;
      const modifier = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const index = visible.findIndex((row) => row.id === selected);
      const calendar = mode ? calendarRef.current : null;
      const row = mode ? calendar?.selectedRow() : visible[index];
      if (help) {
        if (event.key === "Escape" || event.key === "?") setHelp(false);
        else if (modifier) return;
      } else if (form || filing) {
        if (event.key !== "Escape") return;
        setForm(null);
        setFiling(null);
      } else if (dating || confirmMove) {
        if (event.key !== "Escape") return;
        setDating(null);
        setConfirmMove(false);
      } else if (event.key === "Escape") {
        if (chord.pending) chord.cancel();
        // In its own window, Escape never leaves the Planner.
        else if (!calendar?.cancel() && !habitsRef.current?.cancel() && !trashRef.current?.cancel() && !windowed) onQuickAdd();
      } else if (modifier) {
        if (key === "d" && row) setCompleted(row, !row.completed);
        else if (key === "t" && row) toggleTimer(row);
        else if (key === "n") addTask();
        else if (key === "k") setSearching(true);
        else if (key === "o" && view === "notes") notesRef.current?.openInWeb();
        else if (key === "s" && view === "notes") notesRef.current?.save();
        else if (key === "r") void load(true);
        // Undo in a text field is the field's own.
        else if (key === "z" && isTyping(event.target)) return;
        else if (key === "z" && (toast?.undo || toast?.back || toast?.reopen || toast?.unplan || toast?.filed || toast?.trashed || toast?.placed)) undo();
        else return;
      // Alt with Shift and an arrow changes the first day of a task on the calendar.
      } else if (event.altKey && !mode && !isTyping(event.target) && (event.key === "ArrowUp" || event.key === "ArrowDown") && row) {
        reorder(row.id, event.key === "ArrowUp" ? (event.shiftKey ? "top" : "up") : (event.shiftKey ? "bottom" : "down"));
      } else if ((event.altKey && !(mode && event.shiftKey && event.key.startsWith("Arrow"))) || isTyping(event.target)) return;
      // A move in progress takes every key, "g" included.
      else if (calendar?.moving()) calendar.handle(event);
      else if (chord.handle(event, goTo)) return;
      // Back to the sidebar, on the view that is open.
      else if (event.key === "h" && !modifier && focusSidebar()) { /* handled */ }
      else if (mode) {
        if (event.key === "?") setHelp(true);
        else if (!calendar?.handle(event)) return;
      } else if (view === "habits" || view === "notes" || view === "trash") {
        const page = view === "habits" ? habitsRef.current : view === "trash" ? trashRef.current : notesRef.current;
        if (event.key === "?") setHelp(true);
        else if (event.key === "q") addTask();
        else if (event.key === "[") chooseSidebar({ ...sidebar, hidden: !sidebar.hidden });
        else if (!page?.handle(event)) return;
      } else if (["ArrowDown", "ArrowUp", "j", "k"].includes(event.key)) {
        const down = event.key === "ArrowDown" || event.key === "j";
        const next = index < 0 ? 0 : index + (down ? 1 : -1);
        const target = visible[Math.max(0, Math.min(next, visible.length - 1))];
        if (target) select(target.id);
      } else if (event.key === "q") addTask();
      else if (event.key === "[") chooseSidebar({ ...sidebar, hidden: !sidebar.hidden });
      else if (event.key === "?") setHelp(true);
      else if (event.key === "f" && view === "list" && list) chooseSidebar(toggleFavourite(sidebar, list));
      else if (event.key === "e" && view === "list" && list) editOpenList();
      else if (event.key === "i" && view === "list" && list?.kind === "project") setActivityOf(list.id);
      else if (event.key === "S" && view === "list" && list?.kind === "project") setForm(newSection(list.id));
      else if (event.key === "M" && row && sectionChoices.length > 1) setFiling(row);
      else if (event.key === "+" && view === "anytime") {
        const group = groups.find((entry) => entry.rows.some((item) => item.id === selected));
        if (!group || group.rows.length <= SHORT_LIST) return;
        // Shortening keeps the selection on a row that stays.
        if (whole.has(group.key) && group.rows.findIndex((item) => item.id === selected) >= SHORT_LIST) select(group.rows[SHORT_LIST - 1]!.id);
        toggleWhole(group.key);
      } else if (!row || !rowKey(event, row)) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  const counts: Record<View, number> = {
    today: data ? data.earlier.length + data.dueToday.length : 0,
    upcoming: data?.upcomingTotal ?? 0,
    anytime: 0,
    trash: 0,
    habits: 0,
    notes: 0,
    inbox: data?.inboxTotal ?? 0,
    agenda: 0,
    day: 0,
    week: 0,
    month: 0,
    quarter: 0,
    plan: 0,
    list: 0,
  };

  const summary = () => {
    if (!data) return "";
    if (view === "upcoming") return `${data.upcomingTotal} ${data.upcomingTotal === 1 ? "task" : "tasks"} ahead`;
    if (view === "inbox") return `${data.inboxTotal} ${data.inboxTotal === 1 ? "task" : "tasks"} to sort`;
    if (view === "anytime") {
      if (!shown) return "";
      return `${shown.open} ${shown.open === 1 ? "task" : "tasks"} with no date${groups.length > 1 ? ` · ${groups.length} lists` : ""}`;
    }
    if (view === "list") {
      if (!shown) return "";
      const path = shown.kind === "project" && data.suggestions.projects.find((project) => project.id === shown.id)?.parentId
        ? pathText(data.suggestions.projects, shown.id) : null;
      return [path, `${shown.open} open`, shown.done > 0 ? `${shown.done} done` : null].filter(Boolean).join(" · ");
    }
    const [year, month, day] = data.today.split("-").map(Number);
    return [
      new Date(year!, month! - 1, day).toLocaleDateString("en", { weekday: "long", month: "short", day: "numeric" }),
      data.plannedMinutes > 0 ? `${minutesText(data.plannedMinutes)} planned` : null,
      data.done.length > 0 ? `${data.done.length} done` : null,
    ].filter(Boolean).join(" · ");
  };

  const listed = groups.flatMap((group) => group.rows);
  const hidden = !data ? 0
    : view === "upcoming" ? data.upcomingTotal - data.upcoming.length
      : view === "inbox" ? data.inboxTotal - data.inbox.length
        : shown ? shown.open - listed.length : 0;
  const listEntry = list && data
    ? (list.kind === "project" ? data.suggestions.projects : data.suggestions.labels).find((entry) => entry.id === list.id)
    : undefined;
  const title = view === "list" ? listEntry?.name ?? "" : VIEWS.find((item) => item.id === view)?.name ?? "";
  const children = list?.kind === "project" && data ? subProjects(data.suggestions.projects, list.id) : [];
  const datingRow = dating ? everyRow.find((row) => row.id === dating.id) : undefined;

  // A column nothing in this view fills gives its room to the titles.
  const column = (used: (row: PlanRow) => unknown, width: number) => (listed.some(used) ? `${width}px` : "0px");
  const columns = {
    "--time": column((row) => row.time, 42),
    "--project": view === "inbox" || view === "list" || view === "anytime" ? "0px" : column((row) => row.project, 118),
    "--labels": column((row) => row.labels.length > 0, 140),
    "--estimate": column((row) => row.estimate, 52),
  } as React.CSSProperties;

  const renderRow = (row: PlanRow) => {
    const draggable = (sectionChoices.length > 1 || orderable.has(row.id)) && !busy.has(row.id);
    const near = sectionDrag.drag?.near?.id === row.id && sectionDrag.drag.id !== row.id ? sectionDrag.drag.near : null;
    const late = !row.completed && data !== null && row.date !== null && row.date < data.today;
    const timed = data?.timer?.taskId === row.id;
    const dueDay = row.due?.slice(0, 10) ?? null;
    return (
      <li
        key={row.id}
        id={`plan-${row.id}`}
        className="plan-row"
        data-row={row.id}
        data-drop-before={(near && !near.after) || undefined}
        data-drop-after={near?.after || undefined}
        data-selected={row.id === selected || undefined}
        style={row.depth ? { "--depth": Math.min(row.depth, 4) } as React.CSSProperties : undefined}
        data-nested={row.depth ? true : undefined}
        data-completed={row.completed || undefined}
        data-busy={busy.has(row.id) || undefined}
        data-dragged={sectionDrag.drag?.id === row.id || undefined}
        onMouseMove={() => { if (selected !== row.id) setSelected(row.id); }}
      >
        <button
          type="button"
          className="tray-check"
          data-hue={PRIORITY_HUES[row.priority - 1]}
          data-priority={row.priority}
          aria-label={`${row.completed ? "Reopen" : "Complete"} ${row.title}`}
          title={`${row.completed ? "Reopen" : "Complete"} (c)`}
          disabled={busy.has(row.id)}
          onClick={() => setCompleted(row, !row.completed)}
        >
          <Icon path={CHECK} />
        </button>
        <span className="plan-time" data-late={late || undefined}>{row.time && timeText(row.time)}</span>
        <button type="button" className="plan-title" {...(draggable ? sectionDrag.handlers(row.id) : {})} onClick={() => setOpened({ id: row.id })}>
          <span>
            {row.title}
            {row.recurring && <i title="Repeats" aria-label="Repeats">↻</i>}
            {row.hasDescription && <i title="Has a description" aria-label="Has a description">≡</i>}
            {row.subtasks && <i className="plan-progress" title={`${row.subtasks.done} of ${row.subtasks.total} subtasks done`} aria-label={`${row.subtasks.done} of ${row.subtasks.total} subtasks done`}>{row.subtasks.done}/{row.subtasks.total}</i>}
          </span>
          {(row.deadline || row.subtask) && (
            <small>{[row.subtask ? "Subtask" : null, row.deadline ? `Deadline ${formatDay(row.deadline)}` : null].filter(Boolean).join(" · ")}</small>
          )}
        </button>
        <span className="plan-project">
          {everywhere ? (
            <span className="ws-tag">
              <Face workspace={workspaceOf(workspaces, row.workspace ?? null) ?? null} size={16} />
              <span>{row.project ?? workspaceOf(workspaces, row.workspace ?? null)?.name ?? ""}</span>
            </span>
          ) : row.project && view !== "inbox" && view !== "list" && view !== "anytime" && (
            <>
              <i aria-hidden="true" style={row.projectColor?.startsWith("#") ? { background: row.projectColor } : undefined} />
              <span>{row.project}</span>
            </>
          )}
        </span>
        <span className="plan-labels">
          {row.labels.slice(0, 2).map((label) => (
            <em key={label.name} style={label.color?.startsWith("#") ? { "--hue": label.color } as React.CSSProperties : undefined}>{label.name}</em>
          ))}
          {row.labels.length > 2 && <small>+{row.labels.length - 2}</small>}
        </span>
        <span className="plan-estimate">{row.estimate ? minutesText(row.estimate) : ""}</span>
        <button
          type="button"
          className="plan-date"
          data-late={late || undefined}
          data-empty={!dueDay || undefined}
          disabled={row.completed || busy.has(row.id)}
          aria-label={`Change the date of ${row.title}`}
          title="Change the date (s)"
          onClick={(event) => openDates(row, event.currentTarget)}
        >
          <Icon path="M4 5.500h12V16H4ZM4 8.500h12M7 3.500v3M13 3.500v3" />
          {dueDay && <span>{formatDay(dueDay)}</span>}
        </button>
        <button
          type="button"
          className="plan-timer"
          style={timersOff && !timed ? { visibility: "hidden" } : undefined}
          data-timed={timed || undefined}
          disabled={busy.has(row.id) || (row.completed && !timed)}
          aria-label={`${timed ? "Stop" : "Start"} the timer on ${row.title}`}
          title={`${timed ? "Stop" : "Start"} timer (y)`}
          onClick={() => toggleTimer(row)}
        >
          <Icon path={timed ? "M6.500 6.500h7v7h-7z" : "M7.500 5.500 14 10l-6.500 4.500Z"} />
        </button>
      </li>
    );
  };

  const empty = view === "list"
    ? { title: "Nothing open", text: `Press q to add a task ${list?.kind === "label" ? "with this label" : "to this project"}.` }
    : view === "anytime"
    ? { title: "Nothing waiting", text: "Tasks without a date appear here." }
    : view === "today"
    ? { title: "All clear", text: "Nothing overdue and nothing left for today." }
    : view === "upcoming"
      ? { title: "Nothing ahead", text: "Tasks with a later date or deadline appear here." }
      : { title: "Inbox zero", text: "Tasks without a project appear here." };

  const actions = (
    <>
      {data?.timer && (
        <TimerChip
          timer={data.timer}
          onOpen={() => {
            if (everyRow.some((row) => row.id === data.timer!.taskId)) setOpened({ id: data.timer!.taskId });
            else setToast({ text: "The timed task is not in these lists. Find it with >f in Quick Add." });
          }}
          onStop={() => void act(data.timer!.taskId, async () => {
            await invoke("set_task_timer", { taskId: data.timer!.taskId, running: false });
            return { text: "Timer stopped." };
          }, "Could not stop the timer.")}
        />
      )}
      {dated && (
        <button type="button" className="planner-order" aria-pressed={manual} title={manual ? "Following the manual order. Switch back to date and priority." : "Ordered by date and priority. Switch to the manual order."} onClick={() => chooseManual(!manual)}>
          {manual ? "Manual order" : "By date"}
        </button>
      )}
      <button type="button" className="planner-refresh" data-loading={loading || undefined} aria-label="Refresh" title={`Refresh (${MOD_KEY}R)`} onClick={() => void load(true)}>
        <Icon path="M15.500 8A6 6 0 1 0 16 11M15.800 4v4.200h-4.200" />
      </button>
      {!windowed && <PageButtons pinned={pinned} onTogglePin={onTogglePin} onClose={onClose} />}
    </>
  );

  // Tabbing into the sidebar, the arrows go on from there instead of moving the
  // list behind it. After a click they stay the list's, as they were.
  const sidebarArrows = (event: ReactKeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || isTyping(target) || !target.matches(":focus-visible") || target.closest("[role=menu], [role=listbox]")) return;
    arrowFocus(event);
  };

  const focusSidebar = () => {
    const nav = document.querySelector<HTMLElement>(".planner-nav");
    const button = nav?.querySelector<HTMLElement>("[aria-current=page]") ?? nav?.querySelector<HTMLElement>(".planner-view");
    button?.focus();
    return Boolean(button);
  };

  // Opening a view or a list from the keyboard hands the arrows back to it.
  const leaveSidebar = (event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (event.detail === 0 && target.closest(".planner-view, .side-row")) target.closest("button")?.blur();
  };

  const failure = error && (
    <p className="planner-error" role="alert">
      {error} <button type="button" onClick={() => void load(true)}>Try again</button>
    </p>
  );

  return (
    <div className="planner" data-sidebar={sidebar.hidden && !finding ? "hidden" : undefined}>
      {sidebar.hidden && !finding ? (
        <nav className="planner-rail" aria-label="Planner views" data-tauri-drag-region>
          <button type="button" aria-label="Show the sidebar" title="Show the sidebar ([)" onClick={() => chooseSidebar({ ...sidebar, hidden: false })}>
            <Icon path="M3.500 4.500h13v11h-13ZM8 4.500v11" />
          </button>
        </nav>
      ) : (
      <nav className="planner-nav" aria-label="Planner views" data-tauri-drag-region onKeyDown={sidebarArrows} onClick={leaveSidebar}>
        {workspaces.length > 1 && data && (
          <WorkspaceSwitcher workspaces={workspaces} current={data.workspace} open={switching} onOpen={setSwitching} onChoose={chooseWorkspace} />
        )}
        <Sidebar
          suggestions={everywhere ? null : data?.suggestions ?? null}
          counts={everywhere ? null : data?.counts ?? null}
          current={list}
          choices={sidebar}
          finding={finding}
          onChoose={chooseSidebar}
          onOpen={openList}
          onFinding={setFinding}
          onNew={(kind) => data && setForm(kind === "project" ? newProject(otherWorkspace !== undefined) : newLabel(data.suggestions, otherWorkspace))}
          onPlaceLabel={(id, slot) => placeItem("label", id, slot)}
        >
          <button type="button" className="planner-add" onClick={addTask}>
            <Icon path="M10 4v12M4 10h12" />
            <span>Add task</span>
            <kbd>q</kbd>
          </button>
          <button type="button" className="planner-view" title={`Search (${MOD_KEY}K)`} onClick={() => setSearching(true)}>
            <Icon path="M9 3.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11ZM13 13l4 4" />
            <span>Search</span>
            <kbd>{MOD_KEY}K</kbd>
          </button>
          {VIEWS.filter((item) => !(everywhere && !allowedInAll(item.id)) && !(calendarOff && item.id === "week")).map((item) => (
            <button type="button" key={item.id} className="planner-view" aria-current={view === item.id || (item.id === "week" && mode) ? "page" : undefined} title={`${item.name} (g ${item.key})`} onClick={() => changeView(item.id === "week" ? lastMode() : item.id)}>
              <Icon path={item.icon} />
              <span>{item.name}</span>
              <kbd>g {item.key}</kbd>
              {counts[item.id] > 0 && <b data-late={item.id === "today" && (data?.earlier.length ?? 0) > 0 || undefined}>{counts[item.id]}</b>}
            </button>
          ))}
        </Sidebar>
        {data && !calendarOff && <NowNext schedule={data.schedule} hidden={readHidden()} onOpen={() => changeView("agenda")} />}
        {update?.available && (
          <button type="button" className="planner-view planner-update" title={`Download Buddy ${update.available}`} onClick={openUpdate}>
            <Icon path="M10 3v9M6.5 8.5 10 12l3.500-3.500M4 16h12" />
            <span>Update available</span>
          </button>
        )}
        <div className="side-foot">
          <button type="button" aria-label="Shortcuts" title="Shortcuts (?)" onClick={() => setHelp(true)}>
            <Icon path="M3 6h14v8H3ZM6 9h.01M9 9h.01M12 9h.01M14 9h.01M7 11.500h6" />
          </button>
          <NotificationBell onOpenTask={(id) => setOpened({ id })} />
          <button type="button" aria-label="Open OpenTodo" title="Open OpenTodo" onClick={openApp}>
            <Icon path="M8 4H4v12h12v-4M11 4h5v5M16 4l-7 7" />
          </button>
          <button type="button" aria-label="Settings" title="Settings (g s)" onClick={onSettings}>
            <Icon path="M3.500 6h6M14 6h2.500M3.500 14h2.500M10.500 14h6M11.800 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM8.200 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />
          </button>
          <button type="button" aria-label="Hide the sidebar" title="Hide the sidebar ([)" onClick={() => chooseSidebar({ ...sidebar, hidden: true })}>
            <Icon path="M3.500 4.500h13v11h-13ZM8 4.500v11M13.500 8l-2 2 2 2" />
          </button>
        </div>
      </nav>
      )}

      {mode ? (
        <Calendar
          ref={calendarRef}
          data={data?.calendar ?? null}
          today={data?.today ?? isoDate(new Date())}
          mode={mode}
          cursor={cursor}
          late={data?.earlier.length ?? 0}
          done={data?.done.length ?? 0}
          loading={loading}
          busy={busy}
          actions={actions}
          alert={failure}
          onMode={changeView}
          onCursor={(day) => {
            setDating(null);
            setCursor(day);
          }}
          onOpen={(id) => setOpened({ id })}
          onOpenInWeb={openInWeb}
          onRowKey={rowKey}
          onComplete={(row) => setCompleted(row, !row.completed)}
          onChange={changeCalendar}
          onDate={changeOneDate}
          firstDay={firstDay}
          choices={choices}
          onChoose={chooseView}
          inbox={data?.inbox ?? []}
          onPlan={planTask}
          dayMinutes={dayMinutes}
          onAdd={onQuickAdd}
          onMessage={(text) => setToast({ text })}
        />
      ) : view === "notes" ? (
        <Notes
          ref={notesRef}
          stamp={data}
          projects={new Set(data?.suggestions.projects.map((project) => project.id))}
          suggestions={data?.suggestions ?? null}
          workspace={workspaces.length > 1 ? data?.workspace ?? null : null}
          inDefault={otherWorkspace === undefined}
          actions={actions}
          alert={failure}
          onMessage={(text, failed) => setToast({ text, failed })}
          onWeek={setNotesWeek}
          pinned={pinned}
          onUnsaved={onUnsaved}
          initial={wantedNote}
          onOpenTask={(id) => setOpened({ id })}
          onOpenProject={(id) => openList({ kind: "project", id })}
          week={calendarOff ? null : {
            data: data?.calendar ?? null,
            busy,
            onAdd: onQuickAdd,
            onComplete: (row) => setCompleted(row, !row.completed),
            onOpenTask: (id) => setOpened({ id }),
            onShow: (to, day) => {
              setCursor(day);
              changeView(to);
            },
          }}
        />
      ) : view === "trash" ? (
        <Trash
          ref={trashRef}
          stamp={data}
          actions={actions}
          alert={failure}
          onChanged={() => void load()}
          onMessage={(text, failed) => setToast({ text, failed })}
        />
      ) : view === "habits" ? (
        <Habits
          ref={habitsRef}
          stamp={data}
          projects={new Set(data?.suggestions.projects.map((project) => project.id))}
          narrowed={workspaces.length > 1}
          inDefault={otherWorkspace === undefined}
          actions={actions}
          alert={failure}
          onChanged={() => void load()}
          onMessage={(text, failed) => setToast({ text, failed })}
        />
      ) : (
      <main className="planner-main" onScroll={() => setDating(null)}>
        <div className="planner-content" style={columns}>
          <header className="planner-header" data-tauri-drag-region>
            <div data-tauri-drag-region>
              <h1 data-tauri-drag-region>
                {title}
                {view === "list" && list && listEntry && (
                  <button
                    type="button"
                    className="planner-favourite"
                    aria-pressed={isFavourite(sidebar, list)}
                    aria-label="Favourite"
                    title={`${isFavourite(sidebar, list) ? "Remove from Favourites" : "Add to Favourites"} (f)`}
                    onClick={() => chooseSidebar(toggleFavourite(sidebar, list))}
                  >
                    {isFavourite(sidebar, list) ? "★" : "☆"}
                  </button>
                )}
                {view === "list" && list && listEntry && (
                  <button type="button" className="planner-favourite" aria-label="Edit" title="Edit (e)" onClick={editOpenList}>✎</button>
                )}
                {view === "list" && list?.kind === "project" && listEntry && (
                  <button type="button" className="planner-favourite" aria-label="Activity" title="Activity (i)" onClick={() => setActivityOf(list.id)}>
                    <Icon path="M10 5.500V10l3 2M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z" />
                  </button>
                )}
              </h1>
              <p data-tauri-drag-region>
                {summary()}
                {view === "today" && data && data.earlier.length > 0 && <em>{data.earlier.length} late</em>}
              </p>
            </div>
            {actions}
          </header>

          {failure}

          {children.length > 0 && (
            <div className="plan-children" aria-label="Sub-projects">
              {children.map((child) => (
                <button type="button" key={child.id} onClick={() => openList({ kind: "project", id: child.id })}>
                  <i className="side-dot" style={child.color?.startsWith("#") ? { "--hue": child.color } as React.CSSProperties : undefined} aria-hidden="true" />
                  {child.name}
                </button>
              ))}
            </div>
          )}

          {!data || ((view === "list" || view === "anytime") && !shown) ? (!error && <p className="planner-loading">Loading your tasks…</p>)
            : groups.every((group) => group.rows.length === 0 && !group.section) ? (
              <div className="tray-empty planner-empty">
                <span className="tray-empty-mark"><Icon path={CHECK} /></span>
                <strong>{empty.title}</strong>
                <p>{empty.text}</p>
              </div>
            ) : groups.filter((group) => group.rows.length > 0 || group.section).map((group) => (
              <section className="plan-group" key={group.key} data-section={group.section || group.key === "none" ? group.key : undefined} data-drop={sectionDrag.drag?.over === group.key || undefined}>
                {group.key !== "inbox" && (
                  <div
                    className="plan-group-header"
                    data-tone={group.tone}
                    data-slot={group.section ? group.key : undefined}
                    data-dragged={sectionOrder.drag?.id === group.key || undefined}
                    data-drop-before={(sectionOrder.drag?.near?.id === group.key && sectionOrder.drag.id !== group.key && !sectionOrder.drag.near.after) || undefined}
                    data-drop-after={(sectionOrder.drag?.near?.id === group.key && sectionOrder.drag.id !== group.key && sectionOrder.drag.near.after) || undefined}
                  >
                    {group.section && sectionSlots.length > 1 && (
                      <button
                        type="button"
                        className="plan-group-grip"
                        aria-label={`Move the section ${group.name}`}
                        title="Drag to move the section, or Alt ↑ ↓"
                        {...sectionOrder.handlers(group.key)}
                        onKeyDown={(event) => {
                          if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                          event.preventDefault();
                          event.stopPropagation();
                          const slot = slotForStep(sectionSlots, group.key, event.shiftKey ? (event.key === "ArrowUp" ? "top" : "bottom") : event.key === "ArrowUp" ? "up" : "down");
                          if (slot) placeItem("section", group.key, slot);
                        }}
                      >
                        <Icon path="M7 5h.01M13 5h.01M7 10h.01M13 10h.01M7 15h.01M13 15h.01" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="plan-group-toggle"
                      aria-expanded={isOpen(group)}
                      onClick={() => setToggled((current) => {
                        const next = new Set(current);
                        const key = groupKey(group);
                        if (!next.delete(key)) next.add(key);
                        return next;
                      })}
                    >
                      <Icon path="M7.500 5.500 12 10l-4.500 4.500" />
                      {group.color && <i className="side-dot" style={group.color.startsWith("#") ? { "--hue": group.color } as React.CSSProperties : undefined} aria-hidden="true" />}
                      <span>{group.name}</span>
                      <b>{group.rows.length}</b>
                    </button>
                    {group.section && (
                      <button type="button" className="plan-group-action" onClick={() => setForm(renameSection(group.key, group.name))}>Rename</button>
                    )}
                    {group.movable && group.movable.length > 0 && (confirmMove ? (
                      <span className="plan-confirm">
                        Move {group.movable.length} to today?{group.movable.length < group.rows.length ? " Repeating and deadline-only tasks stay." : ""}
                        <button type="button" className="plan-confirm-yes" onClick={() => void moveToToday(group.movable!)}>Move</button>
                        <button type="button" onClick={() => setConfirmMove(false)}>Cancel</button>
                      </span>
                    ) : (
                      <button type="button" className="plan-group-action" disabled={busy.size > 0} onClick={() => setConfirmMove(true)}>Move all to today</button>
                    ))}
                  </div>
                )}
                {isOpen(group) && <ul>{part(group).shown.map(renderRow)}</ul>}
                {isOpen(group) && view === "anytime" && group.rows.length > SHORT_LIST && (
                  <button type="button" className="plan-more" title="Show all or fewer (+)" onClick={() => toggleWhole(group.key)}>
                    {part(group).more > 0 ? `Show ${part(group).more} more` : "Show fewer"}
                  </button>
                )}
              </section>
            ))}
          {sectionDrag.drag && sectionChoices.length > 1 && !groups.some((group) => group.key === "none" && group.rows.length > 0) && (
            <div className="plan-drop-none" data-section="none" data-drop={sectionDrag.drag.over === "none" || undefined}>Drop here for No section</div>
          )}
          {view === "list" && list?.kind === "project" && shown && (
            <button type="button" className="plan-more" title="Add a section (⇧S)" onClick={() => setForm(newSection(list.id))}>Add section</button>
          )}
          {hidden > 0 && <p className="planner-loading">{hidden} more in OpenTodo.</p>}
        </div>
      </main>
      )}

      {dating && datingRow && (
        <>
          <div className="planner-shade" onMouseDown={() => setDating(null)} />
          <div className="toolbar-popover planner-popover" ref={popoverRef} style={{ top: dating.top, left: dating.left }} role="dialog" aria-label={dating.deadline ? "Deadline" : "Do date"}>
            <p className="popover-title">{dating.deadline ? "Deadline" : "Do date"}</p>
            <DateMenu
              autoFocus
              withTime={!dating.deadline}
              clearLabel={dating.deadline ? "Clear deadline" : "Clear date"}
              selected={dating.deadline
                ? { date: datingRow.deadline, time: null }
                : { date: datingRow.due?.slice(0, 10) ?? null, time: datingRow.due?.slice(11) || null }}
              onDue={(change) => reschedule(datingRow, change, dating.deadline)}
            />
          </div>
        </>
      )}

      {activityOf && !opened && (
        <div className="planner-modal" role="dialog" aria-modal="true" aria-label="Activity" onMouseDown={(event) => { if (event.target === event.currentTarget) setActivityOf(null); }}>
          <section className="capture-card search-everything" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setActivityOf(null); } }}>
            <div className="activity-head">
              <h2>Activity</h2>
              <button type="button" className="planner-favourite" aria-label="Close" autoFocus onClick={() => setActivityOf(null)}>✕</button>
            </div>
            <ActivityList scope="project" id={activityOf} always />
          </section>
        </div>
      )}

      {searching && !opened && (
        <SearchEverything
          suggestions={data?.suggestions ?? null}
          workspace={workspaces.length > 1 && !everywhere ? data?.workspace ?? null : null}
          inDefault={otherWorkspace === undefined}
          tasksOnly={everywhere}
          onClose={() => setSearching(false)}
          onOpen={(hit) => {
            setSearching(false);
            if (hit.kind === "task") setOpened({ id: hit.id });
            else if (hit.kind === "note") {
              setWantedNote({ id: hit.id });
              changeView("notes");
            } else openList({ kind: hit.kind, id: hit.id });
          }}
        />
      )}

      {opened && data && (
        <div className="planner-modal" role="dialog" aria-modal="true" aria-label="Task">
          <section className="capture-card">
            <TaskView
              windowed={windowed}
              key={`${opened.id}:${opened.start ?? ""}`}
              taskId={opened.id}
              start={opened.start}
              suggestions={data.suggestions}
              pinned={pinned}
              onTogglePin={onTogglePin}
              onUnsaved={onUnsaved}
              onBack={closeTask}
              onOpenNote={(id) => {
                closeTask();
                setWantedNote({ id });
                changeView("notes");
              }}
              onDismiss={onClose}
              onChanged={() => undefined}
              onOpenSubtask={(id) => setOpened({ id, from: opened.id })}
              onDeleted={(id, count) => {
                closeTask();
                setToast({ text: trashedText(count), trashed: id });
                void load();
              }}
              onOpenInWeb={openInWeb}
            />
          </section>
        </div>
      )}

      {form && <ListForm form={form} onSaved={(id, archived) => savedList(form, id, archived)} onClose={() => setForm(null)} />}

      {filing && (
        <SectionPicker title={filing.title} choices={sectionChoices} current={filing.section ?? null} onChoose={(section) => fileUnder(filing, section)} onClose={() => setFiling(null)} />
      )}

      {chord.pending && <GoCard onChoose={goTo} />}
      {help && <ShortcutSheet sections={mode ? calendarShortcuts(MOD_KEY) : plannerShortcuts(MOD_KEY)} onClose={() => setHelp(false)} />}

      {toast && (
        <div className="tray-toast planner-toast" role="status" data-failed={toast.failed || undefined}>
          <span>{toast.text}</span>
          {(toast.undo || toast.back || toast.reopen || toast.unplan || toast.filed || toast.trashed || toast.placed) && <button type="button" onClick={undo}>Undo <kbd>{MOD_KEY}Z</kbd></button>}
        </div>
      )}
    </div>
  );
}
