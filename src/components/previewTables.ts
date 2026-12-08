import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

/** The text of a cell without its Markdown. */
function cellText(cell: string): string {
  return cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|~~|==|`)(.+?)\1/g, "$2")
    .replace(/(^|\W)_(.+?)_(?=\W|$)/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|<])/g, "$1")
    .trim();
}

/** The cells of each row of a pipe table, the header first, without its rule. */
export function tableRows(markdown: string): string[][] {
  const split = (line: string) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map(cellText);
  return markdown.split("\n").filter((line, index) => line.trim() && index !== 1).map(split);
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

  toDOM() {
    const [head = [], ...body] = tableRows(this.source);
    const table = document.createElement("table");
    table.className = "cm-preview-table";
    const row = (cells: string[], tag: "th" | "td", into: HTMLElement) => {
      const line = into.appendChild(document.createElement("tr"));
      // Cells are text, never markup.
      for (let index = 0; index < head.length; index++) line.appendChild(document.createElement(tag)).textContent = cells[index] ?? "";
    };
    row(head, "th", table.appendChild(document.createElement("thead")));
    const rows = table.appendChild(document.createElement("tbody"));
    for (const cells of body) row(cells, "td", rows);
    return table;
  }
}

function tables(state: EditorState): DecorationSet {
  if (!state.readOnly) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  (ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state)).iterate({
    enter: (node) => {
      // A table inside a quote or a list keeps its Markdown.
      if (node.name !== "Table" || node.node.parent?.name !== "Document") return undefined;
      const from = state.doc.lineAt(node.from).from;
      const to = state.doc.lineAt(node.to).to;
      ranges.push(Decoration.replace({ widget: new TableWidget(state.sliceDoc(from, to)), block: true }).range(from, to));
      return false;
    },
  });
  return Decoration.set(ranges);
}

/** Draws pipe tables in text that is only read. */
export const previewTables = StateField.define<DecorationSet>({
  create: tables,
  update: (current, transaction) =>
    transaction.docChanged || syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ? tables(transaction.state) : current,
  provide: (field) => EditorView.decorations.from(field),
});
