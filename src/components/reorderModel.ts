/** A task of a list, as far as ordering goes. */
export type Ordered = { id: string; depth?: number };

/** The two tasks a moved task goes between: either may be missing at an end of the list. */
export type Slot = { previous: string | null; next: string | null };

export type Step = "up" | "down" | "top" | "bottom";

/**
 * The tasks that share a place with `id`: same depth, under the same parent. A subtask is ordered among
 * its siblings, and a task with subtasks moves with them, so only these are neighbours.
 */
export function siblings(rows: Ordered[], id: string): string[] {
  const at = rows.findIndex((row) => row.id === id);
  if (at < 0) return [];
  const depth = rows[at].depth ?? 0;
  let from = at;
  while (from > 0 && (rows[from - 1].depth ?? 0) >= depth) from -= 1;
  let to = at;
  while (to < rows.length - 1 && (rows[to + 1].depth ?? 0) >= depth) to += 1;
  return rows.slice(from, to + 1).filter((row) => (row.depth ?? 0) === depth).map((row) => row.id);
}

/** Where `id` goes once placed at `index` among the others, or null when that is where it already is. */
function slotAt(order: string[], id: string, index: number): Slot | null {
  const others = order.filter((item) => item !== id);
  const at = Math.max(0, Math.min(index, others.length));
  const moved = [...others.slice(0, at), id, ...others.slice(at)];
  if (moved.every((item, place) => item === order[place])) return null;
  return { previous: others[at - 1] ?? null, next: others[at] ?? null };
}

/** The slot for a keyboard move of one place, or to the top or bottom of its siblings. */
export function slotForStep(rows: Ordered[], id: string, step: Step): Slot | null {
  const order = siblings(rows, id);
  const now = order.indexOf(id);
  if (now < 0) return null;
  const target = { up: now - 1, down: now + 1, top: 0, bottom: order.length - 1 }[step];
  return slotAt(order, id, target);
}

/** The slot for dropping `id` just before or after another task of the list, or null for a drop that moves nothing. */
export function slotNear(rows: Ordered[], id: string, target: string, after: boolean): Slot | null {
  if (id === target) return null;
  const order = siblings(rows, id);
  const others = order.filter((item) => item !== id);
  const place = others.indexOf(target);
  if (place < 0 || order.indexOf(id) < 0) return null;
  return slotAt(order, id, place + (after ? 1 : 0));
}

/** Tasks in OpenTodo's manual order: by position, ties by title. Those with no position keep their place at the end. */
export function manualOrder<T extends { position?: number; title: string }>(rows: readonly T[]): T[] {
  const at = (row: T) => row.position ?? Number.POSITIVE_INFINITY;
  return [...rows].sort((a, b) => (at(a) === at(b) ? a.title.localeCompare(b.title) : at(a) < at(b) ? -1 : 1));
}
