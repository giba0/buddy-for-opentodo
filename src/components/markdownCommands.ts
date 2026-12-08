import { syntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";

/** What the formatting bar and the `/` menu can write. The note stays plain Markdown. */
export const COMMANDS = [
  { id: "check", name: "Checklist", hint: "- [ ]" },
  { id: "bullet", name: "Bulleted list", hint: "-" },
  { id: "number", name: "Numbered list", hint: "1." },
  { id: "h1", name: "Heading 1", hint: "#" },
  { id: "h2", name: "Heading 2", hint: "##" },
  { id: "h3", name: "Heading 3", hint: "###" },
  { id: "table", name: "Table", hint: "| |" },
  { id: "quote", name: "Quote", hint: ">" },
  { id: "callout", name: "Callout", hint: "[!note]" },
  { id: "codeblock", name: "Code block", hint: "```" },
  { id: "divider", name: "Divider", hint: "---" },
  { id: "link", name: "Link", hint: "[]()" },
  { id: "bold", name: "Bold", hint: "**" },
  { id: "italic", name: "Italic", hint: "_" },
  { id: "strike", name: "Strikethrough", hint: "~~" },
  { id: "highlight", name: "Highlight", hint: "==" },
  { id: "code", name: "Inline code", hint: "`" },
  { id: "footnote", name: "Footnote", hint: "[^1]" },
  { id: "date", name: "Today's date", hint: "" },
] as const;

export type CommandId = (typeof COMMANDS)[number]["id"];

/** Today on this computer, as the date choice writes it. */
export function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

const WRAPS: Partial<Record<CommandId, string>> = { bold: "**", italic: "_", strike: "~~", highlight: "==", code: "`" };
const PREFIXES: Partial<Record<CommandId, string>> = { h1: "# ", h2: "## ", h3: "### ", bullet: "- ", number: "1. ", check: "- [ ] ", quote: "> " };
const ANY_PREFIX = /^(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+\. |> )/;

/** `|` marks what to leave selected, from the first to the second. */
const BLOCKS: Partial<Record<CommandId, string>> = {
  callout: "> [!note]\n> ||",
  table: "| |Column| | Column |\n| --- | --- |\n|  |  |",
  codeblock: "```\n||\n```",
  divider: "---\n||",
};

function block(state: EditorState, template: string, from: number, to: number): TransactionSpec {
  // The table's own pipes are kept: only the pair around the word to select is a mark.
  const marks = template.startsWith("| |") ? [2, template.indexOf("|", 3)] : [template.indexOf("|"), -1];
  if (marks[1] === -1) marks[1] = template.indexOf("|", marks[0]! + 1);
  const [start, end] = marks as [number, number];
  const body = template.slice(0, start) + template.slice(start + 1, end) + template.slice(end + 1);
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(to);
  const before = first.text.slice(0, from - first.from).trim() ? "\n\n" : first.number > 1 && state.doc.line(first.number - 1).text.trim() ? "\n" : "";
  const after = last.text.slice(to - last.from).trim() ? "\n\n" : "\n";
  const at = from + before.length;
  return {
    changes: { from, to, insert: before + body + after },
    selection: EditorSelection.single(at + start, at + end - 1),
  };
}

function wrap(state: EditorState, mark: string, from: number, to: number): TransactionSpec {
  const size = mark.length;
  if (from >= size && state.sliceDoc(from - size, from) === mark && state.sliceDoc(to, to + size) === mark) {
    return { changes: [{ from: from - size, to: from }, { from: to, to: to + size }], selection: EditorSelection.single(from - size, to - size) };
  }
  return { changes: [{ from, insert: mark }, { from: to, insert: mark }], selection: EditorSelection.single(from + size, to + size) };
}

function prefix(state: EditorState, mark: string, from: number, to: number): TransactionSpec {
  const lines = [];
  for (let number = state.doc.lineAt(from).number; number <= state.doc.lineAt(to).number; number++) lines.push(state.doc.line(number));
  const numbered = mark === "1. ";
  const has = (text: string) => (numbered ? /^\d+\. /.test(text) : text.match(ANY_PREFIX)?.[0] === mark);
  const off = lines.every((line) => has(line.text));
  const changes = state.changes(lines.map((line, index) => ({
    from: line.from,
    to: line.from + (line.text.match(ANY_PREFIX)?.[0].length ?? 0),
    insert: off ? "" : numbered ? `${index + 1}. ` : mark,
  })));
  // The cursor stays after the mark just written.
  return { changes, selection: state.selection.map(changes, 1) };
}

/** Where the table or code block holding a position ends, if it is in one. */
function enclosing(state: EditorState, position: number): { name: string; to: number } | null {
  for (const side of [-1, 1] as const) {
    for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(position, side); node; node = node.parent) {
      if (node.name === "Table" || node.name === "FencedCode") return { name: node.name, to: state.doc.lineAt(node.to).to };
    }
  }
  return null;
}

export function formatting(state: EditorState, id: CommandId, day: string, from = state.selection.main.from, to = state.selection.main.to): TransactionSpec {
  const wrapped = WRAPS[id];
  if (wrapped) return wrap(state, wrapped, from, to);
  const inside = enclosing(state, from);
  const mark = PREFIXES[id];
  // A mark at the start of a row would break the table.
  if (mark) return inside?.name === "Table" ? {} : prefix(state, mark, from, to);
  const template = BLOCKS[id];
  // A block goes after the table or code block, never in the middle of it.
  if (template) return inside ? block(state, template, inside.to, inside.to) : block(state, template, from, to);
  const selected = state.sliceDoc(from, to);
  if (id === "link") {
    const text = selected || "link";
    const url = from + text.length + 3;
    return { changes: { from, to, insert: `[${text}](https://)` }, selection: EditorSelection.single(url, url + 8) };
  }
  if (id === "footnote") {
    const used = [...state.doc.toString().matchAll(/\[\^(\d+)\]/g)].map((found) => Number(found[1]));
    const number = Math.max(0, ...used) + 1;
    const here = `[^${number}]`;
    const note = `${state.doc.toString().endsWith("\n") ? "\n" : "\n\n"}[^${number}]: `;
    return {
      changes: [{ from: to, insert: here }, { from: state.doc.length, insert: note }],
      selection: EditorSelection.single(state.doc.length + here.length + note.length),
    };
  }
  return { changes: { from, to, insert: day }, selection: EditorSelection.single(from + day.length) };
}
