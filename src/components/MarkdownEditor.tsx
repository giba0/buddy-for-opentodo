import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, LanguageSupport, syntaxHighlighting } from "@codemirror/language";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import { livePreview } from "./livePreview";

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

type MarkdownEditorProps = {
  value: string;
  readOnly: boolean;
  onChange: (value: string) => void;
  onSave: (openAfterSave: boolean) => void;
};

export default function MarkdownEditor({ value, readOnly, onChange, onSave }: MarkdownEditorProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const callbacks = useRef({ onChange, onSave });
  callbacks.current = { onChange, onSave };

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
          ])),
          history(),
          keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
          // The language alone leaves out the HTML, CSS and JavaScript grammars that markdown() bundles.
          new LanguageSupport(markdownLanguage),
          syntaxHighlighting(highlightStyle),
          livePreview,
          EditorView.lineWrapping,
          placeholder("Write in Markdown…"),
          EditorView.contentAttributes.of({ "aria-label": "Note body", spellcheck: "true" }),
          editable.current.of(EditorState.readOnly.of(readOnly)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    view.focus();
    const refocus = () => requestAnimationFrame(() => view.focus());
    window.addEventListener("opentodo-desktop-activate-capture", refocus);
    return () => {
      window.removeEventListener("opentodo-desktop-activate-capture", refocus);
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: editable.current.reconfigure(EditorState.readOnly.of(readOnly)) });
  }, [readOnly]);

  return <div className="note-editor" ref={parentRef} />;
}
