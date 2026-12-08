import { syntaxTree } from "@codemirror/language";
import { StateEffect, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { drawMath } from "./richRender.ts";

/**
 * Live preview over Markdown source: markup is hidden or drawn until the cursor
 * reaches it. The document itself is never rewritten.
 */
export type PreviewMark =
  | { type: "hide" | "bullet" | "rule"; from: number; to: number }
  | { type: "task"; from: number; to: number; checked: boolean }
  | { type: "image"; from: number; to: number; id: string }
  | { type: "quote"; from: number; to: number }
  | { type: "link"; from: number; to: number }
  | { type: "math"; from: number; to: number; source: string }
  | { type: "highlight"; from: number; to: number }
  | { type: "footnote"; from: number; to: number; label: string; definition: boolean }
  | { type: "callout"; from: number; to: number; kind: CalloutKind; first: boolean }
  | { type: "calloutTitle"; from: number; to: number; kind: CalloutKind };

const CALLOUTS = { note: "Note", info: "Info", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" } as const;
export type CalloutKind = keyof typeof CALLOUTS;
// The web writes the bracket escaped once the note is edited there.
const CALLOUT = /^( {0,3}> ?)(\\?\[!([A-Za-z]+)\])/;
const HIGHLIGHT = /==(?!\s)([^=\n](?:[^\n]*?[^\s=])?)==/g;
const FOOTNOTE = /\[\^([^\]\s[]+)\](:?)/g;
// As Pandoc reads it, so that prices such as "$5 and $10" stay text.
const MATH = /(?<![\\$])\$(?![\s$])((?:\\.|[^$`\\\n])+?)(?<![\s\\])\$(?![\d$])/g;

/** Asks for another drawing, for a picture that has arrived. */
export const redraw = StateEffect.define<null>();

/** The address of the link at a position, written out or behind its text. */
export function linkAt(state: EditorState, position: number): string | null {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(position, 1); node; node = node.parent) {
    const url = node.name === "URL" ? node : node.name === "Link" || node.name === "Autolink" ? node.getChild("URL") : null;
    if (url) return state.sliceDoc(url.from, url.to);
  }
  return null;
}

const INLINE_MARKS: Record<string, string> = {
  EmphasisMark: "",
  StrikethroughMark: "Strikethrough",
  CodeMark: "InlineCode",
};

export function previewMarks(state: EditorState, from = 0, to = state.doc.length, focused = true): PreviewMark[] {
  const marks: PreviewMark[] = [];
  // Without an editing position (read-only or unfocused), nothing needs to be revealed.
  const touches = (start: number, end: number) =>
    focused && !state.readOnly && state.selection.ranges.some((range) => range.from <= end && range.to >= start);
  const lineTouched = (position: number) => {
    const line = state.doc.lineAt(position);
    return touches(line.from, line.to);
  };
  const withSpace = (end: number) => state.sliceDoc(end, end + 1) === " " ? end + 1 : end;

  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      const parent = node.node.parent;
      if (node.name === "HeaderMark" && parent?.name.startsWith("ATXHeading")) {
        if (!lineTouched(node.from)) marks.push({ type: "hide", from: node.from, to: withSpace(node.to) });
      } else if (node.name in INLINE_MARKS && parent) {
        const container = INLINE_MARKS[node.name];
        if ((!container || parent.name === container) && !touches(parent.from, parent.to)) {
          marks.push({ type: "hide", from: node.from, to: node.to });
        }
      } else if (node.name === "Image") {
        const url = node.node.getChild("URL");
        const target = url ? state.sliceDoc(url.from, url.to) : "";
        if (target.startsWith("attachment:") && !lineTouched(node.from)) {
          marks.push({ type: "image", from: node.from, to: node.to, id: target.slice("attachment:".length) });
          return false;
        }
      } else if (state.readOnly && node.name === "URL" && parent?.name !== "Link" && parent?.name !== "Image") {
        marks.push({ type: "link", from: node.from, to: node.to });
      } else if (node.name === "Link") {
        const url = node.node.getChild("URL");
        const linkMarks = node.node.getChildren("LinkMark");
        if (url && linkMarks.length >= 2 && !touches(node.from, node.to)) {
          marks.push({ type: "hide", from: linkMarks[0]!.from, to: linkMarks[0]!.to });
          marks.push({ type: "hide", from: linkMarks[1]!.from, to: node.to });
          if (state.readOnly && linkMarks[1]!.from > linkMarks[0]!.to) marks.push({ type: "link", from: linkMarks[0]!.to, to: linkMarks[1]!.from });
          return false;
        }
      } else if (node.name === "Blockquote") {
        const first = state.doc.lineAt(node.from);
        const found = CALLOUT.exec(first.text);
        const kind = found?.[3]!.toLowerCase();
        if (found && kind && Object.hasOwn(CALLOUTS, kind)) {
          const last = state.doc.lineAt(node.to).number;
          for (let number = first.number; number <= last; number++) {
            const line = state.doc.line(number);
            marks.push({ type: "callout", from: line.from, to: line.from, kind: kind as CalloutKind, first: number === first.number });
          }
          if (!touches(first.from, first.to)) {
            const start = first.from + found[1]!.length;
            marks.push({ type: "calloutTitle", from: start, to: start + found[2]!.length, kind: kind as CalloutKind });
          }
        }
      } else if (node.name === "HorizontalRule") {
        if (!lineTouched(node.from)) marks.push({ type: "rule", from: node.from, to: node.to });
      } else if (node.name === "QuoteMark") {
        const line = state.doc.lineAt(node.from);
        marks.push({ type: "quote", from: line.from, to: line.from });
        if (!lineTouched(node.from)) marks.push({ type: "hide", from: node.from, to: withSpace(node.to) });
      } else if (node.name === "ListMark" && parent?.parent?.name === "BulletList") {
        if (!lineTouched(node.from)) {
          const task = parent.getChild("Task");
          marks.push(task
            ? { type: "hide", from: node.from, to: withSpace(node.to) }
            : { type: "bullet", from: node.from, to: node.to });
        }
      } else if (node.name === "TaskMarker") {
        if (!lineTouched(node.from)) {
          marks.push({ type: "task", from: node.from, to: node.to, checked: /x/i.test(state.sliceDoc(node.from, node.to)) });
        }
      }
      return undefined;
    },
  });
  // Highlight and footnotes are not part of the Markdown grammar.
  const written = (position: number) => {
    for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(position, 1); node; node = node.parent) {
      if (/^(InlineCode|FencedCode|CodeBlock|URL)$/.test(node.name)) return false;
    }
    return true;
  };
  for (let at = from; at <= to;) {
    const line = state.doc.lineAt(at);
    for (const found of line.text.matchAll(HIGHLIGHT)) {
      const start = line.from + found.index;
      const end = start + found[0].length;
      if (!written(start)) continue;
      marks.push({ type: "highlight", from: start + 2, to: end - 2 });
      if (!touches(start, end)) marks.push({ type: "hide", from: start, to: start + 2 }, { type: "hide", from: end - 2, to: end });
    }
    for (const found of line.text.matchAll(MATH)) {
      const start = line.from + found.index;
      const end = start + found[0].length;
      if (written(start) && !touches(start, end)) marks.push({ type: "math", from: start, to: end, source: found[1]! });
    }
    for (const found of line.text.matchAll(FOOTNOTE)) {
      const start = line.from + found.index;
      const definition = found[2] === ":" && found.index === 0;
      const end = start + found[0].length - (definition ? 0 : found[2]!.length);
      if (written(start) && !touches(start, end)) marks.push({ type: "footnote", from: start, to: end, label: found[1]!, definition });
    }
    at = line.to + 1;
  }
  return marks;
}

class MathWidget extends WidgetType {
  readonly source: string;

  constructor(source: string) {
    super();
    this.source = source;
  }

  eq(other: MathWidget) {
    return other.source === this.source;
  }

  toDOM(view: EditorView) {
    const math = document.createElement("span");
    math.className = "cm-preview-math";
    void drawMath(math, this.source, false).then(() => view.requestMeasure());
    return math;
  }
}

class BulletWidget extends WidgetType {
  toDOM() {
    const bullet = document.createElement("span");
    bullet.className = "cm-preview-bullet";
    bullet.textContent = "•";
    return bullet;
  }
}

class FootnoteWidget extends WidgetType {
  readonly label: string;
  readonly definition: boolean;

  constructor(label: string, definition: boolean) {
    super();
    this.label = label;
    this.definition = definition;
  }

  eq(other: FootnoteWidget) {
    return other.label === this.label && other.definition === this.definition;
  }

  toDOM() {
    const mark = document.createElement(this.definition ? "span" : "sup");
    mark.className = "cm-preview-footnote";
    mark.textContent = this.definition ? `${this.label}.` : this.label;
    return mark;
  }
}

class CalloutTitle extends WidgetType {
  readonly kind: CalloutKind;

  constructor(kind: CalloutKind) {
    super();
    this.kind = kind;
  }

  eq(other: CalloutTitle) {
    return other.kind === this.kind;
  }

  toDOM() {
    const title = document.createElement("strong");
    title.className = "cm-callout-title";
    title.textContent = CALLOUTS[this.kind];
    return title;
  }
}

class RuleWidget extends WidgetType {
  toDOM() {
    const rule = document.createElement("span");
    rule.className = "cm-preview-rule";
    return rule;
  }
}

class TaskWidget extends WidgetType {
  readonly checked: boolean;

  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }

  eq(other: TaskWidget) {
    return other.checked === this.checked;
  }

  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-preview-task";
    box.checked = this.checked;
    box.setAttribute("aria-label", "Toggle checklist item");
    box.addEventListener("mousedown", (event) => {
      event.preventDefault();
      if (view.state.readOnly) return;
      const from = view.posAtDOM(box);
      view.dispatch({ changes: { from: from + 1, to: from + 2, insert: this.checked ? " " : "x" } });
    });
    return box;
  }

  ignoreEvent() {
    return true;
  }
}

/** Looks up a local address for a picture that is still waiting to be uploaded. */
export type ImageResolver = (id: string) => string | undefined;

class ImageWidget extends WidgetType {
  readonly url: string;
  readonly id: string;

  constructor(url: string, id: string) {
    super();
    this.url = url;
    this.id = id;
  }

  eq(other: ImageWidget) {
    return other.url === this.url;
  }

  toDOM(view: EditorView) {
    const image = document.createElement("img");
    image.className = "cm-preview-image";
    image.dataset.attachment = this.id;
    image.alt = "";
    image.addEventListener("load", () => view.requestMeasure());
    image.src = this.url;
    return image;
  }
}

function decorations(view: EditorView, resolveImage: ImageResolver): DecorationSet {
  const ranges: Range<Decoration>[] = view.visibleRanges.flatMap(({ from, to }) =>
    previewMarks(view.state, from, to, view.hasFocus).flatMap((mark) => {
      if (mark.type === "link") return [Decoration.mark({ class: "cm-preview-link" }).range(mark.from, mark.to)];
      if (mark.type === "highlight") return mark.to > mark.from ? [Decoration.mark({ class: "cm-preview-highlight" }).range(mark.from, mark.to)] : [];
      if (mark.type === "math") return [Decoration.replace({ widget: new MathWidget(mark.source) }).range(mark.from, mark.to)];
      if (mark.type === "footnote") return [Decoration.replace({ widget: new FootnoteWidget(mark.label, mark.definition) }).range(mark.from, mark.to)];
      if (mark.type === "callout") return [Decoration.line({ class: `cm-callout cm-callout-${mark.kind}${mark.first ? " cm-callout-first" : ""}` }).range(mark.from)];
      if (mark.type === "calloutTitle") return [Decoration.replace({ widget: new CalloutTitle(mark.kind) }).range(mark.from, mark.to)];
      if (mark.type === "quote") return [Decoration.line({ class: "cm-preview-quote" }).range(mark.from)];
      if (mark.type === "image") {
        const url = resolveImage(mark.id);
        return url ? [Decoration.replace({ widget: new ImageWidget(url, mark.id) }).range(mark.from, mark.to)] : [];
      }
      const widget = mark.type === "bullet" ? new BulletWidget()
        : mark.type === "rule" ? new RuleWidget()
        : mark.type === "task" ? new TaskWidget(mark.checked)
        : undefined;
      return [Decoration.replace({ widget }).range(mark.from, mark.to)];
    }));
  return Decoration.set(ranges, true);
}

export function livePreview(resolveImage: ImageResolver): Extension {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = decorations(view, resolveImage);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged
        || syntaxTree(update.startState) !== syntaxTree(update.state)
        || update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(redraw)))) {
        this.decorations = decorations(update.view, resolveImage);
      }
    }
  }, { decorations: (plugin) => plugin.decorations });
}
