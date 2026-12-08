import { Choice } from "./Choice";
import type { NoteRow } from "./notesModel";

export type Named = { id: string; name: string; color?: string | null };

/** A note's project and labels, changed in place. */
export function NoteFiling({ note, projects, labels, onChange }: {
  note: NoteRow;
  projects: readonly Named[];
  labels: readonly Named[];
  onChange: (projectId: string | null, labels: string[]) => void;
}) {
  const options: [string, string][] = [["", "No project"], ...projects.map((project): [string, string] => [project.id, project.name])];
  if (note.projectId && !projects.some((project) => project.id === note.projectId)) options.push([note.projectId, "Another project"]);
  const free = labels.filter((label) => !note.labels.includes(label.id));
  return (
    <div className="note-filing">
      <span id="note-project-label" hidden>Project of this note</span>
      <Choice labelledBy="note-project-label" value={note.projectId ?? ""} options={options} onChange={(id) => onChange(id || null, note.labels)} />
      {note.labels.map((id) => {
        const label = labels.find((item) => item.id === id);
        return (
          <span className="note-label" key={id}>
            <i style={{ background: label?.color ?? undefined }} aria-hidden="true" />
            {label?.name ?? "Label"}
            <button type="button" aria-label={`Remove label ${label?.name ?? ""}`} onClick={() => onChange(note.projectId, note.labels.filter((item) => item !== id))}>×</button>
          </span>
        );
      })}
      {free.length > 0 && (
        <div className="note-add-label">
          <span id="note-label-add" hidden>Add a label to this note</span>
          <Choice labelledBy="note-label-add" value="" options={[["", "+ Label"], ...free.map((label): [string, string] => [label.id, label.name])]} onChange={(id) => { if (id) onChange(note.projectId, [...note.labels, id]); }} />
        </div>
      )}
    </div>
  );
}
