import { useState } from "react";
import { suggestionsForToken, type CaptureSuggestion, type CaptureSuggestions } from "./captureSuggestions";
import { Choices } from "./QuickToolbar";
import { useDismiss } from "./useDismiss";

/** Above the list: which notes to see, and a new one. */
export function NoteListTools({ filter, filters, suggestions, onFilter, onNew }: {
  filter: string;
  /** `all`, `p:` and a project, or `l:` and a label: only those with notes. */
  filters: [string, string][];
  suggestions: CaptureSuggestions | null;
  onFilter: (filter: string) => void;
  onNew: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const known = new Map<string, CaptureSuggestion>(suggestions ? (["project", "label"] as const).flatMap((kind) =>
    suggestionsForToken({ kind, start: 0, end: 0, query: "" }, suggestions, 100).map((item) => [`${kind[0]}:${item.id}`, item] as [string, CaptureSuggestion])) : []);
  const items = filters.map(([id, name]) => ({ id, label: known.get(id)?.label ?? name, secondary: known.get(id)?.secondary, color: known.get(id)?.color ?? null, token: "" }));

  return (
    <div className="note-tools">
      <div className="note-filter" ref={root}>
        <button type="button" className="note-filter-button" aria-haspopup="true" aria-expanded={open} aria-label="Notes shown" onClick={() => setOpen(!open)}>
          <span>{filters.find(([id]) => id === filter)?.[1]}</span>
          <span aria-hidden="true">▾</span>
        </button>
        {open && (
          <div className="toolbar-popover">
            <Choices items={items} empty="No notes yet." selected={(item) => item.id === filter} onChoose={(item) => { setOpen(false); onFilter(item.id); }} />
          </div>
        )}
      </div>
      <button type="button" className="note-new" onClick={onNew}>New note</button>
    </div>
  );
}
