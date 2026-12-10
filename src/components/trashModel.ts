export type TrashItem = {
  kind: "task" | "note";
  id: string;
  title: string;
  /** Unix milliseconds. */
  deletedAt: number;
};

export type TrashBoard = { items: TrashItem[]; more: number };

export const trashKindName = (kind: TrashItem["kind"]) => (kind === "note" ? "Note" : "Task");

/** How long ago something was deleted, in words. */
export function trashAge(deletedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - deletedAt) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
