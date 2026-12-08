import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, LanguageSupport, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef, type MutableRefObject } from "react";
import { linkAt, livePreview, redraw, type ImageResolver } from "./livePreview";

const highlightStyle = HighlightStyle.define([
  { tag: tags.heading1, fontSize: "1.35em", fontWeight: "700" },
  { tag: tags.heading2, fontSize: "1.2em", fontWeight: "700" },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: "700" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.monospace, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: ".92em" },
  { tag: [tags.link, tags.url], color: "var(--accent)" },
  { tag: tags.quote, color: "var(--muted)" },
  { tag: [tags.processingInstruction, tags.contentSeparator], color: "var(--faint)" },
]);

export type MarkdownEditorHandle = {
  focus: () => void;
  /** Places a block, such as a picture, on its own line at the cursor. */
  insertLine: (text: string) => void;
  /** Deletes every occurrence of a block previously inserted. */
  removeText: (text: string) => void;
};

type MarkdownEditorProps = {
  handle: MutableRefObject<MarkdownEditorHandle | null>;
  resolveImage: ImageResolver;
  value: string;
  readOnly: boolean;
  onChange: (value: string) => void;
  onSave: (openAfterSave: boolean) => void;
  label?: string;
  /** Called for Backspace in an empty editor. */
  onEmptyBackspace?: () => void;
  autoFocus?: boolean;
  /** Called for a link clicked in text that is only read. */
  onOpenLink?: (link: string) => void;
  /** Changes when `resolveImage` knows more pictures. */
  pictures?: number;
};

export default function MarkdownEditor({ handle, resolveImage, value, readOnly, onChange, onSave, label = "Note body", onEmptyBackspace, autoFocus = true, onOpenLink, pictures = 0 }: MarkdownEditorProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const callbacks = useRef({ onChange, onSave, resolveImage, onEmptyBackspace, onOpenLink });
  callbacks.current = { onChange, onSave, resolveImage, onEmptyBackspace, onOpenLink };

  // The editor owns the text after it mounts; the parent only mirrors it.
  useEffect(() => {
    const save = (openAfterSave: boolean) => () => {
      callbacks.current.onSave(openAfterSave);
      return true;
    };
    const view = new EditorView({
      parent: parentRef.current!,
      state: EditorState.create({
        doc: value,
        selection: { anchor: value.length },
        extensions: [
          Prec.highest(keymap.of([
            { key: "Mod-Enter", run: save(false) },
            { key: "Mod-Shift-Enter", run: save(true) },
            {
              key: "Backspace",
              run: (editor) => {
                if (editor.state.doc.length > 0 || !callbacks.current.onEmptyBackspace) return false;
                callbacks.current.onEmptyBackspace();
                return true;
              },
            },
          ])),
          history(),
          keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
          // The language alone leaves out the HTML, CSS and JavaScript grammars that markdown() bundles.
          new LanguageSupport(markdownLanguage),
          syntaxHighlighting(highlightStyle),
          livePreview((id) => callbacks.current.resolveImage(id)),
          EditorView.domEventHandlers({
            click: (event, editor) => {
              const shown = (event.target as HTMLElement).closest(".cm-preview-link");
              const link = shown && linkAt(editor.state, editor.posAtDOM(shown));
              if (!link) return false;
              callbacks.current.onOpenLink?.(link);
              return true;
            },
          }),
          EditorView.lineWrapping,
          placeholder("Write in Markdown…"),
          EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "true" }),
          editable.current.of(EditorState.readOnly.of(readOnly)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    handle.current = {
      focus: () => view.focus(),
      insertLine: (text) => {
        const { from, to } = view.state.selection.main;
        const before = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n" ? "\n" : "";
        const insert = `${before}${text}\n`;
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
        view.focus();
      },
      removeText: (text) => {
        const document = view.state.doc.toString();
        const changes = [];
        for (let at = document.indexOf(text); at >= 0; at = document.indexOf(text, at + text.length)) {
          const end = at + text.length;
          changes.push({ from: at, to: document[end] === "\n" ? end + 1 : end });
        }
        view.dispatch({ changes });
      },
    };
    if (autoFocus) view.focus();
    const refocus = () => {
      if (autoFocus) requestAnimationFrame(() => view.focus());
    };
    window.addEventListener("buddy-for-opentodo-activate-capture", refocus);
    return () => {
      window.removeEventListener("buddy-for-opentodo-activate-capture", refocus);
      viewRef.current = null;
      handle.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: editable.current.reconfigure(EditorState.readOnly.of(readOnly)) });
  }, [readOnly]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: redraw.of(null) });
  }, [pictures]);

  return <div className="note-editor" ref={parentRef} />;
}
