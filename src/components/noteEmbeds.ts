import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { cellPieces } from "./previewTables";

/**
 * A link to a note can show as a card under its line. The card is written as
 * `![title](?note=id)`, which OpenTodo's web app reads as an ordinary link.
 */
export type NoteLink = { from: number; to: number; id: string; card: boolean };

export type EmbeddedNote = { title: string; text: string };
export type NoteReader = (id: string) => Promise<EmbeddedNote>;

export function noteLinks(state: EditorState): NoteLink[] {
  const found: NoteLink[] = [];
  (ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state)).iterate({
    enter: (node) => {
      if (node.name !== "Link" && node.name !== "Image") return undefined;
      const url = node.node.getChild("URL");
      const target = url && /^\?note=([A-Za-z0-9_-]+)$/.exec(state.sliceDoc(url.from, url.to));
      if (target) found.push({ from: node.from, to: node.to, id: target[1]!, card: node.name === "Image" });
      return false;
    },
  });
  return found;
}

const SHORT_LINES = 6;

/** The note's lines with their simple formatting, as text and never as markup. */
function body(text: string, into: HTMLElement, limit: number): boolean {
  const lines = text.split("\n").filter((line) => line.trim() && !/^\s*```/.test(line));
  for (const line of lines.slice(0, limit)) {
    const row = into.appendChild(document.createElement("p"));
    const heading = /^#{1,6} +/.exec(line);
    if (heading) row.className = "cm-card-heading";
    const shown = line
      .slice(heading?.[0].length ?? 0)
      .replace(/^(\s*)[-*+] \[[ ]\] /, "$1☐ ")
      .replace(/^(\s*)[-*+] \[[xX]\] /, "$1☑ ")
      .replace(/^(\s*)[-*+] /, "$1• ")
      .replace(/!\[[^\]]*\]\(attachment:[^)]*\)/g, "[picture]")
      .replace(/!(?=\[[^\]]*\]\(\?note=)/g, "");
    for (const piece of cellPieces(shown)) {
      const part = row.appendChild(document.createElement(piece.style ?? "span"));
      part.textContent = piece.text;
    }
  }
  return lines.length > limit;
}

class Card extends WidgetType {
  readonly id: string;
  readonly read: NoteReader;

  constructor(id: string, read: NoteReader) {
    super();
    this.id = id;
    this.read = read;
  }

  eq(other: Card) {
    return other.id === this.id;
  }

  toDOM(view: EditorView) {
    const card = document.createElement("div");
    card.className = "cm-note-card";
    card.textContent = "Loading the note…";
    void this.read(this.id).then((note) => {
      card.textContent = "";
      // The click on a link is handled by the editor.
      const title = card.appendChild(document.createElement("strong"));
      title.className = "cm-preview-link";
      title.dataset.link = `?note=${this.id}`;
      title.textContent = note.title || "Untitled";
      const text = card.appendChild(document.createElement("div"));
      let all = false;
      const more = document.createElement("button");
      const draw = () => {
        text.textContent = "";
        const longer = body(note.text, text, all ? Number.MAX_SAFE_INTEGER : SHORT_LINES);
        more.textContent = all ? "Show less" : "Show all";
        if (longer || all) card.appendChild(more);
        view.requestMeasure();
      };
      more.type = "button";
      more.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        all = !all;
        draw();
      });
      draw();
    }).catch(() => {
      card.textContent = "This note could not be read.";
    });
    return card;
  }

  ignoreEvent(event: Event) {
    return !(event.type === "click" && (event.target as HTMLElement).classList.contains("cm-preview-link"));
  }
}

class Toggle extends WidgetType {
  readonly card: boolean;

  constructor(card: boolean) {
    super();
    this.card = card;
  }

  eq(other: Toggle) {
    return other.card === this.card;
  }

  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-embed-toggle";
    button.title = this.card ? "Show as link" : "Show as card";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(this.card));
    const svg = button.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "path")).setAttribute("d", "M3 4.500h14v11H3zM6 8h8M6 11.500h5");
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
      // The `!` before the link is what makes it a card.
      const at = view.posAtDOM(button);
      const link = noteLinks(view.state).find((item) => item.to === at);
      if (!link) return;
      view.dispatch({ changes: link.card ? { from: link.from, to: link.from + 1 } : { from: link.from, insert: "!" } });
    });
    return button;
  }

  ignoreEvent() {
    return true;
  }
}

export function noteEmbeds(reader: NoteReader): Extension {
  // Each note is read once while this editor lives.
  const read = new Map<string, Promise<EmbeddedNote>>();
  const once: NoteReader = (id) => {
    let note = read.get(id);
    if (!note) read.set(id, note = reader(id));
    return note;
  };
  const draw = (state: EditorState): DecorationSet => {
    const marks: Range<Decoration>[] = [];
    const shown = new Set<string>();
    for (const link of noteLinks(state)) {
      if (!state.readOnly) marks.push(Decoration.widget({ widget: new Toggle(link.card), side: 1 }).range(link.to));
      const line = state.doc.lineAt(link.to);
      if (link.card && !shown.has(`${line.number}:${link.id}`)) {
        shown.add(`${line.number}:${link.id}`);
        // Where it is only read, a card alone on its line stands for the link.
        const alone = state.readOnly && line.text.trim() === state.sliceDoc(link.from, link.to);
        const widget = new Card(link.id, once);
        marks.push(alone ? Decoration.replace({ widget, block: true }).range(line.from, line.to) : Decoration.widget({ widget, block: true, side: 2 }).range(line.to));
      }
    }
    return Decoration.set(marks, true);
  };
  return StateField.define<DecorationSet>({
    create: draw,
    update: (set, transaction) => (transaction.docChanged || transaction.startState.readOnly !== transaction.state.readOnly || syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ? draw(transaction.state) : set),
    provide: (field) => EditorView.decorations.from(field),
  });
}
