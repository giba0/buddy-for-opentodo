import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CaptureSuggestions } from "./captureSuggestions";
import { isoDate } from "./lineTokens";
import { MOD_KEY } from "./platform";
import { DateMenu, FilterChoices, PRIORITIES, type DueChange } from "./QuickToolbar";
import { arrowFocus } from "./ShortcutHelp";
import type { Person, TaskDetail, TaskEdit } from "./taskModel";
import { timeText } from "./timeFormat";

export type TaskMenu = "date" | "priority" | "label" | "project" | "add" | "deadline" | "start" | "link" | "repeat" | "assignee";

export type TaskChange = { row: TaskMenu; saved: boolean };

export const EDIT_ROWS: Partial<Record<TaskEdit["field"], TaskMenu>> = {
  dueDate: "date",
  dueTime: "date",
  dueClear: "date",
  priority: "priority",
  label: "label",
  project: "project",
  assignee: "assignee",
  deadline: "deadline",
  start: "start",
  multiDay: "start",
  repeat: "repeat",
};

export const ROW_NAMES: Partial<Record<TaskMenu, string>> = {
  date: "Do date",
  priority: "Priority",
  label: "Labels",
  project: "Project",
  assignee: "Assignee",
  deadline: "Deadline",
  start: "Start date",
  repeat: "Repeat",
};

const TITLES: Record<TaskMenu, string> = {
  date: "Do date",
  priority: "Priority",
  label: "Labels",
  project: "Project",
  add: "Add",
  deadline: "Deadline",
  start: "Start date",
  link: "Add a link",
  repeat: "Repeat",
  assignee: "Assign to",
};

/** Words OpenTodo reads into its own rules; Buddy sends them as they are and never builds a rule. */
const REPEATS = ["Every day", "Every weekday", "Every week", "Every 2 weeks", "Every month", "Every year"];

