/** How a note opens on this computer: as last used, or always the same way. */
export type NoteView = "last" | "edit" | "split" | "preview";

const KEY = "buddy.noteDefaultView";

export function readNoteView(): NoteView {
  const stored = localStorage.getItem(KEY);
  return stored === "edit" || stored === "split" || stored === "preview" ? stored : "last";
}

export function writeNoteView(view: NoteView): void {
  localStorage.setItem(KEY, view);
}
