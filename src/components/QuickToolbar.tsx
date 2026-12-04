import { useState } from "react";
import type { CaptureSuggestion } from "./captureSuggestions";
import { isoDate, monthGrid } from "./lineTokens";

export type ToolbarMenu = "date" | "priority" | "project" | "label";

export type DueChange = { date?: string | null; time?: string | null };

type Props = {
  open: ToolbarMenu | null;
  disabled: boolean;
  projects: CaptureSuggestion[];
  labels: CaptureSuggestion[];
  isLabelSelected: (label: CaptureSuggestion) => boolean;
  onOpen: (menu: ToolbarMenu | null) => void;
  onDue: (change: DueChange, close: boolean) => void;
  onPriority: (priority: string) => void;
  onProject: (project: CaptureSuggestion) => void;
  onLabel: (label: CaptureSuggestion) => void;
};

const BUTTONS: Array<{ menu: ToolbarMenu; label: string; path: string }> = [
  { menu: "date", label: "Set date", path: "M4 5.5h12a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1ZM3 9h14M7 3v4M13 3v4M7 12h.01M10 12h.01M13 12h.01M7 14.5h.01M10 14.5h.01" },
  { menu: "priority", label: "Set priority", path: "M5 17V4m0 .5c3.5-2 6.5 2 10 0v7c-3.5 2-6.5-2-10 0" },
  { menu: "project", label: "Set project", path: "M3 6a1.5 1.5 0 0 1 1.5-1.5h3.300l1.700 2h6A1.5 1.5 0 0 1 17 8v6.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5Z" },
  { menu: "label", label: "Set labels", path: "M3.5 4.5v5l7 7a1 1 0 0 0 1.400 0l4.600-4.600a1 1 0 0 0 0-1.400l-7-7h-5a1 1 0 0 0-1 1ZM7 8h.01" },
];

export const PRIORITIES = [
  { token: "p1", name: "Priority 1", hue: "red" },
  { token: "p2", name: "Priority 2", hue: "orange" },
  { token: "p3", name: "Priority 3", hue: "blue" },
  { token: "p4", name: "No priority", hue: "slate" },
];

const QUICK_DATES = [
  { name: "Today", words: "today" },
  { name: "Tomorrow", words: "tomorrow" },
  { name: "This weekend", words: "this sat" },
  { name: "Next week", words: "next week" },
];

const TIMES = ["09:00", "12:00", "17:00", "20:00"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function DateMenu({ onDue, selected, withTime = true, clearLabel = "Clear date" }: {
  onDue: Props["onDue"];
  /** The value already saved, which the calendar opens on and marks. */
  selected?: { date: string | null; time: string | null };
  withTime?: boolean;
  clearLabel?: string;
}) {
  const today = new Date();
  const [month, setMonth] = useState(() => {
    const [year, number] = (selected?.date ?? isoDate(today)).split("-").map(Number);
    return new Date(year!, number! - 1, 1);
  });
  const [picked, setPicked] = useState<string | null>(selected?.date ?? null);
  const [customTime, setCustomTime] = useState("");

  return (
    <div className="date-menu">
      <div className="date-quick">
        {QUICK_DATES.map((choice) => (
          <button type="button" key={choice.words} onClick={() => { setPicked(null); onDue({ date: choice.words }, false); }}>
            {choice.name}
          </button>
        ))}
      </div>
      <div className="date-month">
        <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
        <strong aria-live="polite">{month.toLocaleDateString("en", { month: "long", year: "numeric" })}</strong>
        <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
      </div>
      <div className="date-grid">
        {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
        {monthGrid(month.getFullYear(), month.getMonth()).map((day) => {
          const value = isoDate(day);
          return (
            <button
              type="button"
              key={value}
              aria-label={day.toLocaleDateString("en", { dateStyle: "full" })}
              aria-pressed={picked === value}
              data-outside={day.getMonth() !== month.getMonth() || undefined}
              data-today={value === isoDate(today) || undefined}
              onClick={() => { setPicked(value); onDue({ date: value }, false); }}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
      {withTime ? (
        <>
          <div className="date-times">
            {TIMES.map((time) => <button type="button" key={time} aria-pressed={selected ? selected.time === time : undefined} onClick={() => onDue({ time }, true)}>{time}</button>)}
          </div>
          <div className="date-custom">
            <input type="time" aria-label="Custom time" value={customTime} onChange={(event) => setCustomTime(event.currentTarget.value)} />
            <button type="button" disabled={!customTime} onClick={() => onDue({ time: customTime }, true)}>Set time</button>
          </div>
          <div className="date-custom">
            <button type="button" onClick={() => onDue({ time: null }, true)}>No time</button>
            <button type="button" onClick={() => onDue({ date: null, time: null }, true)}>{clearLabel}</button>
          </div>
        </>
      ) : (
        <div className="date-custom">
          <button type="button" onClick={() => onDue({ date: null, time: null }, true)}>{clearLabel}</button>
        </div>
      )}
    </div>
  );
}

export function Choices({ items, empty, selected, onChoose }: {
  items: CaptureSuggestion[];
  empty: string;
  selected?: (item: CaptureSuggestion) => boolean;
  onChoose: (item: CaptureSuggestion) => void;
}) {
  if (items.length === 0) return <p className="toolbar-empty">{empty}</p>;
  return items.map((item) => (
    <button type="button" className="toolbar-item" key={item.id} aria-pressed={selected?.(item)} onClick={() => onChoose(item)}>
      <i aria-hidden="true" style={item.color?.startsWith("#") ? { background: item.color } : undefined} />
      <span>{item.label}</span>
      {item.secondary && <small>{item.secondary}</small>}
    </button>
  ));
}

export function QuickToolbar(props: Props) {
  const { open, disabled, onOpen } = props;
  return (
    <div className="quick-toolbar">
      {BUTTONS.map((button) => (
        <button
          className="capture-icon-button"
          type="button"
          key={button.menu}
          disabled={disabled}
          aria-label={button.label}
          aria-haspopup="true"
          aria-expanded={open === button.menu}
          title={button.label}
          onClick={() => onOpen(open === button.menu ? null : button.menu)}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={button.path} /></svg>
        </button>
      ))}
      {open && !disabled && (
        <div className="toolbar-popover" data-menu={open}>
          {open === "date" && <DateMenu onDue={props.onDue} />}
          {open === "priority" && PRIORITIES.map((priority) => (
            <button type="button" className="toolbar-item" key={priority.token} onClick={() => props.onPriority(priority.token)}>
              <i aria-hidden="true" data-hue={priority.hue} />
              <span>{priority.token} · {priority.name}</span>
            </button>
          ))}
          {open === "project" && <Choices items={props.projects} empty="No projects yet." onChoose={props.onProject} />}
          {open === "label" && <Choices items={props.labels} empty="No labels yet." selected={props.isLabelSelected} onChoose={props.onLabel} />}
        </div>
      )}
    </div>
  );
}
