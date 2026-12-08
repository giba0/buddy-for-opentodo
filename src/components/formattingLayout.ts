import type { CommandId } from "./markdownCommands";

/** The bar's order, by kind. */
export const GROUPS: CommandId[][] = [
  ["h1", "h2", "h3"],
  ["bold", "italic", "strike", "highlight", "code"],
  ["bullet", "number", "check"],
  ["quote", "callout", "codeblock", "table", "divider"],
  ["link", "footnote", "date"],
];

/** The most used first: the last ones are the first to go under More. */
const KEEP: CommandId[] = [
  "bold", "italic", "h2", "bullet", "check", "link", "table", "highlight", "strike", "number",
  "quote", "h1", "codeblock", "code", "callout", "h3", "divider", "date", "footnote",
];

const BUTTON = 28;
const GAP = 1;
const SEPARATOR = 11;
/** The bar's own padding and border. */
const EDGES = 8;

function widthOf(shown: Set<CommandId>): number {
  const groups = GROUPS.map((group) => group.filter((id) => shown.has(id)).length).filter(Boolean);
  const buttons = groups.reduce((total, count) => total + count * BUTTON + (count - 1) * GAP, 0);
  const more = shown.size < KEEP.length ? SEPARATOR + BUTTON : 0;
  return EDGES + buttons + Math.max(0, groups.length - 1) * SEPARATOR + more;
}

/** The choices that fit in a bar of this width. */
export function fitting(width: number): Set<CommandId> {
  const all = new Set(KEEP);
  if (widthOf(all) <= width) return all;
  const shown = new Set<CommandId>();
  for (const id of KEEP) {
    shown.add(id);
    if (widthOf(shown) > width) {
      shown.delete(id);
      break;
    }
  }
  return shown;
}
