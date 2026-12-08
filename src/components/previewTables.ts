import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

/**
 * Pipe tables are drawn in place of their Markdown. While writing, the one
 * holding the cursor shows its text.
 */
export function tables(state: EditorState): { from: number; to: number; source: string }[] {
  const found: { from: number; to: number; source: string }[] = [];
  (ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state)).iterate({
    enter: (node) => {
      if (node.name !== "Table") return undefined;
      // One inside a quote or a list keeps its Markdown.
      if (node.node.parent?.name !== "Document") return false;
      const from = state.doc.lineAt(node.from).from;
      const to = state.doc.lineAt(node.to).to;
      found.push({ from, to, source: state.sliceDoc(from, to) });
      return false;
    },
  });
  return found;
}

export type Piece = { text: string; style?: "strong" | "em" | "del" | "code" | "mark"; link?: string };

const INLINE = /\[([^\]]*)\]\(([^)\s]*)\)|(\*\*|~~|==|`)(.+?)\3|(?<![\p{L}\p{N}])_(.+?)_(?![\p{L}\p{N}])|\*([^*\s][^*]*)\*/gu;
const STYLES = { "**": "strong", "~~": "del", "==": "mark", "`": "code" } as const;
const unescape = (text: string) => text.replace(/\\([\\`*_{}[\]()#+\-.!~>|<])/g, "$1");

/** A cell's text with its simple formatting, as data and never as markup. */
export function cellPieces(cell: string): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (const found of cell.matchAll(INLINE)) {
    if (found.index > at) pieces.push({ text: unescape(cell.slice(at, found.index)) });
    if (found[2] !== undefined) pieces.push({ text: unescape(found[1]!), link: found[2] });
    else if (found[3]) pieces.push({ text: found[4]!, style: STYLES[found[3] as keyof typeof STYLES] });
    else pieces.push({ text: unescape(found[5] ?? found[6]!), style: "em" });
    at = found.index + found[0].length;
  }
  if (at < cell.length) pieces.push({ text: unescape(cell.slice(at)) });
  return pieces;
}

/** The cells of each row of a pipe table, the header first, without its rule. */
export function tableRows(markdown: string): string[][] {
  const split = (line: string) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
  return markdown.split("\n").filter((line, index) => line.trim() && index !== 1).map(split);
}

function table(source: string): HTMLTableElement {
  const [head = [], ...body] = tableRows(source);
  const element = document.createElement("table");
  element.className = "cm-preview-table";
  const row = (cells: string[], tag: "th" | "td", into: HTMLElement) => {
    const line = into.appendChild(document.createElement("tr"));
    for (let index = 0; index < head.length; index++) {
      const cell = line.appendChild(document.createElement(tag));
      for (const piece of cellPieces(cells[index] ?? "")) {
        const part = cell.appendChild(document.createElement(piece.style ?? "span"));
        part.textContent = piece.text;
        if (piece.link) {
          part.className = "cm-preview-link";
          part.dataset.link = piece.link;
        }
      }
    }
  };
  row(head, "th", element.appendChild(document.createElement("thead")));
  const rows = element.appendChild(document.createElement("tbody"));
  for (const cells of body) row(cells, "td", rows);
  return element;
}

class TableWidget extends WidgetType {
  readonly source: string;

  constructor(source: string) {
    super();
    this.source = source;
  }

  eq(other: TableWidget) {
    return other.source === this.source;
  }

  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "cm-preview-table-block";
    // A click while writing shows the text of the table.
    box.addEventListener("mousedown", (event) => {
      if (view.state.readOnly) return;
      event.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(box) } });
      view.focus();
    });
    box.appendChild(table(this.source));
    return box;
  }

  ignoreEvent() {
    return false;
  }
}

const setFocus = StateEffect.define<boolean>();
const focused = StateField.define<boolean>({
  create: () => false,
  update: (value, transaction) => transaction.effects.reduce((now, effect) => (effect.is(setFocus) ? effect.value : now), value),
});

function decorations(state: EditorState): DecorationSet {
  const writing = !state.readOnly && state.field(focused);
  const ranges: Range<Decoration>[] = tables(state)
    .filter((found) => !writing || !state.selection.ranges.some((range) => range.from <= found.to && range.to >= found.from))
    .map((found) => Decoration.replace({ widget: new TableWidget(found.source), block: true }).range(found.from, found.to));
  return Decoration.set(ranges);
}

const field = StateField.define<DecorationSet>({
  create: decorations,
  update: (current, transaction) =>
    transaction.docChanged || transaction.selection || transaction.effects.length || transaction.reconfigured
      || syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ? decorations(transaction.state) : current,
  provide: (own) => EditorView.decorations.from(own),
});

export const previewTables: Extension = [focused, EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing)), field];
