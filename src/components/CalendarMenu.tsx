import { useEffect, useRef } from "react";
import { PLAN_SPANS, type CalendarFeed } from "./calendarModel";
import type { ColourBy, ViewChoices } from "./calendarSettings";
import { arrowFocus } from "./ShortcutHelp";

const COLOURS: readonly [ColourBy, string][] = [["project", "Project"], ["label", "Label"], ["priority", "Priority"]];

/** What the calendar shows and how it is coloured, on this computer. */
export function CalendarMenu({ choices, calendars, hidden, startOnCalendars, onChoose, onToggleCalendar, onPlanInbox, onShowInbox, shelfOpen, onClose }: {
  choices: ViewChoices;
  calendars: readonly CalendarFeed[];
  hidden: ReadonlySet<string>;
  startOnCalendars: boolean;
  onChoose: (choices: ViewChoices) => void;
  onToggleCalendar: (id: string) => void;
  /** Given in the Plan, which also offers its length. */
  onPlanInbox?: () => void;
  /** Day and Week: show or hide the Inbox beside the calendar, to drag from. */
  onShowInbox?: () => void;
  shelfOpen?: boolean;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const start = startOnCalendars ? "[data-calendar]" : "button";
    menu.current?.querySelector<HTMLElement>(start)?.focus();
  }, [startOnCalendars]);

  const item = (key: string, name: string, on: boolean, choose: () => void, swatch?: string | null) => (
    <button
      type="button"
      key={key}
      className="toolbar-item"
      data-calendar={swatch !== undefined || undefined}
      aria-pressed={on}
      onClick={choose}
    >
      {swatch !== undefined && <i style={swatch ? { background: swatch } : undefined} />}
      <span>{name}</span>
    </button>
  );

  return (
    <>
      <div className="planner-shade" onMouseDown={onClose} />
      <div
        ref={menu}
        className="toolbar-popover cal-menu"
        role="dialog"
        aria-label="View"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape" || event.key === "v") {
            event.preventDefault();
            onClose();
          } else if (event.key === "l" && (onPlanInbox || onShowInbox)) {
            // The key the menu shows works while it is open.
            event.preventDefault();
            (onPlanInbox ?? onShowInbox)?.();
          } else arrowFocus(event);
        }}
      >
        {item("completed", "Show completed tasks", choices.completed, () => onChoose({ ...choices, completed: !choices.completed }))}
        {item("repeats", "Show repeating dates", choices.repeats, () => onChoose({ ...choices, repeats: !choices.repeats }))}
        {item("deadlines", "Show deadlines", choices.deadlines, () => onChoose({ ...choices, deadlines: !choices.deadlines }))}
        {onPlanInbox && <p className="popover-title">Plan shows</p>}
        {onPlanInbox && PLAN_SPANS.map((days) => item(`span-${days}`, `${days} days`, choices.planDays === days, () => onChoose({ ...choices, planDays: days })))}
        <p className="popover-title">Colour by</p>
        {COLOURS.map(([value, name]) => item(value, name, choices.colourBy === value, () => onChoose({ ...choices, colourBy: value })))}
        {calendars.length > 0 && <p className="popover-title">Calendars</p>}
        {calendars.map((calendar) => item(calendar.id, calendar.name, !hidden.has(calendar.id), () => onToggleCalendar(calendar.id), calendar.color))}
        {onShowInbox && (
          <button type="button" className="toolbar-item cal-menu-last" onClick={onShowInbox}>
            <span>{shelfOpen ? "Hide the Inbox" : "Show the Inbox to drag from"}</span>
            <kbd>l</kbd>
          </button>
        )}
        {onPlanInbox && (
          <button type="button" className="toolbar-item cal-menu-last" onClick={onPlanInbox}>
            <span>Plan from the Inbox</span>
            <kbd>l</kbd>
          </button>
        )}
      </div>
    </>
  );
}
