import { useState, type FormEvent } from "react";
import { Choice } from "./Choice";
import type { Named } from "./NoteFiling";

/** Above the list: which notes to see, and a new one. */
export function NoteListTools({ filter, filters, projects, startIn, elsewhere, onFilter, onCreate }: {
  filter: string;
  filters: [string, string][];
  projects: readonly Named[];
  /** The project a new note starts in: the one being filtered. */
  startIn: string | null;
  /** Whether a note without a project would land in another workspace. */
  elsewhere: boolean;
  onFilter: (filter: string) => void;
  /** Resolves to whether the note was created. */
  onCreate: (title: string, projectId: string | null, key: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<{ title: string; projectId: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !draft.title.trim() || busy) return;
    setBusy(true);
    // The same key if tried again, so that one note is made.
    if (await onCreate(draft.title.trim(), draft.projectId || null, draft.key)) setDraft(null);
    setBusy(false);
  };

  return (
    <div className="note-tools">
      <div>
        <span id="note-filter-label" hidden>Notes shown</span>
        <Choice labelledBy="note-filter-label" value={filter} options={filters} onChange={onFilter} />
        <button type="button" className="note-new" aria-expanded={draft !== null} onClick={() => setDraft(draft ? null : { title: "", projectId: startIn ?? "", key: crypto.randomUUID() })}>New note</button>
      </div>
      {draft && (
        <form onSubmit={create}>
          <input
            autoFocus
            aria-label="Title of the new note"
            placeholder="Title"
            maxLength={500}
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              // Escape leaves the new note, not the page.
              event.preventDefault();
              setDraft(null);
            }}
          />
          <span id="note-new-project" hidden>Project of the new note</span>
          <Choice labelledBy="note-new-project" value={draft.projectId} options={[["", "No project"], ...projects.map((project): [string, string] => [project.id, project.name])]} onChange={(projectId) => setDraft({ ...draft, projectId })} />
          {elsewhere && !draft.projectId && <p>Without a project, it goes to your default workspace.</p>}
          <button type="submit" disabled={busy || !draft.title.trim()}>Create</button>
        </form>
      )}
    </div>
  );
}