export function formatDay(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(year!, month! - 1, day);
  const today = new Date();
  for (const [offset, name] of [[0, "Today"], [1, "Tomorrow"], [-1, "Yesterday"]] as const) {
    if (date === isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset))) return name;
  }
  return value.toLocaleDateString("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: value.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

function formatDue(due: string): string {
  const [date, time] = due.split(" ");
  return time ? `${formatDay(date!)} at ${timeText(time)}` : formatDay(date!);
}

function Dot({ hue, color }: { hue?: string; color?: string | null }) {
  return <i className="task-dot" aria-hidden="true" data-hue={hue} style={color?.startsWith("#") ? { background: color } : undefined} />;
}

/** Whether the task can be given to someone: its project has other members, or it is already assigned. */
export const assignable = (people: Person[] | null, task: TaskDetail) => (people !== null && people.length > 1) || task.assigneeId !== null;

const personName = (people: Person[] | null, id: string) => {
  const person = people?.find((candidate) => candidate.id === id);
  return person ? (person.you ? `${person.name} (you)` : person.name) : "Someone";
};

export function PropertyList({ task, change, suggestions, people, timer, onTimer, onOpen }: {
  people: Person[] | null;
  /** Whether a timer runs on this task; null until known. */
  timer: boolean | null;
  onTimer: () => void;
  task: TaskDetail;
  /** The row being saved or just saved. */
  change: TaskChange | null;
  suggestions: CaptureSuggestions | null;
  onOpen: (menu: TaskMenu) => void;
}) {
  const project = suggestions?.projects.find((candidate) => candidate.id === task.projectId);
  const labels = suggestions?.labels.filter((label) => task.labelIds.includes(label.id)) ?? [];
  const overdue = !task.completed && task.due !== null && task.due.slice(0, 10) < isoDate(new Date());
  const row = (menu: TaskMenu, name: string, value: React.ReactNode, keys: string) => (
    <button type="button" className="task-property" data-change={change?.row === menu ? (change.saved ? "saved" : "saving") : undefined} onClick={() => onOpen(menu)}>
      <span>{name}</span>
      <span>
        {value}
        {change?.row === menu && <small>{change.saved ? "✓ Saved" : "Saving…"}</small>}
        <kbd>{keys}</kbd>
      </span>
    </button>
  );
  const empty = (text: string) => <em>{text}</em>;

  return (
    <div className="task-properties">
      {row("date", "Do", task.due ? <b data-overdue={overdue || undefined}>{formatDue(task.due)}</b> : empty("No date"), "s")}
      {row("priority", "Priority", task.priority < 4
        ? <><Dot hue={PRIORITIES[task.priority - 1]!.hue} />{PRIORITIES[task.priority - 1]!.name}</>
        : empty("None"), "1–4")}
      {row("label", "Labels", labels.length > 0
        ? labels.map((label) => <span className="capture-chip" data-hue="cyan" key={label.id}>{label.name}</span>)
        : empty("None"), "⇧L")}
      {row("project", "Project", project ? <><Dot color={project.color} />{project.name}</> : empty(task.projectId ? "Unknown project" : "Inbox"), "m")}
      {assignable(people, task) && row("assignee", "Assignee", task.assigneeId ? <b>{personName(people, task.assigneeId)}</b> : empty("Nobody"), "⇧A")}
      {task.deadline && row("deadline", "Deadline", formatDay(task.deadline), "d")}
      {task.start && row("start", "Starts", <>{formatDay(task.start)}{task.multiDay && task.due ? <em> · until {formatDay(task.due.slice(0, 10))}</em> : null}</>, "⇧S")}
      {row("repeat", "Repeat", task.recurrence ? <b>{task.recurrence}</b> : empty("Never"), "r")}
      <button type="button" className="task-property" disabled={timer === null} onClick={onTimer}>
        <span>Timer</span>
        <span>{timer ? <b data-running>● Running · Stop</b> : <em>Start</em>}<kbd>y</kbd></span>
      </button>
      <button type="button" className="task-add" onClick={() => onOpen("add")}>+ Add</button>
    </div>
  );
}

type SheetProps = {
  menu: TaskMenu;
  task: TaskDetail;
  suggestions: CaptureSuggestions | null;
  people: Person[] | null;
  onClose: () => void;
  onOpen: (menu: TaskMenu) => void;
  onEdit: (edit: TaskEdit) => void;
  onLink: (url: string, idempotencyKey: string) => Promise<boolean>;
  onOpenInWeb: () => void;
};

/** The picker for one property, shown in place of the task body. */
export function PropertySheet({ menu, task, suggestions, people, onClose, onOpen, onEdit, onLink, onOpenInWeb }: SheetProps) {
  const [link, setLink] = useState("");
  const [repeat, setRepeat] = useState("");
  const [adding, setAdding] = useState(false);
  const linkKey = useRef("");
  const listRef = useRef<HTMLDivElement>(null);

  // Lists without a field of their own start on the saved choice.
  useEffect(() => {
    if (menu !== "priority" && menu !== "add" && menu !== "repeat") return;
    const list = listRef.current;
    (list?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? list?.querySelector<HTMLElement>("button"))?.focus();
  }, [menu]);

  const choose = (edit: TaskEdit) => {
    onEdit(edit);
    onClose();
  };
  // Every choice returns to the task, where the changed row confirms it.
  const due = (change: DueChange) => {
    if (change.date === null) choose({ field: "dueClear" });
    else if (change.date !== undefined) choose({ field: "dueDate", value: change.date });
    else if (change.time !== undefined) choose({ field: "dueTime", value: change.time });
  };
  const [dueDay = null, dueTime = null] = task.due?.split(" ") ?? [];
  const current = menu === "date" ? (task.due ? formatDue(task.due) : "No date")
    : menu === "repeat" ? (task.recurrence ?? "Never repeats")
    : menu === "assignee" ? (task.assigneeId ? personName(people, task.assigneeId) : "Nobody")
    : menu === "deadline" ? (task.deadline ? formatDay(task.deadline) : "No deadline")
    : menu === "start" ? (task.start ? formatDay(task.start) : "No start date")
    : null;
  const asChoice = (item: { id: string; name: string; color: string | null }) => ({ id: item.id, label: item.name, token: "", color: item.color });

  async function submitLink(event: FormEvent) {
    event.preventDefault();
    if (!link.trim() || adding) return;
    setAdding(true);
    linkKey.current ||= crypto.randomUUID();
    if (await onLink(link.trim(), linkKey.current)) onClose();
    else setAdding(false);
  }

  return (
    <section className="task-sheet" aria-label={TITLES[menu]}>
      <button type="button" className="task-sheet-title" onClick={onClose}>‹ {TITLES[menu]}</button>
      {current && <span className="task-sheet-current">{current}</span>}
      <div
        className="toolbar-popover"
        ref={listRef}
        onKeyDown={(event) => {
          if (menu === "priority" && ["1", "2", "3", "4"].includes(event.key) && !event.metaKey && !event.ctrlKey) {
            event.preventDefault();
            choose({ field: "priority", value: Number(event.key) });
          } else if (menu === "priority" || menu === "add" || menu === "repeat") arrowFocus(event);
        }}
      >
        {menu === "date" && <DateMenu autoFocus onDue={due} selected={{ date: dueDay, time: dueTime }} />}
        {menu === "priority" && PRIORITIES.map((priority, index) => (
          <button type="button" className="toolbar-item" key={priority.token} aria-pressed={task.priority === index + 1} onClick={() => choose({ field: "priority", value: index + 1 })}>
            <i aria-hidden="true" data-hue={priority.hue} />
            <span>{priority.token} · {priority.name}</span>
          </button>
        ))}
        {menu === "label" && (
          <FilterChoices
            label="Find a label"
            items={(suggestions?.labels ?? []).map(asChoice)}
            empty="No labels yet."
            selected={(label) => task.labelIds.includes(label.id)}
            onChoose={(label) => onEdit({ field: "label", id: label.id, selected: !task.labelIds.includes(label.id) })}
          />
        )}
        {menu === "project" && (
          <FilterChoices
            label="Find a project"
            items={[{ id: "", label: "Inbox", token: "", color: null }, ...(suggestions?.projects ?? []).map(asChoice)]}
            empty="No projects yet."
            selected={(project) => (task.projectId ?? "") === project.id}
            onChoose={(project) => choose({ field: "project", id: project.id || null })}
          />
        )}
        {menu === "assignee" && (
          <FilterChoices
            label="Find a person"
            items={[{ id: "", label: "Nobody", token: "", color: null }, ...(people ?? []).map((person) => ({ id: person.id, label: person.you ? `${person.name} (you)` : person.name, token: "", color: null }))]}
            empty="No one to assign to."
            selected={(person) => (task.assigneeId ?? "") === person.id}
            onChoose={(person) => choose({ field: "assignee", id: person.id || null })}
          />
        )}
        {menu === "add" && (
          <>
            <button type="button" className="toolbar-item" onClick={() => onOpen("deadline")}><span>Deadline</span></button>
            <button type="button" className="toolbar-item" onClick={() => onOpen("start")}><span>Start date</span></button>
            <button type="button" className="toolbar-item" onClick={() => onOpen("link")}><span>Add a link</span></button>
            <button type="button" className="toolbar-item" onClick={onOpenInWeb}>
              <span>More in OpenTodo</span><small>{MOD_KEY}O</small>
            </button>
          </>
        )}
        {menu === "repeat" && (
          <>
            {REPEATS.map((words) => (
              <button type="button" className="toolbar-item" key={words} onClick={() => choose({ field: "repeat", value: words })}>
                <span>{words}</span>
              </button>
            ))}
            <form
              className="date-custom task-link"
              onSubmit={(event) => {
                event.preventDefault();
                if (repeat.trim()) choose({ field: "repeat", value: repeat.trim() });
              }}
            >
              <input type="text" aria-label="Another repeat, in words" placeholder="Every Monday and Thursday…" maxLength={100} value={repeat} onChange={(event) => setRepeat(event.currentTarget.value)} />
              <button type="submit" disabled={!repeat.trim()}>Repeat</button>
            </form>
            {task.recurrence && (
              <button type="button" className="toolbar-item" onClick={() => choose({ field: "repeat", value: null })}>
                <span>Stop repeating</span>
              </button>
            )}
          </>
        )}
        {menu === "deadline" && (
          <DateMenu
            autoFocus
            onDue={(change) => choose({ field: "deadline", value: change.date ?? null })}
            selected={{ date: task.deadline, time: null }}
            withTime={false}
            clearLabel="Clear deadline"
          />
        )}
        {menu === "start" && (
          <>
            <DateMenu
              autoFocus
              onDue={(change) => choose({ field: "start", value: change.date ?? null })}
              selected={{ date: task.start, time: null }}
              withTime={false}
              clearLabel="No start date"
            />
            {task.due && (
              <button type="button" className="toolbar-item" aria-pressed={task.multiDay} onClick={() => choose({ field: "multiDay", on: !task.multiDay })}>
                <span>{task.multiDay ? "Draw as one day" : "Draw across the days, up to the do date"}</span>
              </button>
            )}
          </>
        )}
        {menu === "link" && (
          <form className="date-custom task-link" onSubmit={(event) => void submitLink(event)}>
            <input type="url" aria-label="Web address" placeholder="https://" autoFocus value={link} onChange={(event) => { setLink(event.currentTarget.value); linkKey.current = ""; }} />
            <button type="submit" disabled={!link.trim() || adding}>{adding ? "Adding…" : "Add link"}</button>
          </form>
        )}
      </div>
    </section>
  );
}
