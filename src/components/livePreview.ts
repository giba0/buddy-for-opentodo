import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/**
 * Live preview over Markdown source: markup is hidden or drawn until the cursor
 * reaches it. The document itself is never rewritten.
 */
export type PreviewMark =
  | { type: "hide" | "bullet" | "rule"; from: number; to: number }
  | { type: "task"; from: number; to: number; checked: boolean }
  | { type: "image"; from: number; to: number; id: string }
  | { type: "quote"; from: number; to: number };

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
      } else if (node.name === "Link") {
        const url = node.node.getChild("URL");
        const linkMarks = node.node.getChildren("LinkMark");
        if (url && linkMarks.length >= 2 && !touches(node.from, node.to)) {
          marks.push({ type: "hide", from: linkMarks[0]!.from, to: linkMarks[0]!.to });
          marks.push({ type: "hide", from: linkMarks[1]!.from, to: node.to });
          return false;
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
  return marks;
}

class BulletWidget extends WidgetType {
  toDOM() {
    const bullet = document.createElement("span");
    bullet.className = "cm-preview-bullet";
    bullet.textContent = "•";
    return bullet;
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

  constructor(url: string) {
    super();
    this.url = url;
  }

  eq(other: ImageWidget) {
    return other.url === this.url;
  }

  toDOM(view: EditorView) {
    const image = document.createElement("img");
    image.className = "cm-preview-image";
    image.alt = "";
    image.addEventListener("load", () => view.requestMeasure());
    image.src = this.url;
    return image;
  }
}

function decorations(view: EditorView, resolveImage: ImageResolver): DecorationSet {
  const ranges: Range<Decoration>[] = view.visibleRanges.flatMap(({ from, to }) =>
    previewMarks(view.state, from, to, view.hasFocus).flatMap((mark) => {
      if (mark.type === "quote") return [Decoration.line({ class: "cm-preview-quote" }).range(mark.from)];
      if (mark.type === "image") {
        const url = resolveImage(mark.id);
        return url ? [Decoration.replace({ widget: new ImageWidget(url) }).range(mark.from, mark.to)] : [];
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
        || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = decorations(update.view, resolveImage);
      }
    }
  }, { decorations: (plugin) => plugin.decorations });
}
