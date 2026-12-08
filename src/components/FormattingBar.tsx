import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ICONS } from "./commandIcons";
import { fitting, GROUPS } from "./formattingLayout";
import { COMMANDS, type CommandId } from "./markdownCommands";

function Glyph({ name }: { name: keyof typeof ICONS }) {
  const icon = ICONS[name];
  return "text" in icon ? <b aria-hidden="true">{icon.text}</b> : <svg viewBox="0 0 20 20" aria-hidden="true"><path d={icon.path} /></svg>;
}

const nameOf = (id: CommandId) => COMMANDS.find((command) => command.id === id)!.name;

/** Formatting in one line: as many choices as fit, the rest under More. */
export function FormattingBar({ onChoose }: { onChoose: (id: CommandId) => void }) {
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState(0);
  const slot = useRef<HTMLDivElement>(null);
  const shown = fitting(width);
  const hidden = COMMANDS.filter((command) => !shown.has(command.id));

  useLayoutEffect(() => {
    const element = slot.current!;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!slot.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener("mousedown", outside);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  const choose = (id: CommandId) => {
    setOpen(false);
    onChoose(id);
  };

  return (
    // The editor keeps its focus and selection.
    <div className="notes-formatting" ref={slot} onMouseDown={(event) => event.preventDefault()}>
      <div className="formatting-bar" role="toolbar" aria-label="Formatting">
        {GROUPS.map((group) => group.filter((id) => shown.has(id))).filter((group) => group.length > 0).map((group) => (
          <div className="formatting-group" key={group[0]}>
            {group.map((id) => (
              <button type="button" key={id} title={nameOf(id)} aria-label={nameOf(id)} onClick={() => choose(id)}><Glyph name={id} /></button>
            ))}
          </div>
        ))}
        {hidden.length > 0 && (
          <div className="formatting-group">
            <button type="button" className="formatting-more" title="More formatting" aria-label="More formatting" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
              <Glyph name="more" />
            </button>
          </div>
        )}
      </div>
      {open && hidden.length > 0 && (
        <div className="formatting-menu" role="menu">
          {hidden.map((command) => (
            <button type="button" role="menuitem" key={command.id} onClick={() => choose(command.id)}>
              <span className="command-tile"><Glyph name={command.id} /></span>
              <span>{command.name}</span>
              <kbd>{command.hint}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
