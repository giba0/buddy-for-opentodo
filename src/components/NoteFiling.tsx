import { useState } from "react";
import { suggestionsForToken, type CaptureSuggestions } from "./captureSuggestions";
import type { NoteRow } from "./notesModel";
import { QuickToolbar, type ToolbarMenu } from "./QuickToolbar";
import { useDismiss } from "./useDismiss";

const all = (kind: "project" | "label", suggestions: CaptureSuggestions) => suggestionsForToken({ kind, start: 0, end: 0, query: "" }, suggestions, 100);

/** A note's project and labels, chosen and shown as in Quick Add. */
export function NoteFiling({ note, suggestions, onChange }: {
  note: Pick<NoteRow, "projectId" | "labels">;
  suggestions: CaptureSuggestions | null;
  onChange: (projectId: string | null, labels: string[]) => void;
}) {
  const [open, setOpen] = useState<ToolbarMenu | null>(null);
  const root = useDismiss<HTMLDivElement>(open !== null, () => setOpen(null));
  const projects = suggestions ? all("project", suggestions) : [];
  const labels = suggestions ? all("label", suggestions) : [];
  const project = projects.find((item) => item.id === note.projectId);
  const without = (id: string) => note.labels.filter((item) => item !== id);

  return (
    <div className="note-filing" ref={root}>
      <QuickToolbar
        only={["project", "label"]}
        open={open}
        disabled={suggestions === null}
        projects={[{ id: "", label: "No project", token: "", color: null }, ...projects]}
        labels={labels}
        isLabelSelected={(label) => note.labels.includes(label.id)}
        onOpen={setOpen}
        onProject={(chosen) => {
          setOpen(null);
          onChange(chosen.id || null, note.labels);
        }}
        onLabel={(label) => onChange(note.projectId, note.labels.includes(label.id) ? without(label.id) : [...note.labels, label.id])}
      />
      {note.projectId && (
        <span className="capture-chip" data-hue="slate">
          #{project?.label ?? "Another project"}
          <button type="button" aria-label="Remove the project" onClick={() => onChange(null, note.labels)}>×</button>
        </span>
      )}
      {note.labels.map((id) => {
        const name = labels.find((item) => item.id === id)?.label ?? "label";
        return (
          <span className="capture-chip" data-hue="cyan" key={id}>
            @{name}
            <button type="button" aria-label={`Remove label ${name}`} onClick={() => onChange(note.projectId, without(id))}>×</button>
          </span>
        );
      })}
    </div>
  );
}
