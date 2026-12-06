export type CaptureProject = {
  id: string;
  name: string;
  parentId: string | null;
  color: string | null;
  /** Null for the default workspace. */
  workspaceId?: string | null;
};

export type CaptureLabel = {
  id: string;
  name: string;
  color: string | null;
  workspaceId?: string | null;
};

export type CaptureSuggestions = {
  projects: CaptureProject[];
  labels: CaptureLabel[];
};

export type CaptureToken = {
  kind: "project" | "label";
  start: number;
  end: number;
  query: string;
};

export type CaptureSuggestion = {
  id: string;
  label: string;
  token: string;
  secondary?: string;
  color: string | null;
};

const MAX_SUGGESTIONS = 8;

export function foldName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}

export function captureTokenAtCaret(value: string, caret: number): CaptureToken | null {
  if (caret < 1 || caret > value.length) return null;

  let start = caret;
  while (start > 0 && !/\s/.test(value[start - 1]!)) start -= 1;

  const symbol = value[start];
  if (symbol !== "#" && symbol !== "@") return null;
  if ((value.slice(0, start).match(/"/g)?.length ?? 0) % 2 === 1) return null;

  let end = caret;
  while (end < value.length && !/\s/.test(value[end]!)) end += 1;

  return {
    kind: symbol === "#" ? "project" : "label",
    start,
    end,
    query: value.slice(start + 1, caret),
  };
}

export function projectPath(project: CaptureProject, projectsById: Map<string, CaptureProject>): CaptureProject[] {
  const ancestors: CaptureProject[] = [];
  const seen = new Set([project.id]);
  let parentId = project.parentId;

  while (parentId) {
    const parent = projectsById.get(parentId);
    if (!parent || seen.has(parent.id)) break;
    ancestors.unshift(parent);
    seen.add(parent.id);
    parentId = parent.parentId;
  }

  return ancestors;
}

function projectDepth(project: CaptureProject, projectsById: Map<string, CaptureProject>): number {
  return projectPath(project, projectsById).length;
}

function matchProjectToken(token: string, projects: readonly CaptureProject[]): CaptureProject | null {
  if (!token.startsWith("#") || token.length < 2) return null;
  const live = projects;
  const byId = new Map(live.map((project) => [project.id, project]));
  if (token.includes("/")) {
    const parts = token.slice(1).split("/").map(foldName);
    if (parts.length < 2 || parts.some((part) => !part)) return null;
    const matching = live.filter((project) => {
      let current: CaptureProject | undefined = project;
      for (let index = parts.length - 1; index >= 0; index -= 1) {
        if (!current || foldName(current.name) !== parts[index]) return false;
        current = index > 0 && current.parentId ? byId.get(current.parentId) : current;
      }
      return true;
    });
    matching.sort((left, right) =>
      projectDepth(left, byId) - projectDepth(right, byId) || left.id.localeCompare(right.id));
    return matching[0] ?? null;
  }

  const query = foldName(token.slice(1));
  const exact = live.filter((project) => foldName(project.name) === query);
  if (exact.length > 0) {
    exact.sort((left, right) =>
      projectDepth(left, byId) - projectDepth(right, byId) || left.id.localeCompare(right.id));
    return exact[0] ?? null;
  }
  const prefixes = live.filter((project) => foldName(project.name).startsWith(query));
  return prefixes.length === 1 ? prefixes[0]! : null;
}

function projectToken(project: CaptureProject, projects: readonly CaptureProject[]): string {
  const isDuplicate = projects.some((other) =>
    other.id !== project.id && foldName(other.name) === foldName(project.name));
  const plainToken = `#${project.name.replace(/\s+/g, "")}`;
  if (!isDuplicate && matchProjectToken(plainToken, projects)?.id === project.id) return plainToken;

  const byId = new Map(projects.map((candidate) => [candidate.id, candidate]));
  const path = [...projectPath(project, byId), project]
    .map((part) => part.name.replace(/\s+/g, ""));
  return `#${path.join("/")}`;
}

function rank(name: string, ancestors: readonly string[], query: string): number {
  if (!query) return 2;
  const folded = foldName(name);
  if (folded === query) return 0;
  if (folded.startsWith(query)) return 1;
  if (name.split(/[\s_-]+/).some((word) => foldName(word).startsWith(query))) return 2;
  if (ancestors.some((ancestor) => foldName(ancestor).startsWith(query))) return 3;
  return -1;
}

export function suggestionsForToken(
  token: CaptureToken,
  suggestions: CaptureSuggestions,
  limit = MAX_SUGGESTIONS,
): CaptureSuggestion[] {
  const query = foldName(token.query.split("/").at(-1)?.trim() ?? "");

  if (token.kind === "label") {
    return suggestions.labels
      .map((label) => ({
        label,
        rank: rank(label.name, [], query),
      }))
      .filter((entry) => entry.rank >= 0)
      .sort((left, right) => left.rank - right.rank || left.label.name.localeCompare(right.label.name))
      .slice(0, limit)
      .map(({ label }) => ({
        id: label.id,
        label: label.name,
        token: `@${label.name.trim().replace(/\s+/g, "-")}`,
        color: label.color,
      }));
  }

  const byId = new Map(suggestions.projects.map((project) => [project.id, project]));
  return suggestions.projects
    .map((project) => {
      const path = projectPath(project, byId);
      return {
        project,
        path,
        rank: rank(project.name, path.map((ancestor) => ancestor.name), query),
      };
    })
    .filter((entry) => entry.rank >= 0)
    .sort((left, right) =>
      left.rank - right.rank
      || left.path.length - right.path.length
      || left.project.name.localeCompare(right.project.name)
      || left.project.id.localeCompare(right.project.id))
    .slice(0, limit)
    .map(({ project, path }) => ({
      id: project.id,
      label: project.name,
      token: projectToken(project, suggestions.projects),
      secondary: path.map((ancestor) => ancestor.name).join(" › ") || undefined,
      color: project.color,
    }));
}
