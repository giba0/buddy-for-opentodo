import { foldName, projectPath, suggestionsForToken, type CaptureProject, type CaptureSuggestions } from "./captureSuggestions.ts";

export type ListRef = { kind: "project" | "label"; id: string };

export type ListCounts = { projects: Record<string, number>; labels: Record<string, number> };

/** What "g /", "g ⇧P", and "g l" look through. */
export type Finding = "find" | "projects" | "labels";

export type SidebarChoices = {
  hidden: boolean;
  projectsOpen: boolean;
  labelsOpen: boolean;
  /** Projects whose sub-projects are folded away. */
  folded: string[];
  favouritesOpen: boolean;
  /** "project:<id>" and "label:<id>", in the order they were added. Kept on this computer only. */
  favourites: string[];
};

const KEY = "buddy.sidebar";
const FIRST: SidebarChoices = { hidden: false, projectsOpen: true, labelsOpen: false, folded: [], favouritesOpen: true, favourites: [] };

const texts = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 500) : []);

export function readSidebar(): SidebarChoices {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SidebarChoices>;
    const flag = (value: unknown, first: boolean) => (typeof value === "boolean" ? value : first);
    return {
      hidden: flag(saved.hidden, FIRST.hidden),
      projectsOpen: flag(saved.projectsOpen, FIRST.projectsOpen),
      labelsOpen: flag(saved.labelsOpen, FIRST.labelsOpen),
      folded: texts(saved.folded),
      favouritesOpen: flag(saved.favouritesOpen, FIRST.favouritesOpen),
      favourites: texts(saved.favourites),
    };
  } catch {
    return FIRST;
  }
}

export function writeSidebar(choices: SidebarChoices): void {
  localStorage.setItem(KEY, JSON.stringify(choices));
}

const favourite = (list: ListRef) => `${list.kind}:${list.id}`;

export const isFavourite = (choices: SidebarChoices, list: ListRef) => choices.favourites.includes(favourite(list));

export function toggleFavourite(choices: SidebarChoices, list: ListRef): SidebarChoices {
  const entry = favourite(list);
  const favourites = choices.favourites.includes(entry)
    ? choices.favourites.filter((other) => other !== entry)
    : [...choices.favourites, entry];
  return { ...choices, favourites };
}

export type TreeRow = {
  project: CaptureProject;
  depth: number;
  parent: boolean;
  folded: boolean;
  /** Open tasks; a folded project counts its sub-projects too. */
  count: number;
};

function childrenOf(projects: readonly CaptureProject[]): Map<string | null, CaptureProject[]> {
  const known = new Set(projects.map((project) => project.id));
  const children = new Map<string | null, CaptureProject[]>();
  for (const project of projects) {
    const parent = project.parentId && known.has(project.parentId) ? project.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), project]);
  }
  return children;
}

export function projectTree(projects: readonly CaptureProject[], counts: Record<string, number>, folded: ReadonlySet<string>): TreeRow[] {
  const children = childrenOf(projects);
  const rows: TreeRow[] = [];
  const total = (id: string): number => (counts[id] ?? 0) + (children.get(id) ?? []).reduce((sum, child) => sum + total(child.id), 0);
  const walk = (parent: string | null, depth: number) => {
    for (const project of children.get(parent) ?? []) {
      const under = (children.get(project.id) ?? []).length > 0;
      const closed = under && folded.has(project.id);
      rows.push({ project, depth, parent: under, folded: closed, count: closed ? total(project.id) : counts[project.id] ?? 0 });
      if (!closed) walk(project.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}

export function subProjects(projects: readonly CaptureProject[], id: string): CaptureProject[] {
  return childrenOf(projects).get(id) ?? [];
}

/** "Work › Design". */
export function pathText(projects: readonly CaptureProject[], id: string): string {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const project = byId.get(id);
  return project ? [...projectPath(project, byId), project].map((part) => part.name).join(" › ") : "";
}

export type Found = ListRef & { name: string; color: string | null };

export function findLists(suggestions: CaptureSuggestions, finding: Finding, text: string): Found[] {
  const query = foldName(text);
  const projects: Found[] = finding === "labels" ? [] : projectTree(suggestions.projects, {}, new Set())
    .map(({ project }) => ({ kind: "project" as const, id: project.id, name: pathText(suggestions.projects, project.id), color: project.color }));
  const labels: Found[] = finding === "projects" ? [] : suggestions.labels
    .map((label) => ({ kind: "label" as const, id: label.id, name: label.name, color: label.color }));
  return [...projects, ...labels].filter((found) => foldName(found.name).includes(query));
}

/** The favourites that exist here, in their order. One that is missing, such as another workspace's, stays stored. */
export function favouriteLists(suggestions: CaptureSuggestions, choices: SidebarChoices): Found[] {
  return choices.favourites.flatMap((entry) => {
    const [kind, id] = [entry.slice(0, entry.indexOf(":")), entry.slice(entry.indexOf(":") + 1)];
    if (kind !== "project" && kind !== "label") return [];
    const item = (kind === "project" ? suggestions.projects : suggestions.labels).find((other) => other.id === id);
    return item ? [{ kind, id, name: item.name, color: item.color }] : [];
  });
}

/** The words that file a Quick Add line into a list, as typing its name would. */
export function listToken(suggestions: CaptureSuggestions, list: ListRef): string | undefined {
  const entry = (list.kind === "project" ? suggestions.projects : suggestions.labels).find((item) => item.id === list.id);
  if (!entry) return undefined;
  const token = { kind: list.kind, start: 0, end: 0, query: entry.name };
  const alone = { projects: suggestions.projects, labels: suggestions.labels };
  const found = suggestionsForToken(token, alone, Number.MAX_SAFE_INTEGER).find((item) => item.id === list.id);
  if (found) return found.token;
  return list.kind === "label" ? `@${entry.name.trim().replace(/\s+/g, "-")}` : `#${entry.name.replace(/\s+/g, "")}`;
}
