import { useEffect, useRef, useState } from "react";
import { ICONS } from "./commandIcons";
import { COMMANDS, type CommandId } from "./markdownCommands";

/** The choices kept in the bar, in groups; the rest are under More. */
const BAR: CommandId[][] = [["bold", "italic", "strike", "highlight"], ["h2", "bullet", "check"], ["link", "table"]];

function Glyph({ name }: { name: keyof typeof ICONS }) {
  const icon = ICONS[name];
  return "text" in icon ? <b aria-hidden="true">{icon.text}</b> : <svg viewBox="0 0 20 20" aria-hidden="true"><path d={icon.path} /></svg>;
}

/** Formatting in one line, within reach of the mouse. */
export function FormattingBar({ onChoose }: { onChoose: (id: CommandId) => void }) {
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const inBar = new Set(BAR.flat());

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!bar.current?.contains(event.target as Node)) setOpen(false);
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
    <div className="notes-formatting" ref={bar} role="toolbar" aria-label="Formatting" onMouseDown={(event) => event.preventDefault()}>
      {BAR.map((group) => (
        <div key={group[0]}>
          {group.map((id) => {
            const name = COMMANDS.find((command) => command.id === id)!.name;
            return <button type="button" key={id} title={name} aria-label={name} onClick={() => choose(id)}><Glyph name={id} /></button>;
          })}
        </div>
      ))}
      <button type="button" className="formatting-more" title="More formatting" aria-label="More formatting" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Glyph name="more" />
      </button>
      {open && (
        <div className="formatting-menu" role="menu">
          {COMMANDS.filter((command) => !inBar.has(command.id)).map((command) => (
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
