import { useEffect, useRef, useState } from "react";

/** A note's title, edited in place. Enter or leaving the field keeps it. */
export function NoteTitle({ value, onCommit }: { value: string; onCommit: (title: string) => void }) {
  const [title, setTitle] = useState(value);
  const reverted = useRef(false);
  useEffect(() => setTitle(value), [value]);
  return (
    <input
      className="note-title"
      aria-label="Title"
      placeholder="Untitled"
      maxLength={500}
      value={title}
      onChange={(event) => setTitle(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
        else if (event.key === "Escape") {
          // Escape takes the old title back, and stays on the page.
          event.preventDefault();
          reverted.current = true;
          setTitle(value);
          event.currentTarget.blur();
        }
      }}
      onBlur={() => {
        const next = title.trim();
        if (!reverted.current && next && next !== value) onCommit(next);
        else setTitle(value);
        reverted.current = false;
      }}
    />
  );
}
