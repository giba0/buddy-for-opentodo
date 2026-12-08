import type { CaptureSuggestions } from "./captureSuggestions";
import { NoteFiling } from "./NoteFiling";

/** A note not created yet. The key makes a retry create only one. */
export type FreshNote = { title: string; projectId: string | null; labels: string[]; key: string };

/**
 * A blank note: the title has the cursor, with the project and labels under it.
 * It is created by Enter, or by leaving it with a title.
 */
export function NewNoteDraft({ draft, suggestions, elsewhere, onChange, onCreate, onDiscard }: {
  draft: FreshNote;
  suggestions: CaptureSuggestions | null;
  /** Whether a note without a project would land in another workspace. */
  elsewhere: boolean;
  onChange: (draft: FreshNote) => void;
  onCreate: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      className="note-fresh"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (draft.title.trim()) onCreate();
        else onDiscard();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        onDiscard();
      }}
    >
      <input
        className="note-title"
        autoFocus
        aria-label="Title of the new note"
        placeholder="Title"
        maxLength={500}
        value={draft.title}
        onChange={(event) => onChange({ ...draft, title: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && draft.title.trim()) onCreate();
        }}
      />
      {/* The cursor stays in the title while choosing. */}
      <div className="notes-meta" onMouseDown={(event) => event.preventDefault()}>
        <NoteFiling note={draft} suggestions={suggestions} onChange={(projectId, chosen) => onChange({ ...draft, projectId, labels: chosen })} />
      </div>
      {elsewhere && !draft.projectId && <p className="search-hint">Without a project, it goes to your default workspace.</p>}
      <p className="note-fresh-body" tabIndex={-1}>Press Enter to start writing.</p>
    </div>
  );
}
