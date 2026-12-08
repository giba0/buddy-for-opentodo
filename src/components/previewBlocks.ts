import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { drawDiagram, drawMath } from "./richRender.ts";

/**
 * Tables, formula blocks, and Mermaid diagrams are drawn in place of their
 * Markdown. While writing, the one holding the cursor shows its text.
 */
export type Block = { type: "table" | "math" | "mermaid"; from: number; to: number; source: string };

export function blocks(state: EditorState): Block[] {
  const found: Block[] = [];
  const tree = ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state);
  const inCode = (position: number) => {
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(position, 1); node; node = node.parent) {
      if (node.name === "FencedCode" || node.name === "CodeBlock") return true;
    }
    return false;
  };
  // `$$` is not part of the Markdown grammar.
  for (let number = 1; number <= state.doc.lines; number++) {
    const first = state.doc.line(number);
    const open = first.text.trim();
    if (!open.startsWith("$$") || inCode(first.from)) continue;
    if (open.length > 4 && open.endsWith("$$")) {
      found.push({ type: "math", from: first.from, to: first.to, source: open.slice(2, -2) });
      continue;
    }
    if (open !== "$$") continue;
    for (let end = number + 1; end <= state.doc.lines; end++) {
      const last = state.doc.line(end);
      if (last.text.trim() !== "$$") continue;
      const source = state.sliceDoc(first.to, last.from).trim();
      if (source) found.push({ type: "math", from: first.from, to: last.to, source });
      number = end;
      break;
    }
  }
  const math = [...found];
  tree.iterate({
    enter: (node) => {
      if (node.name !== "Table" && node.name !== "FencedCode") return undefined;
      // One inside a quote or a list keeps its Markdown.
      if (node.node.parent?.name !== "Document") return false;
      const from = state.doc.lineAt(node.from).from;
      const to = state.doc.lineAt(node.to).to;
      if (math.some((block) => from <= block.to && to >= block.from)) return false;
      if (node.name === "Table") found.push({ type: "table", from, to, source: state.sliceDoc(from, to) });
      else {
        const info = node.node.getChild("CodeInfo");
        const text = node.node.getChild("CodeText");
        if (info && text && state.sliceDoc(info.from, info.to).trim() === "mermaid") {
          found.push({ type: "mermaid", from, to, source: state.sliceDoc(text.from, text.to) });
        }
      }
      return false;
    },
  });
  return found.sort((a, b) => a.from - b.from);
}

export type Piece = { text: string; style?: "strong" | "em" | "del" | "code" | "mark"; link?: string };

const INLINE = /\[([^\]]*)\]\(([^)\s]*)\)|(\*\*|~~|==|`)(.+?)\3|(?<![\p{L}\p{N}])_(.+?)_(?![\p{L}\p{N}])|\*([^*\s][^*]*)\*/gu;
const STYLES = { "**": "strong", "~~": "del", "==": "mark", "`": "code" } as const;
const unescape = (text: string) => text.replace(/\\([\\`*_{}[\]()#+\-.!~>|<$])/g, "$1");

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

class BlockWidget extends WidgetType {
  readonly type: Block["type"];
  readonly source: string;

  constructor(type: Block["type"], source: string) {
    super();
    this.type = type;
    this.source = source;
  }

  eq(other: BlockWidget) {
    return other.type === this.type && other.source === this.source;
  }

  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = `cm-preview-block cm-preview-${this.type}-block`;
    // A click while writing shows the text of the block.
    box.addEventListener("mousedown", (event) => {
      if (view.state.readOnly) return;
      event.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(box) } });
      view.focus();
    });
    if (this.type === "table") box.appendChild(table(this.source));
    else {
      const drawing = box.appendChild(document.createElement("div"));
      void (this.type === "math" ? drawMath(drawing, this.source, true) : drawDiagram(drawing, this.source))
        .then(() => view.requestMeasure());
    }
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
  const ranges: Range<Decoration>[] = blocks(state)
    .filter((block) => !writing || !state.selection.ranges.some((range) => range.from <= block.to && range.to >= block.from))
    .map((block) => Decoration.replace({ widget: new BlockWidget(block.type, block.source), block: true }).range(block.from, block.to));
  return Decoration.set(ranges);
}

const field = StateField.define<DecorationSet>({
  create: decorations,
  update: (current, transaction) =>
    transaction.docChanged || transaction.selection || transaction.effects.length || transaction.reconfigured
      || syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ? decorations(transaction.state) : current,
  provide: (own) => EditorView.decorations.from(own),
});

export const previewBlocks: Extension = [focused, EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing)), field];
