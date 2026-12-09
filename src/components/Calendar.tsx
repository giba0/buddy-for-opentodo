import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import {
  addDays, addMonths, columns, dateReason, dayLabel, firstChoice, fixedReason, isoWeek, itemsFor, length,
  meetingMinutes, monthOrder, moved, movedByDays, nextQuarter, planPage, plannedMinutes, rangeFor, rangeTitle,
  quarterStep, agendaOrder, timeState, resized, sizeReason, title, unplanned, cascade, dueOnDeadline, daysBetween, daysText, movedSpan, resizedSpan, onePerKey, arrowTarget, shifted, spanNote, spanOf, spanRows, visibleItems, type Arrow, type CalendarData, type CalendarMode, type CalendarTask,
  type DateAction, type Days, type Item, type Place, type SpanPart,
} from "./calendarModel";
import { CalendarAgenda } from "./CalendarAgenda";
import { CalendarMenu } from "./CalendarMenu";
import { CalendarMonth } from "./CalendarMonth";
import { CalendarPlan, PlanningList, PLANNING_DAYS } from "./CalendarPlan";
import { useInboxDrag } from "./useInboxDrag";
import { useBlockDrag } from "./useBlockDrag";
import { laneDayAt, placeAt } from "./dropTarget";
import { lengthAt } from "./dragModel";
import { CalendarQuarter, daySummary } from "./CalendarQuarter";
import type { FirstDay, ViewChoices } from "./calendarSettings";
import { minutesText, type PlanRow } from "./plannerModel";
import { PRIORITY_HUES } from "./SearchPanel";
import { formatDay } from "./TaskProperties";
import { clockText, hourText } from "./timeFormat";

const HOUR = 41;
const OPENING_HOUR = 8;
const LANE_ROWS = { agenda: 0, day: 6, week: 3, month: 0, quarter: 0, plan: 0 };
const MODES: readonly [CalendarMode, string, string][] = [["agenda", "Agenda", "⇧A"], ["day", "Day", "d"], ["week", "Week", "w"], ["month", "Month", "m"], ["quarter", "Quarter", "q"], ["plan", "Plan", "⇧C"]];
const HIDDEN_KEY = "buddy.hiddenCalendars";
const CHECK = "M5.5 10.5l3 3 6-6.5";

export type CalendarHandle = {
  /** A single key on the calendar; true when it was used. */
  handle: (event: KeyboardEvent) => boolean;
  /** Escape: leaves a move or a card; false when there was nothing to leave. */
  cancel: () => boolean;
  moving: () => boolean;
  selectedRow: () => PlanRow | undefined;
};

export type Change = {
  kind: "task" | "repeat";
  task: CalendarTask;
  from: Place;
  to: Place;
  /** Set when the length changes: the estimate as shown, and the new one. */
  length?: { from: number | null; to: number };
  /** Set for a task over several days: its first day as shown, and the new one. `from` and `to` are its last. */
  first?: { from: string; to: string };
  /** A task of one day becoming a range, or, as Undo, a range going back to one day. */
  range?: "make" | "drop";
};
/** `grab` is the day of a task over several days that the pointer took hold of. */
type Move = Change & { saving: boolean; grab?: string };

const samePlace = (a: Place, b: Place) => a.day === b.day && a.start === b.start;
const unmoved = (move: Change) => samePlace(move.from, move.to) && (!move.first || move.first.from === move.first.to);
const lengthChange = (move: Move) => (move.length && move.length.to !== move.length.from ? move.length : undefined);

type Props = {
  ref: Ref<CalendarHandle>;
  /** The data of the last read, which may still be of another range. */
  data: CalendarData | null;
  today: string;
  mode: CalendarMode;
  cursor: string;
  firstDay: FirstDay;
  choices: ViewChoices;
  onChoose: (choices: ViewChoices) => void;
  /** Inbox tasks, for planning them from the Plan. */
  inbox: readonly PlanRow[];
  onPlan: (row: PlanRow, day: string, start?: number | null) => Promise<void>;
  /** The length of a working day, which planned time is shown against. */
  dayMinutes: number;
  late: number;
  done: number;
  loading: boolean;
  busy: ReadonlySet<string>;
  actions: ReactNode;
  alert: ReactNode;
  onMode: (mode: CalendarMode) => void;
  onCursor: (day: string) => void;
  onOpen: (taskId: string) => void;
  onOpenInWeb: (taskId: string) => void;
  onRowKey: (event: KeyboardEvent, row: PlanRow) => boolean;
  onComplete: (row: PlanRow) => void;
  onChange: (change: Change) => Promise<void>;
  onDate: (task: CalendarTask, action: DateAction) => void;
  onAdd: (day: string) => void;
  onMessage: (text: string) => void;
};

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 20 20" aria-hidden="true"><path d={path} /></svg>;
}

