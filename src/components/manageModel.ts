import { foldName, type CaptureSuggestions } from "./captureSuggestions.ts";

export const LIST_COLORS = [
  { name: "Slate", hex: "#64748b" },
  { name: "Red", hex: "#dc2626" },
  { name: "Orange", hex: "#ea580c" },
  { name: "Amber", hex: "#d97706" },
  { name: "Green", hex: "#16a34a" },
  { name: "Teal", hex: "#0d9488" },
  { name: "Blue", hex: "#2563eb" },
  { name: "Violet", hex: "#7c3aed" },
  { name: "Pink", hex: "#db2777" },
] as const;

export type ListForm = {
  title: string;
  /** What is being edited; none while creating. */
  id?: string;
  name: string;
  /** None for a section, which has no colour here. */
  color: string | null;
  note?: string;
  archivable?: boolean;
  /** Names it may not take. */
  taken: string[];
  change: (name: string, color: string | undefined) => Record<string, unknown>;
};

export function formProblem(form: Pick<ListForm, "taken">, name: string): string {
  const wanted = foldName(name.trim());
  if (!wanted) return "Enter a name.";
  return form.taken.some((other) => foldName(other) === wanted) ? "That name is already in use." : "";
}

const others = (items: readonly { id: string; name: string }[], id?: string) => items.filter((item) => item.id !== id).map((item) => item.name);

/** `elsewhere` is true when the workspace shown is not the default one. */
export function newProject(elsewhere: boolean): ListForm {
  return {
    title: "New project",
    name: "",
    color: LIST_COLORS[0].hex,
    note: elsewhere ? "OpenTodo creates it in your default workspace." : undefined,
    taken: [],
    change: (name, color) => ({ action: "createProject", name, color }),
  };
}

export function newLabel(suggestions: CaptureSuggestions, workspace: string | undefined): ListForm {
  return {
    title: "New label",
    name: "",
    color: LIST_COLORS[0].hex,
    taken: others(suggestions.labels),
    change: (name, color) => ({ action: "createLabel", name, color, workspace }),
  };
}

export function editList(suggestions: CaptureSuggestions, kind: "project" | "label", id: string): ListForm | null {
  const items = kind === "project" ? suggestions.projects : suggestions.labels;
  const item = items.find((entry) => entry.id === id);
  if (!item) return null;
  return {
    title: kind === "project" ? "Edit project" : "Edit label",
    id,
    name: item.name,
    color: item.color ?? "",
    archivable: kind === "project",
    // Projects may share a name; labels may not.
    taken: kind === "label" ? others(items, id) : [],
    change: (name, color) => ({ action: kind === "project" ? "editProject" : "editLabel", id, name, color }),
  };
}

export function newSection(projectId: string): ListForm {
  return { title: "New section", name: "", color: null, taken: [], change: (name) => ({ action: "createSection", projectId, name }) };
}

export function renameSection(id: string, name: string): ListForm {
  return { title: "Rename section", id, name, color: null, taken: [], change: (next) => ({ action: "renameSection", id, name: next }) };
}
