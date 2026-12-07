import { useEffect, useRef, type KeyboardEvent } from "react";

export type SectionChoice = { id: string | null; name: string };

/** Where to file a task, chosen with the arrows and Enter, or a click. */
export function SectionPicker({ title, choices, current, onChoose, onClose }: {
  title: string;
  choices: readonly SectionChoice[];
  current: string | null;
  onChoose: (id: string | null) => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => list.current?.querySelector<HTMLButtonElement>("[aria-current]")?.focus(), []);

  const onKeyDown = (event: KeyboardEvent) => {
    const down = event.key === "ArrowDown" || event.key === "j";
    if (!down && event.key !== "ArrowUp" && event.key !== "k") return;
    event.preventDefault();
    const buttons = [...(list.current?.querySelectorAll("button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[Math.max(0, Math.min(at + (down ? 1 : -1), buttons.length - 1))]?.focus();
  };

  return (
    <div className="planner-modal" role="dialog" aria-modal="true" aria-label="Move to a section" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="capture-card list-form">
        <h2>Move to a section</h2>
        <p>{title}</p>
        <div className="section-choices" ref={list} onKeyDown={onKeyDown}>
          {choices.map((choice) => (
            <button type="button" key={choice.id ?? "none"} className="side-row" aria-current={choice.id === current ? "true" : undefined} onClick={() => onChoose(choice.id)}>
              <span>{choice.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