export function readHidden(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function minutesNow(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

/** "today 15:15", "Wed, Dec 9" */
export function placeText(place: Place): string {
  const day = formatDay(place.day);
  const name = ["Today", "Tomorrow", "Yesterday"].includes(day) ? day.toLowerCase() : day;
  return place.start === null ? `${name}, any time` : `${name} at ${clockText(place.start)}`;
}

const span = (start: number, end: number) => `${clockText(start)} – ${clockText(end)}`;

/** Scrolls only as far as needed. The day names and the lane stay on top of the grid. */
function reveal(element: HTMLElement, scroller: HTMLElement | null) {
  const lane = element.closest<HTMLElement>(".cal-lane");
  const box = lane ?? scroller;
  if (!box) return;
  const covered = lane ? 0 : box.querySelector<HTMLElement>(".cal-top")?.offsetHeight ?? 0;
  const outer = box.getBoundingClientRect();
  const inner = element.getBoundingClientRect();
  const above = inner.top - (outer.top + covered + 6);
  const below = inner.bottom - (outer.bottom - 6);
  if (above < 0) box.scrollTop += above;
  else if (below > 0) box.scrollTop += Math.min(below, above);
}

const NO_COLOUR = "#64748b";
/** The hues of priorities 1 to 4, as the check circles use them. */
const PRIORITY_COLOURS = ["oklch(0.5771 0.2152 27.33)", "oklch(0.6461 0.1943 41.12)", "oklch(0.5461 0.2152 262.88)", NO_COLOUR];

function taskColor(task: CalendarTask, by: ViewChoices["colourBy"]): string {
  if (by === "priority") return PRIORITY_COLOURS[task.priority - 1] ?? NO_COLOUR;
  const colour = by === "label" ? task.labels.find((label) => label.color?.startsWith("#"))?.color : task.projectColor;
  return colour?.startsWith("#") ? colour : NO_COLOUR;
}

export function Calendar(props: Props) {
  const { data, today, mode, cursor } = props;
  const { choices } = props;
  const range = rangeFor(mode, cursor, props.firstDay, choices.planDays);
  /** Whether days are columns or cells, where a move is by whole days. */
  const byDays = mode === "month" || mode === "plan";
  const ready = data !== null && data.from === range.from && data.to === range.to;
  const [hidden, setHidden] = useState(readHidden);
  const quarter = mode === "quarter";
  const agenda = mode === "agenda";
  const month = cursor.slice(0, 7);
  const [selected, setSelected] = useState<string | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  // The days of a task over several of them are previewed in place.
  const read = ready && move?.first
    ? { ...data, tasks: [...data.tasks.filter((task) => task.id !== move.task.id), { ...(move.task as CalendarTask), day: move.to.day, first: move.first.to, start: move.to.start }] }
    : data;
  const listed = ready ? visibleItems(itemsFor(read!, range.days, hidden), choices) : [];
  const items = byDays || quarter ? monthOrder(listed) : agenda ? agendaOrder(listed) : listed;
  const [detail, setDetail] = useState<string | null>(null);
  /** The view menu, opened at its start or at the calendars. */
  const [menu, setMenu] = useState<"view" | "calendars" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(minutesNow);
  /** Planning from the Inbox: the chosen task, its place in the list, and the day. */
  const [planning, setPlanning] = useState<{ id: string; index: number; day: string; saving: boolean } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const waiting = unplanned(props.inbox);
  const plannedIndex = planning ? waiting.findIndex((row) => row.id === planning.id) : -1;
  // A planned task leaves the list; the one that takes its place is next.
  const chosen = planning ? waiting[plannedIndex >= 0 ? plannedIndex : Math.min(planning.index, waiting.length - 1)] : undefined;
  const inPlanning = planning !== null && mode === "plan";
  // Dragging an Inbox task onto a day writes at once, as Enter does; Undo comes with the write.
  // In Day and Week the list is a shelf to drag from, opened with l.
  const [shelf, setShelf] = useState(false);
  const shelfOpen = shelf && (mode === "day" || mode === "week");
  const { drag, handlers: dragHandlers } = useInboxDrag({
    today,
    hour: HOUR,
    allowed: (id) => (shelfOpen || (inPlanning && !planning.saving)) && !props.busy.has(id),
    onDrop: (id, place) => {
      const row = waiting.find((candidate) => candidate.id === id);
      if (row) void props.onPlan(row, place.day, place.start);
    },
  });
  const dragged = drag ? waiting.find((row) => row.id === drag.id) : undefined;

  useEffect(() => {
    if (chosen) document.getElementById(`inbox-${chosen.id}`)?.scrollIntoView({ block: "nearest" });
  }, [chosen?.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(minutesNow()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // A range opens on the working day, whatever its all-day lane holds.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = mode === "agenda" ? 0 : OPENING_HOUR * HOUR - 8;
  }, [mode, ready]);

  // The Quarter is read by day; nothing in it is selected.
  const current = quarter ? undefined : items.find((item) => item.key === selected);
  const keys = onePerKey(items).map((item) => item.key).join(" ");
  useEffect(() => {
    if (!ready || move || items.some((item) => item.key === selected)) return;
    const own = mode === "month" ? items.filter((item) => item.day.startsWith(month)) : items;
    setSelected(firstChoice(own.length > 0 ? own : items, today, minutesNow()));
  }, [keys, ready, move]);

  // Keeps what is selected, or being moved, in view.
  useEffect(() => {
    const id = move && !move.first ? "cal-ghost" : selected ? `plan-${selected}` : null;
    const element = id ? document.getElementById(id) : null;
    if (element) reveal(element, scroller.current);
  }, [selected, move?.to.day, move?.to.start, move?.first?.to, ready]);

  const leaveDay = (day: string) => {
    if (!range.days.includes(day)) props.onCursor(mode === "plan" || agenda ? planPage(range.from, range.days.length, day) : day);
  };

  /** Turns the page only when the move has left it; several days stay while any of them shows. */
  const follow = (day: string, first?: string) => {
    if (first === undefined) leaveDay(day);
    else if (first > range.to) leaveDay(first);
    else if (day < range.from) leaveDay(day);
  };

  const startPlanning = () => {
    setMenu(null);
    if (waiting.length === 0) return props.onMessage("No Inbox task is waiting for a date.");
    const near = current && current.day >= today ? current.day : range.days.includes(today) ? today : range.from;
    const day = near < today ? today : near;
    leaveDay(day);
    setPlanning({ id: waiting[0]!.id, index: 0, day, saving: false });
  };

  const pick = (index: number) => {
    const next = waiting[Math.max(0, Math.min(index, waiting.length - 1))];
    if (next && planning) setPlanning({ ...planning, id: next.id, index: waiting.indexOf(next) });
  };

  const planDay = (count: number) => {
    if (!planning) return;
    const next = addDays(planning.day, count);
    const day = next < today ? today : next;
    leaveDay(day);
    setPlanning({ ...planning, day });
  };

  const writePlan = async () => {
    if (!planning || planning.saving || !chosen || props.busy.has(chosen.id)) return;
    const index = waiting.indexOf(chosen);
    const saving = { ...planning, id: chosen.id, index, saving: true };
    setPlanning(saving);
    await props.onPlan(chosen, saving.day);
    // Escape during the write has already closed the list.
    setPlanning((now) => now && { ...now, saving: false });
  };

  const cancelMove = () => {
    if (!move || move.saving) return;
    setMove(null);
    follow(move.from.day, move.first?.from);
  };

  const write = async (current: Move) => {
    if (current.saving) return;
    if (unmoved(current) && !lengthChange(current)) return setMove(null);
    setMove({ ...current, saving: true });
    setSelected(current.task.id);
    await props.onChange({ ...current, length: lengthChange(current) });
    setMove(null);
  };

  const save = async () => {
    if (!move || move.saving) return;
    if (unmoved(move) && !lengthChange(move)) return cancelMove();
    await write(move);
  };

  /** A move or resize in progress, or the reason it cannot start. */
  const begin = (item: Item | undefined, reason: (item: Item) => string | null): Move | null => {
    if (!item) return null;
    const refused = reason(item);
    if (refused || item.kind === "event" || item.kind === "deadline") {
      props.onMessage(refused ?? "This cannot be changed.");
      return null;
    }
    if (props.busy.has(item.task.id)) return null;
    const days = spanOf(item);
    const from = days ? { day: days.last, start: item.task.start } : { day: item.day, start: item.start };
    return { kind: item.kind, task: item.task, from, to: from, saving: false, first: days && { from: days.first, to: days.first } };
  };

  // The mouse makes the same Move as the arrows, so the same refusals and the same write apply.
  const blockDrag = useBlockDrag<Move, Item>({
    scroller: () => scroller.current,
    start: (grab, item, _element, at) => {
      if (!ready || move || planning) return null;
      if (grab === "resize" && byDays) return null;
      const started = begin(item, grab === "resize" ? sizeReason : fixedReason);
      if (started && (grab === "first" || grab === "last")) {
        const day = started.from.day;
        return started.first ? started : { ...started, first: { from: day, to: day }, range: "make" };
      }
      // A task over several days moves by the days between where it was taken and where it is dropped.
      return started && started.first ? { ...started, grab: dayUnder(at.x, at.y) ?? item.day } : started;
    },
    follow: (grab, base, point, lift, element) => {
      if ((grab === "first" || grab === "last") && base.first) {
        const day = dayUnder(point.x, point.y);
        if (!day) return null;
        const days = resizedSpan({ first: base.first.from, last: base.from.day }, grab, day);
        return { ...base, to: { day: days.last, start: base.from.start }, first: { from: base.first.from, to: days.first } };
      }
      if (grab === "move" && base.first) {
        const day = dayUnder(point.x, point.y);
        if (!day || !base.grab) return null;
        const days = shifted({ first: base.first.from, last: base.from.day }, daysBetween(base.grab, day));
        return { ...base, to: { day: days.last, start: base.from.start }, first: { from: base.first.from, to: days.first } };
      }
      if (grab === "move") {
        const place = placeAt(point.x, point.y, HOUR, lift);
        // In the Month and the Plan a drop keeps the time of day.
        return place ? { ...base, to: byDays ? { day: place.day, start: base.from.start } : place } : null;
      }
      const top = element.closest<HTMLElement>(".cal-block")?.getBoundingClientRect().top;
      if (top === undefined || base.from.start === null) return null;
      return { ...base, length: { from: base.task.estimate, to: lengthAt(point.y - top, HOUR, base.from.start) } };
    },
    preview: (next) => setMove(next),
    commit: (next) => void write(next),
    cancel: () => setMove(null),
  });
  /** The day under the pointer, also over the bars of the Week, which sit outside any day. */
  const dayUnder = (x: number, y: number) => placeAt(x, y, HOUR)?.day ?? laneDayAt(x);
  // Blocks and chips of Day and Week, the items and bars of Month and Plan, and the bars of the Week.
  const dragStarts = (item: Item) => (item.kind === "task" || item.kind === "repeat")
    && (byDays || mode === "week" || (mode === "day" && !spanOf(item)));

  /**
   * The handles at the ends of a task over days. A task of one day has only the
   * right one, which makes it a range; its start date is checked when written.
   */
  const ends = (item: Item, first: boolean, last: boolean) => {
    if (item.kind !== "task" || item.task.completed || item.task.recurring || !dragStarts(item)) return null;
    return (
      <>
        {first && spanOf(item) && <i className="cal-end first" aria-hidden="true" {...blockDrag.handlers("first", item)} />}
        {last && <i className="cal-end last" aria-hidden="true" {...blockDrag.handlers("last", item)} />}
      </>
    );
  };

  const placed = (current: Move, arrow: Arrow): Move => ({
    ...current,
    to: byDays ? movedByDays(current.to, arrow) : moved(current.to, arrow, current.to.day === today ? nextQuarter(minutesNow()) : null),
  });

  const stretched = (current: Move, longer: boolean): Move => ({
    ...current,
    length: { from: current.task.estimate, to: resized(current.length?.to ?? length(current.task), longer) },
  });

  /** A move of the days of a task over several, or of one end; null when the arrow does nothing. */
  const respanned = (current: Move, arrow: Arrow, part: SpanPart): Move | null => {
    const next = movedSpan({ first: current.first!.to, last: current.to.day }, arrow, part, byDays);
    if (!next) {
      props.onMessage(part === "all" ? "Left and Right move these days." : "Left and Right change this end.");
      return null;
    }
    return { ...current, to: { ...current.to, day: next.last }, first: { ...current.first!, to: next.first } };
  };

  const partOf = (event: { shiftKey: boolean; altKey: boolean }): SpanPart => (!event.shiftKey ? "all" : event.altKey ? "first" : "last");

  /** Starts or continues a move with an arrow. */
  const step = (current: Move, arrow: Arrow, part: SpanPart) => {
    const next = current.first ? respanned(current, arrow, part) : placed(current, arrow);
    if (!next) return;
    setMove(next);
    follow(next.to.day, next.first?.to);
  };

  const grab = (item: Item | undefined, arrow?: Arrow, part: SpanPart = "all") => {
    const started = begin(item, fixedReason);
    if (!started) return;
    if (arrow) return step(started, arrow, part);
    setMove(started);
    follow(started.to.day, started.first?.to);
  };

  const stretch = (item: Item | undefined, longer: boolean) => {
    if (item && spanOf(item)) return props.onMessage("A task over several days has no block to stretch.");
    if (byDays) return props.onMessage("Change the length in Day or Week.");
    const started = begin(item, sizeReason);
    if (started) setMove(stretched(started, longer));
  };

  const nudge = (arrow: Arrow, part: SpanPart) => {
    if (!move || move.saving) return;
    // A series' own date changes length only.
    if (move.kind === "task" && move.task.recurring) {
      return props.onMessage("Only the length of the series’ own date changes here.");
    }
    step(move, arrow, part);
  };

  const unschedule = (item: Item | undefined) => {
    if (!item) return;
    const started = begin(item, fixedReason);
    if (!started) return;
    if (started.from.start === null) return props.onMessage("This task has no time.");
    void props.onChange({ ...started, to: { day: started.from.day, start: null } });
  };

  const actOnDate = (item: Item | undefined, action: DateAction) => {
    if (!item) return;
    const reason = dateReason(item, action);
    if (reason || item.kind === "event" || item.kind === "deadline") return props.onMessage(reason ?? "This cannot be changed.");
    if (!props.busy.has(item.task.id)) props.onDate(item.task, action);
  };

  const turn = (direction: 1 | -1) => {
    setSelected(null);
    props.onCursor(mode === "month" || quarter
      ? addMonths(cursor, direction * (quarter ? 3 : 1))
      : addDays(cursor, direction * (mode === "week" ? 7 : range.days.length)));
  };

  const goToday = () => {
    setSelected(null);
    props.onCursor(today);
  };

  const shownToday = mode === "month" ? today.startsWith(month) : range.days.includes(today);
  const focusDay = quarter ? cursor : current?.day ?? (shownToday ? today : mode === "month" ? `${month}-01` : range.from);

  const openDay = (day: string) => {
    props.onCursor(day);
    props.onMode("day");
  };

  const open = (item: Item) => {
    if (item.kind === "task" || item.kind === "deadline") props.onOpen(item.task.id);
    else setDetail(item.key);
  };

  const shown = detail ? items.find((item) => item.key === detail) : undefined;

  useImperativeHandle(props.ref, () => ({
    moving: () => move !== null,
    selectedRow: () => (current?.kind === "task" && !move && !inPlanning ? current.task : undefined),
    cancel: () => {
      if (move) cancelMove();
      else if (shown) setDetail(null);
      else if (menu) setMenu(null);
      else if (inPlanning) setPlanning(null);
      else return false;
      return true;
    },
    handle: (event) => {
      const arrow = event.key.startsWith("Arrow") ? (event.key as Arrow) : null;
      // A header button keeps Enter for itself.
      const onControl = event.target instanceof HTMLButtonElement;
      const sizing = event.shiftKey && (arrow === "ArrowUp" || arrow === "ArrowDown");
      if (move) {
        if (sizing && move.first) props.onMessage("A task over several days has no block to stretch.");
        else if (sizing && byDays) props.onMessage("Change the length in Day or Week.");
        else if (sizing) {
          const reason = move.kind === "repeat" ? "Change the length on the series’ own date; it applies to its dates." : null;
          if (reason) props.onMessage(reason);
          else if (!move.saving) setMove(stretched(move, arrow === "ArrowDown"));
        } else if (arrow) nudge(arrow, move.first ? partOf(event) : "all");
        else if (event.key === "Enter") void save();
        else if (event.key === "u" && !(move.kind === "task" && move.task.recurring)) setMove({ ...move, to: { ...move.to, start: null } });
        return true;
      }
      if (shown) {
        if (event.key === "Enter" && !onControl) {
          setDetail(null);
          if (shown.kind === "repeat") props.onOpen(shown.task.id);
        } else if (shown.kind === "repeat" && (event.key === "c" || event.key === "K")) {
          setDetail(null);
          actOnDate(shown, event.key === "c" ? "complete" : "skip");
        } else return false;
        return true;
      }
      if (inPlanning) {
        if (arrow === "ArrowUp" || event.key === "k") pick((chosen ? waiting.indexOf(chosen) : 0) - 1);
        else if (arrow === "ArrowDown" || event.key === "j") pick((chosen ? waiting.indexOf(chosen) : 0) + 1);
        else if (arrow) planDay(arrow === "ArrowLeft" ? -1 : 1);
        else if (event.key === "Enter" && !onControl) void writePlan();
        else if (event.key === "l") setPlanning(null);
        else if (event.key === "v") setMenu("view");
        else return false;
        return true;
      }
      if (quarter) {
        const day = quarterStep(cursor, event.key);
        if (day) props.onCursor(day);
        else if (event.key === "Enter" && !onControl) openDay(cursor);
        else if (event.key === "v") setMenu("view");
        else if (event.key === "a" && data && data.calendars.length > 0) setMenu("calendars");
        else if (event.key === "[") turn(-1);
        else if (event.key === "]") turn(1);
        else if (event.key === "t") goToday();
        else if (event.key === "q") props.onAdd(cursor);
        else return false;
        return true;
      }
      // The Agenda is a list: arrows walk it, and nothing is moved from it.
      const vertical = agenda && !sizing && (arrow === "ArrowUp" || arrow === "ArrowDown");
      if (agenda && !vertical && (arrow || event.key === "p" || event.key === "u")) props.onMessage("Move tasks in Day or Week.");
      else if (event.key === "j" || event.key === "k" || vertical) {
        const walk = onePerKey(items);
        const index = walk.findIndex((item) => item.key === selected);
        const next = index < 0 ? 0 : index + (event.key === "j" || arrow === "ArrowDown" ? 1 : -1);
        const target = walk[Math.max(0, Math.min(next, walk.length - 1))];
        if (target) setSelected(target.key);
      } else if (sizing) stretch(current, arrow === "ArrowDown");
      else if (arrow) {
        // Arrows walk the calendar; a task is moved once it is picked up with p.
        // Shift and Alt with an arrow are deliberate changes of a span.
        if (current && (event.shiftKey || event.altKey)) grab(current, arrow, spanOf(current) ? partOf(event) : "all");
        else {
          const target = arrowTarget(items, current, arrow, byDays);
          if (target) setSelected(target.key);
        }
      } else if (event.key === "p") grab(current);
      else if (event.key === "v") setMenu("view");
      else if (event.key === "l" && mode === "plan") startPlanning();
      else if (event.key === "l" && (mode === "day" || mode === "week")) setShelf((open) => !open);
      else if (event.key === "u") unschedule(current);
      else if (event.key === "K") actOnDate(current, "skip");
      else if (event.key === "c" && current?.kind === "repeat") actOnDate(current, "complete");
      else if (event.key === "[") turn(-1);
      else if (event.key === "]") turn(1);
      else if (event.key === "t") goToday();
      else if (event.key === "q") props.onAdd(focusDay);
      else if (event.key === "a" && data && data.calendars.length > 0) setMenu("calendars");
      else if (event.key === "Enter") {
        if (onControl || !current) return false;
        open(current);
      } else if (current?.kind === "task" || (current?.kind === "deadline" && event.key === "d")) return props.onRowKey(event, current.task);
      else if (current && ["c", "y", "s", "d", "m", "L", "F2", "1", "2", "3", "4"].includes(event.key)) {
        props.onMessage(current.kind === "event" ? "Events of other calendars are read-only."
          : current.kind === "deadline" ? "Press Enter to open the task, or d to change the deadline." : "Open the series to change this.");
      }
      else return false;
      return true;
    },
  }));

  const toggleCalendar = (id: string) => {
    setHidden((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const feed = (id: string) => data?.calendars.find((calendar) => calendar.id === id);
  const color = (item: Item) => (item.kind === "event" ? feed(item.event.calendarId)?.color ?? NO_COLOUR : taskColor(item.task, choices.colourBy));

  const kindClass = (item: Item) => {
    if (item.kind === "event") return item.event.free ? "event free" : "event";
    if (item.kind === "repeat") return "repeat";
    if (item.kind === "deadline") return "deadline";
    return item.task.completed ? "task done" : item.start !== null && !item.task.estimate ? "task noest" : "task";
  };

  const describe = (item: Item) => {
    const when = spanOf(item) ? spanNote(item) : item.start === null ? "Any time" : span(item.start, item.end!);
    const parts = [when, dayLabel(item.day, { weekday: "long", month: "long", day: "numeric" })];
    return `${title(item)}, ${parts.join(", ")}${item.kind === "repeat" ? ", coming date of a repeating task" : item.kind === "event" ? ", event" : item.kind === "deadline" ? ", deadline" : dueOnDeadline(item) ? ", due on its deadline" : ""}`;
  };

  const check = (item: Item) => item.kind === "task" && (
    <button
      type="button"
      tabIndex={-1}
      className="cal-check"
      data-hue={PRIORITY_HUES[item.task.priority - 1]}
      data-priority={item.task.priority}
      aria-label={`${item.task.completed ? "Reopen" : "Complete"} ${item.task.title}`}
      disabled={props.busy.has(item.task.id)}
      onClick={(event) => {
        event.stopPropagation();
        props.onComplete(item.task);
      }}
    >
      <Icon path={CHECK} />
    </button>
  );

  const entry = (item: Item, className: string, style: CSSProperties, content: ReactNode) => (
    <div
      key={item.key}
      // The pieces of a task over several days share one id, on the first shown.
      id={!spanOf(item) || item.day === (spanOf(item)!.first > range.from ? spanOf(item)!.first : range.from) ? `plan-${item.key}` : undefined}
      role="button"
      tabIndex={-1}
      className={className}
      style={style}
      aria-label={describe(item)}
      title={title(item)}
      data-selected={(!move && !inPlanning && item.key === selected) || undefined}
      data-moving={(move?.first && item.kind === "task" && item.task.id === move.task.id) || undefined}
      data-origin={(move && !move.first && item.kind === "task" && item.task.id === move.task.id) || undefined}
      data-busy={(item.kind !== "event" && props.busy.has(item.task.id)) || undefined}
      onMouseDown={(event) => event.preventDefault()}
      {...(dragStarts(item) ? blockDrag.handlers("move", item) : {})}
      onClick={() => { if (!move) setSelected(item.key); }}
      onDoubleClick={() => { if (!move) open(item); }}
    >
      {content}
    </div>
  );

  const mark = (item: Item) => (item.kind === "deadline" || dueOnDeadline(item)) && <i className="cal-diamond" aria-hidden="true" />;

  const name = (item: Item) => (
    <>
      {mark(item)}
      {title(item)}
      {item.kind !== "event" && (item.kind === "repeat" || item.task.recurring) && " ↻"}
    </>
  );

  const chip = (item: Item) => entry(
    item,
    `cal-chip ${kindClass(item)}`,
    { "--c": color(item) } as CSSProperties,
    <>
      {check(item)}
      <span>{name(item)}{spanOf(item) && <em> {spanNote(item)}</em>}</span>
      {mode === "week" && ends(item, item.day === spanOf(item)?.first, !spanOf(item) || item.day === spanOf(item)?.last)}
    </>,
  );

  const monthItem = (item: Item) => {
    const days = spanOf(item);
    if (!days) {
      return entry(
        item,
        `cal-item ${kindClass(item)}`,
        { "--c": color(item) } as CSSProperties,
        <>
          <span>{item.start !== null && <em>{clockText(item.start)} </em>}{name(item)}</span>
          {ends(item, false, true)}
        </>,
      );
    }
    // A piece of a bar, shaped by where its week and the task begin and end.
    const index = range.days.indexOf(item.day);
    const rowFirst = range.days[index - (index % 7)]!;
    const opens = item.day === days.first;
    const done = item.kind === "task" && item.task.completed;
    return entry(
      item,
      `cal-item bar${done ? " done" : ""}${opens ? " opens" : ""}${item.day === days.last ? " closes" : ""}`,
      { "--c": color(item) } as CSSProperties,
      <>
        <span>{opens || item.day === rowFirst ? name(item) : "\u00a0"}</span>
        {ends(item, opens, item.day === days.last)}
      </>,
    );
  };

  const agendaItem = (item: Item) => {
    const state = timeState(item, today, now);
    return entry(
      item,
      `cal-agenda-row ${kindClass(item)}${state ? ` is-${state}` : ""}`,
      { "--c": color(item) } as CSSProperties,
      <>
        <time>{item.start === null ? "Any time" : item.kind === "event" ? span(item.start, item.end!) : clockText(item.start)}</time>
        <i aria-hidden="true" />
        <span>{check(item)}{name(item)}</span>
        <small>
          {item.kind === "event"
            ? [feed(item.event.calendarId)?.name, item.event.free ? "Free" : null].filter(Boolean).join(" · ")
            : [item.task.project, item.task.estimate ? minutesText(item.task.estimate) : null].filter(Boolean).join(" · ")}
        </small>
      </>,
    );
  };

  const planItem = (item: Item) => entry(
    item,
    `cal-plan-item ${kindClass(item)}`,
    { "--c": color(item) } as CSSProperties,
    <>
      <b>{mark(item)}{title(item)}</b>
      <small>
        {item.kind === "deadline" ? "Deadline" : spanOf(item) ? spanNote(item) : [
          item.start === null ? (item.kind === "event" ? "All day" : "Any time") : clockText(item.start),
          item.kind === "event"
            ? item.start === null ? null : minutesText(item.end! - item.start)
            : item.task.estimate ? minutesText(item.task.estimate) : null,
        ].filter(Boolean).join(" · ")}
        {item.kind !== "event" && (item.kind === "repeat" || item.task.recurring) && " ↻"}
      </small>
      {ends(item, item.day === spanOf(item)?.first, !spanOf(item) || item.day === spanOf(item)?.last)}
    </>,
  );

  const arriving = (name: string, note: string) => (
    <div id="cal-ghost" className="cal-plan-item ghost"><b>{name}</b><small>{note}</small></div>
  );
  const incoming = move && !move.first
    ? { day: move.to.day, minutes: move.to.day === move.from.day ? 0 : move.task.estimate ?? 0, card: arriving(move.task.title, move.to.start === null ? "Moving here" : `Moving here · ${clockText(move.to.start)}`) }
    : dragged && drag?.place
      ? { day: drag.place.day, minutes: dragged.estimate ?? 0, card: arriving(dragged.title, "Drop to plan here") }
    : inPlanning && chosen
      ? { day: planning.day, minutes: chosen.estimate ?? 0, card: arriving(chosen.title, "Planning here · Enter") }
      : null;
  // Beside the Inbox, only the stretch of days that holds the chosen one fits.
  const planDays = inPlanning
    ? range.days.slice(Math.floor(Math.max(0, range.days.indexOf(planning.day)) / PLANNING_DAYS) * PLANNING_DAYS).slice(0, PLANNING_DAYS)
    : range.days;

  // The Week draws tasks over several days as bars above the lane.
  const bars = mode === "week" ? spanRows(items, range.days) : null;
  const laneItems = (day: string) => items.filter((item) => item.day === day && item.start === null && !(bars && spanOf(item)));
  const weekBars = () => onePerKey(items.filter((item) => spanOf(item))).map((item) => {
    const days = spanOf(item)!;
    const first = Math.max(0, range.days.indexOf(days.first));
    const last = range.days.includes(days.last) ? range.days.indexOf(days.last) : range.days.length - 1;
    const done = item.kind === "task" && item.task.completed;
    return entry(
      item,
      `cal-bar-task${done ? " done" : ""}${days.first >= range.from ? " opens" : " resumes"}${days.last <= range.to ? " closes" : " goes-on"}`,
      { "--c": color(item), gridColumn: `${first + 2} / ${last + 3}`, gridRow: bars!.rows.get(item.key)! + 1 } as CSSProperties,
      <>
        {check(item)}
        <span>{name(item)} <small>{daysText(days)}</small></span>
        {ends(item, days.first >= range.from, days.last <= range.to)}
      </>,
    );
  });
  const limit = LANE_ROWS[mode];
  const laneOpen = expanded || range.days.some((day) => laneItems(day).findIndex((item) => item.key === selected) >= limit);

  const blocks = (day: string) => {
    const timed = items.filter((item) => item.day === day && item.start !== null);
    const spans = timed.map((item) => ({ key: item.key, start: item.start!, end: item.end! }));
    const stacked = mode === "week";
    const slots = columns(spans);
    const layers = cascade(spans);
    return timed.map((item) => {
      const slot = slots.get(item.key)!;
      const layer = layers.get(item.key)!;
      const height = Math.max(((item.end! - item.start!) / 60) * HOUR - 2, 19);
      // Under another that starts almost with it, only one line of title fits.
      const covered = stacked && layer.room < 1;
      const narrow = covered || (stacked && layer.left >= 35);
      const short = height < 32 || covered;
      const visible = stacked && layer.clear !== null && layer.room === 1 ? Math.min(height, (layer.clear / 60) * HOUR) : height;
      const sub = item.kind === "event"
        ? item.event.free ? "Free" : [span(item.start!, item.end!), mode === "day" ? item.event.location : null].filter(Boolean).join(" · ")
        : [clockText(item.start!), item.task.estimate ? minutesText(item.task.estimate) : null, mode === "day" ? item.task.project : null].filter(Boolean).join(" · ");
      return entry(
        item,
        `cal-block ${kindClass(item)}${short ? " short" : ""}${stacked && layer.left > 0 ? " over" : ""}`,
        {
          "--c": color(item),
          top: (item.start! / 60) * HOUR + 1,
          height,
          left: `calc(${stacked ? layer.left : (100 * slot.column) / slot.columns}% + 2px)`,
          width: `calc(${stacked ? 100 - layer.left : 100 / slot.columns}% - 4px)`,
          "--z": stacked ? layer.order + 1 : 1,
        } as CSSProperties,
        <>
          <div className="cal-block-title" style={stacked && layer.room < 1 ? { width: `${layer.room * 100}%` } : undefined}>
            {!narrow && check(item)}
            <span style={short ? undefined : { WebkitLineClamp: Math.max(1, Math.floor((visible - (visible < height ? 4 : 20)) / 14)) }}>{name(item)}</span>
          </div>
          {!short && visible === height && <small>{sub}</small>}
          {dragStarts(item) && item.kind === "task" && !item.task.completed && <i className="cal-resize" aria-hidden="true" {...blockDrag.handlers("resize", item)} />}
        </>,
      );
    });
  };

  const newLength = move ? lengthChange(move) : undefined;
  const ghostLength = move ? newLength?.to ?? length(move.task) : 0;

  const ghost = move && !move.first && (
    mode === "month" ? (
      <div id="cal-ghost" className="cal-item ghost"><span>{move.to.start !== null && <em>{clockText(move.to.start)} </em>}{move.task.title}</span></div>
    ) : move.to.start === null ? (
      <div id="cal-ghost" className="cal-chip ghost"><span>{move.task.title}{newLength && ` · ${minutesText(newLength.to)}`}</span></div>
    ) : (
      <div
        id="cal-ghost"
        className="cal-block ghost"
        style={{ top: (move.to.start / 60) * HOUR + 1, height: Math.max((ghostLength / 60) * HOUR - 2, 32), left: 2, width: "calc(100% - 4px)" }}
      >
        <div className="cal-block-title"><span style={{ WebkitLineClamp: 1 }}>{move.task.title}</span></div>
        <small>
          {span(move.to.start, Math.min(1440, move.to.start + ghostLength))}
          {newLength
            ? ` · ${minutesText(newLength.to)}, was ${minutesText(length(move.task))}`
            : move.from.start !== null && ` · was ${clockText(move.from.start)}`}
        </small>
      </div>
    )
  );

  const total = plannedMinutes(items);
  // The Monday inside the shown week names it.
  const week = isoWeek(addDays(range.from, props.firstDay === 0 ? 1 : 0));
  const against = (minutes: number) => `${minutesText(minutes)} / ${minutesText(props.dayMinutes)}`;
  const ahead = plannedMinutes(items.filter((item) => item.day >= today && item.day.startsWith(month)));
  const summary = agenda ? rangeTitle(mode, cursor)
    : mode === "plan"
    ? inPlanning ? "Pick a task, then a day" : rangeTitle(mode, cursor, props.firstDay, choices.planDays)
    : !ready
    ? props.loading ? "Loading…" : ""
    : quarter
      ? `${dayLabel(cursor, { weekday: "short", month: "short", day: "numeric" })}: ${daySummary(items.filter((item) => item.day === cursor))}`
      : mode === "month"
      ? ahead > 0 ? `${minutesText(ahead)} planned from ${today.startsWith(month) ? "today" : "its start"}` : "Nothing planned ahead"
      : mode === "week"
      ? [`Week ${week.week}`, week.year, total > 0 ? `${minutesText(total)} planned` : null].filter(Boolean).join(" · ")
      : [
        range.from === today && props.done > 0 ? `${props.done} done` : null,
        total > 0 ? `${against(total)} tasks` : null,
        meetingMinutes(items) > 0 ? `${minutesText(meetingMinutes(items))} meetings` : null,
      ].filter(Boolean).join(" · ") || "Nothing planned";

  const notes = ready ? [
    data.eventsState === "failed" ? "Events of your other calendars could not be read." : null,
    data.repeatsPartial ? "Some coming dates of repeating tasks are not shown." : null,
    data.truncated ? "This range holds more than Buddy shows." : null,
  ].filter(Boolean) : [];

  /** The item as the move or resize in progress would leave it. */
  const previewed = (item: Item): Item => {
    if (!move || move.first || item.kind === "event" || item.kind === "deadline" || item.key !== selected && item.task.id !== move.task.id) return item;
    const { start, day } = move.to;
    return {
      ...item,
      day,
      start,
      end: start === null ? null : Math.min(1440, start + ghostLength),
      task: { ...item.task, estimate: newLength?.to ?? item.task.estimate },
    };
  };

  const properties = (item: Item): [string, string][] => {
    const when = item.start === null ? "Any time" : span(item.start, item.end!);
    if (item.kind === "event") {
      const { begins, ends, location, free, calendarId } = item.event;
      const spans = begins.slice(0, 10) !== ends.slice(0, 10);
      const days = spans ? `${formatDay(begins.slice(0, 10))} ${begins.slice(11)} – ${formatDay(ends.slice(0, 10))} ${ends.slice(11)}`.replace(/\s+/g, " ").trim() : null;
      return [
        ["When", days ?? `${formatDay(item.day)}, ${when.toLowerCase() === "any time" ? "all day" : when}`],
        ...(location ? [["Where", location] as [string, string]] : []),
        ["Calendar", feed(calendarId)?.name ?? "Calendar"],
        ...(free ? [["Shown as", "Free"] as [string, string]] : []),
      ];
    }
    const task = item.task;
    if (item.kind === "deadline") {
      return [
        ["Deadline", formatDay(item.day)],
        ["Do", task.due ? formatDay(task.due.slice(0, 10)) : "No date"],
        ...(task.project ? [["Project", task.project] as [string, string]] : []),
      ];
    }
    const days = spanOf(item);
    return [
      days
        ? ["Days", `${daysText(days)}${task.start === null ? "" : `, until ${clockText(task.start)}`}`]
        : ["Do", `${formatDay(item.day)}${item.start === null ? "" : ` ${when}`}`],
      ...(task.estimate ? [["Estimate", minutesText(task.estimate)] as [string, string]] : []),
      ...(task.project ? [["Project", task.project] as [string, string]] : []),
      ...(task.priority < 4 ? [["Priority", String(task.priority)] as [string, string]] : []),
      ...(task.labels.length > 0 ? [["Labels", task.labels.map((label) => label.name).join(", ")] as [string, string]] : []),
      ...(task.deadline ? [["Deadline", formatDay(task.deadline)] as [string, string]] : []),
    ];
  };

  const heading = (item: Item) => (item.kind === "event" ? "Event" : item.kind === "repeat" ? "Coming date" : item.kind === "deadline" ? "Deadline" : "Selected task");

  const facts = (item: Item) => (
    <>
      <h2>{heading(item)}</h2>
      <h3>{title(item)}</h3>
      <dl>
        {properties(item).map(([term, value]) => (
          <div key={term}><dt>{term}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      {item.kind === "repeat" && <p>One date of a repeating task. The other dates stay as they are.</p>}
      {item.kind === "event" && <p>Read-only. Edit it in its own calendar.</p>}
    </>
  );

  const seriesDate = current?.kind === "task" && current.task.recurring && !current.task.completed;
  const alt = navigator.userAgent.includes("Mac") ? "⌥" : "Alt ";
  const spanKeys: [string, ...string[]][] = [["Move the days", "←", "→"], ["Last day", "⇧←", "⇧→"], ["First day", `${alt}⇧←`, `${alt}⇧→`]];
  const spanned = move ? move.first !== undefined : current !== undefined && spanOf(current) !== undefined && !fixedReason(current);
  const sideKeys: [string, ...string[]][] | null = spanned ? [...spanKeys, ...(move ? [["Save", "Enter"], ["Cancel", "Esc"]] : [["Open the task", "Enter"]]) as [string, ...string[]][]]
    : !move && current?.kind === "deadline" ? [["Change the deadline", "d"], ["Open the task", "Enter"]]
    : move ? [
    ...(move.kind === "task" ? [["Length, 15 minutes", "⇧↑", "⇧↓"] as [string, ...string[]]] : []),
    ...(move.kind === "task" && move.task.recurring ? [] : [["Time, 15 minutes", "↑", "↓"], ["One day", "←", "→"]] as [string, ...string[]][]),
    ["Save", "Enter"],
    ["Cancel", "Esc"],
  ] : current?.kind === "repeat" ? [
    ["Complete this date", "c"], ["Skip this date", "⇧K"], ["Move this date", "←", "↑", "↓", "→"], ["Open the series", "Enter"],
  ] : seriesDate ? [
    ["Complete", "c"], ["Skip this date", "⇧K"], ["Length, 15 minutes", "⇧↑", "⇧↓"], ["Open the task", "Enter"],
  ] : current?.kind === "task" && !current.task.completed ? [
    ["15 minutes", "↑", "↓"], ["Length", "⇧↑", "⇧↓"], ["One day", "←", "→"], ["Remove the time", "u"], ["Pick a date", "s"],
  ] : null;

  const moveText = !move ? "" : move.saving ? "Saving…"
    : move.first ? `Moving to ${daysText({ first: move.first.to, last: move.to.day })}`
    : newLength && samePlace(move.from, move.to) ? `Length ${minutesText(newLength.to)}`
      : `Moving ${move.kind === "repeat" ? "this date " : ""}to ${placeText(move.to)}${newLength ? `, ${minutesText(newLength.to)}` : ""}`;

  const key = (does: string, ...names: string[]) => (
    <span>{names.map((text) => <kbd key={text}>{text}</kbd>)} {does}</span>
  );

  return (
    <main className="cal">
      <header className="cal-head" data-tauri-drag-region>
        <div className="cal-line" data-tauri-drag-region>
          <h1 data-tauri-drag-region>
            {agenda ? "Agenda" : mode !== "plan" ? rangeTitle(mode, cursor, props.firstDay)
              : inPlanning ? "Plan from the Inbox" : `${cursor === today ? "Next " : ""}${range.days.length} days`}
          </h1>
          {props.actions}
        </div>
        <div className="cal-line" data-tauri-drag-region>
          <p data-tauri-drag-region aria-live={quarter ? "polite" : undefined}>
            {summary}
            {ready && props.late > 0 && (quarter ? cursor === today : range.days.includes(today)) && <em>{props.late} late</em>}
          </p>
          <div className="cal-modes" role="group" aria-label="Calendar view">
            {MODES.map(([item, text, letter]) => (
              <button type="button" key={item} aria-pressed={mode === item} title={`${text} (g ${letter})`} onClick={() => props.onMode(item)}>
                {text}
              </button>
            ))}
          </div>
          <div className="cal-step">
            <button type="button" aria-label={`Previous ${mode}`} title={`Previous ${mode} ([)`} onClick={() => turn(-1)}><Icon path="M12 5.500 7.500 10l4.500 4.500" /></button>
            <button type="button" className="cal-today" title="Today (t)" onClick={goToday}>Today</button>
            <button type="button" aria-label={`Next ${mode}`} title={`Next ${mode} (])`} onClick={() => turn(1)}><Icon path="M8 5.500 12.500 10 8 14.500" /></button>
          </div>
          <button type="button" className="cal-icon cal-view" aria-label="View" title="View (v)" aria-expanded={menu !== null} onClick={() => setMenu(menu ? null : "view")}>
            <Icon path="M4.500 10h.010M10 10h.010M15.500 10h.010" />
          </button>
        </div>
      </header>

      {menu && (
        <CalendarMenu
          choices={choices}
          calendars={data?.calendars ?? []}
          hidden={hidden}
          startOnCalendars={menu === "calendars"}
          onChoose={props.onChoose}
          onToggleCalendar={toggleCalendar}
          onPlanInbox={mode === "plan" ? startPlanning : undefined}
          onShowInbox={mode === "day" || mode === "week" ? () => { setMenu(null); setShelf((open) => !open); } : undefined}
          shelfOpen={shelfOpen}
          onClose={() => setMenu(null)}
        />
      )}

      {props.alert}
      {notes.length > 0 && <p className="cal-note" role="status">{notes.join(" ")}</p>}

      <div className="cal-body" data-mode={mode} data-planning={inPlanning || undefined} data-shelf={shelfOpen || undefined} style={{ "--n": range.days.length } as CSSProperties}>
        {(inPlanning || shelfOpen) && <PlanningList rows={waiting} selected={inPlanning ? chosen?.id ?? null : null} drag={drag} handlers={dragHandlers} onSelect={(id) => pick(waiting.findIndex((row) => row.id === id))} />}
        <div className="cal-main">
          {agenda ? (
            <div className="cal-scroll cal-agenda" ref={scroller}>
              {ready && <CalendarAgenda days={range.days} today={today} now={now} items={items} render={agendaItem} chip={chip} onDay={openDay} />}
            </div>
          ) : mode === "plan" ? (
            <CalendarPlan
              days={planDays}
              perRow={inPlanning ? 4 : 7}
              today={today}
              items={items}
              selected={inPlanning ? null : selected}
              dayMinutes={props.dayMinutes}
              incoming={incoming}
              dropDay={drag?.place?.day ?? null}
              render={planItem}
              onDay={openDay}
            />
          ) : quarter ? (
            <CalendarQuarter
              months={[0, 1, 2].map((offset) => addMonths(range.from, offset).slice(0, 7))}
              today={today}
              chosen={cursor}
              firstDay={props.firstDay}
              items={items}
              dayMinutes={props.dayMinutes}
              color={color}
              onDay={openDay}
              onMonth={(day) => { props.onCursor(day); props.onMode("month"); }}
            />
          ) : mode === "month" ? (
            <CalendarMonth
              days={range.days}
              month={month}
              today={today}
              items={items}
              selected={selected}
              dayMinutes={props.dayMinutes}
              ghostDay={move?.to.day ?? null}
              ghost={ghost}
              render={monthItem}
              onDay={openDay}
            />
          ) : (
          <div className="cal-scroll" ref={scroller}>
            <div className="cal-top">
              <div className="cal-columns cal-days">
                <span />
                {range.days.map((day) => {
                  const planned = plannedMinutes(items.filter((item) => item.day === day));
                  return (
                    <button
                      type="button"
                      key={day}
                      className="cal-day"
                      tabIndex={mode === "day" ? -1 : 0}
                      data-today={day === today || undefined}
                      data-past={day < today || undefined}
                      onClick={() => openDay(day)}
                    >
                      {dayLabel(day, { weekday: "short" })}
                      <b>{Number(day.slice(8))}</b>
                      {mode === "week" && planned > 0 && <small data-over={planned > props.dayMinutes || undefined}>{against(planned)}</small>}
                    </button>
                  );
                })}
              </div>
              {bars && bars.count > 0 && <div className="cal-columns cal-bars">{weekBars()}</div>}
              <div className="cal-columns cal-lane" data-open={laneOpen || undefined}>
                <span>Any time</span>
                {range.days.map((day) => {
                  const all = laneItems(day);
                  const visible = laneOpen ? all : all.slice(0, limit);
                  return (
                    <div key={day} data-plan-day={day} data-drop={(drag?.place?.day === day && drag.place.start === null) || undefined}>
                      {visible.map(chip)}
                      {all.length > visible.length && <button type="button" className="cal-more" onClick={() => setExpanded(true)}>+{all.length - visible.length} more</button>}
                      {expanded && all.length > limit && <button type="button" className="cal-more" onClick={() => setExpanded(false)}>Show less</button>}
                      {move && move.to.day === day && move.to.start === null && ghost}
                      {dragged && drag?.place?.day === day && drag.place.start === null && (
                        <div className="cal-chip ghost"><span>{dragged.title}</span></div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="cal-columns cal-grid" style={{ height: 24 * HOUR }}>
              <div className="cal-hours">
                {Array.from({ length: 23 }, (_, index) => <span key={index} style={{ top: (index + 1) * HOUR }}>{hourText(index + 1)}</span>)}
              </div>
              {range.days.map((day) => (
                <div key={day} className="cal-column" data-plan-day={day} data-plan-grid data-today={day === today || undefined} data-past={day < today || undefined} data-drop={(drag?.place?.day === day && drag.place.start !== null) || undefined}>
                  {blocks(day)}
                  {dragged && drag?.place?.day === day && drag.place.start !== null && (
                    <div
                      className="cal-block ghost"
                      style={{ top: (drag.place.start / 60) * HOUR + 1, height: Math.max((length(dragged) / 60) * HOUR - 2, 32), left: 2, width: "calc(100% - 4px)", pointerEvents: "none" }}
                    >
                      <div className="cal-block-title"><span style={{ WebkitLineClamp: 1 }}>{dragged.title}</span></div>
                      <small>{span(drag.place.start, Math.min(1440, drag.place.start + length(dragged)))}</small>
                    </div>
                  )}
                  {move && move.to.day === day && move.to.start !== null && ghost}
                  {day === today && <div className="cal-now" style={{ top: (now / 60) * HOUR }} aria-hidden="true" />}
                </div>
              ))}
            </div>
          </div>
          )}
        </div>
        {mode === "day" && (
          <aside className="cal-side">
            {current ? facts(previewed(current)) : <p>{ready ? "Nothing on this day. Press q to add a task." : ""}</p>}
            {sideKeys && <div className="cal-side-keys">{sideKeys.map(([does, ...names]) => (
              <span key={does}>{does} <span>{names.map((text) => <kbd key={text}>{text}</kbd>)}</span></span>
            ))}</div>}
          </aside>
        )}
      </div>

      {menu ? (
        <footer className="cal-hints">
          {key("Move", "↑", "↓")}
          {key("Choose", "Enter")}
          {key("Close", "Esc")}
        </footer>
      ) : inPlanning ? (
        <footer className="cal-hints moving" role="status">
          <strong>{planning.saving ? "Saving…" : chosen ? `“${chosen.title}” on ${placeText({ day: planning.day, start: null }).replace(", any time", "")}` : "Nothing waits for a date."}</strong>
          <span className="cal-space" />
          {key("Day", "←", "→")}
          {key("Task", "↑", "↓")}
          <button type="button" onClick={() => void writePlan()}><kbd>Enter</kbd> Save</button>
          <button type="button" onClick={() => setPlanning(null)}><kbd>Esc</kbd> Close</button>
        </footer>
      ) : move ? (
        <footer className="cal-hints moving" role="status">
          <strong>{moveText}</strong>
          <span className="cal-space" />
          {key(move.first ? "Move the days" : byDays ? "Move a day or a week" : "Move", "←", "↑", "↓", "→")}
          {move.first && key("Last day", "⇧←", "⇧→")}
          {move.first && key("First day", `${alt}⇧←`, `${alt}⇧→`)}
          <button type="button" onClick={() => void save()}><kbd>Enter</kbd> Save</button>
          <button type="button" onClick={cancelMove}><kbd>Esc</kbd> Cancel</button>
        </footer>
      ) : quarter ? (
        <footer className="cal-hints">
          {key("Day or week", "←", "↑", "↓", "→")}
          {key("Month", "PgUp", "PgDn")}
          {key("Open the day", "Enter")}
          <span className="cal-space" />
          {key("Quarter", "[", "]")}
          {key("Today", "t")}
          {key("All keys", "?")}
        </footer>
      ) : agenda ? (
        <footer className="cal-hints">
          {key("Select", "j", "k")}
          {current && key("Open", "Enter")}
          {current?.kind === "task" && key(current.task.completed ? "Reopen" : "Complete", "c")}
          {current?.kind === "repeat" && key("Complete date", "c")}
          {current?.kind === "task" && key("Date", "s")}
          {current?.kind === "deadline" && key("Deadline", "d")}
          {key("Add here", "q")}
          <span className="cal-space" />
          {key("Week", "[", "]")}
          {key("Today", "t")}
          {key("All keys", "?")}
        </footer>
      ) : (
        <footer className="cal-hints">
          {key("Select", "←", "↑", "↓", "→")}
          {current && !fixedReason(current) && key(current.kind === "repeat" ? "Pick up the date" : "Pick up", "p")}
          {current && key("Open", "Enter")}
          {current?.kind === "task" && key(current.task.completed ? "Reopen" : "Complete", "c")}
          {current?.kind === "repeat" && key("Complete date", "c")}
          {current?.kind === "deadline" && key("Deadline", "d")}
          {(current?.kind === "repeat" || seriesDate) && key("Skip", "⇧K")}
          {current?.kind !== "repeat" && !seriesDate && !spanned && key("Add here", "q")}
          <span className="cal-space" />
          {mode !== "plan" && key(MODES.find(([item]) => item === mode)![1], "[", "]")}
          {mode === "month" ? key("Menu", "v") : mode === "plan" ? key("From Inbox", "l") : key("Today", "t")}
          {key("All keys", "?")}
        </footer>
      )}

      {shown && (
        <div className="shortcut-shade" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetail(null); }}>
          <div className="cal-card" role="dialog" aria-label={heading(shown)}>
            {facts(shown)}
            <div className="cal-card-actions">
              <button type="button" onClick={() => setDetail(null)}>Close <kbd>Esc</kbd></button>
              {shown.kind === "repeat" && (
                <>
                  <button type="button" onClick={() => { setDetail(null); actOnDate(shown, "complete"); }}>Complete <kbd>c</kbd></button>
                  <button type="button" onClick={() => { setDetail(null); actOnDate(shown, "skip"); }}>Skip <kbd>⇧K</kbd></button>
                  <button type="button" onClick={() => props.onOpenInWeb(shown.task.id)}>Open in OpenTodo</button>
                  <button type="button" className="cal-card-main" onClick={() => { setDetail(null); props.onOpen(shown.task.id); }}>Open the series <kbd>Enter</kbd></button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
