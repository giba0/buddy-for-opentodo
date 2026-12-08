import { useState } from "react";
import { useDismiss } from "./useDismiss";

/** What can be done with the whole note. */
export function NoteMenu({ attachments, onToTask, onDelete }: {
  /** Files stay with the note, so a note holding some is asked about first. */
  attachments: number;
  onToTask: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  /** The action waiting for a second press. */
  const [asking, setAsking] = useState<"task" | "delete" | null>(null);
  const close = () => {
    setOpen(false);
    setAsking(null);
  };
  const root = useDismiss<HTMLDivElement>(open, close);
  return (
    <div className="note-menu" ref={root}>
      <button type="button" className="capture-icon-button" aria-label="Note actions" title="Note actions" aria-haspopup="true" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.500 10h.01M10 10h.01M15.500 10h.01" /></svg>
      </button>
      {open && (
        <div className="toolbar-popover">
          <button type="button" className="toolbar-item note-menu-two" onClick={() => (attachments > 0 && asking !== "task" ? setAsking("task") : (close(), onToTask()))}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM7 10l2 2 4-4" /></svg>
            <span>
              {asking === "task" ? "Turn into task anyway" : "Turn into task"}
              <small>{asking === "task" ? "Its attachments stay with the note, so the task will not show them." : "The note goes to the Trash; Undo brings it back"}</small>
            </span>
          </button>
          <button type="button" className="toolbar-item note-menu-delete" onClick={() => (asking !== "delete" ? setAsking("delete") : (close(), onDelete()))}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6M8.500 9v4M11.500 9v4" /></svg>
            <span>
              {asking === "delete" ? "Delete this note?" : "Delete"}
              {asking === "delete" && <small>Press again to move it to the Trash.</small>}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
