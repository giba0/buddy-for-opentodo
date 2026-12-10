import { refocus as retakeFocus } from "./refocus";
import { completionStatus } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, LanguageSupport, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";
import { linkAt, livePreview, redraw, type ImageResolver } from "./livePreview";
import { formatting, today, type CommandId } from "./markdownCommands";
import { previewTables } from "./previewTables";
import { noteEmbeds, type NoteReader } from "./noteEmbeds";
import { slashMenu, type LinkFinder, type SlashAction } from "./slashMenu";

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

/** Marks text taken from `value`, which is not something the user wrote. */
const fromValue = Annotation.define<boolean>();

export type MarkdownEditorHandle = {
  focus: () => void;
  /** Puts the cursor after the last character and focuses the text. */
  focusEnd: () => void;
  /** Writes the Markdown of a formatting choice at the selection. */
  format: (id: CommandId) => void;
  /** Places a block, such as a picture, on its own line at the cursor. */
  insertLine: (text: string) => void;
  /** Deletes every occurrence of a block previously inserted. */
  removeText: (text: string) => void;
  /** Scrolls to the last line, where a day's note gets what is added. */
  scrollToEnd: () => void;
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
  /** With autoFocus, starts with the cursor after the last character. */
  cursorAtEnd?: boolean;
  /** Called for a link clicked in text that is only read. */
  onOpenLink?: (link: string) => void;
  /** Changes when `resolveImage` knows more pictures. */
  pictures?: number;
  /** Shows the Markdown as written, without the live preview. */
  source?: boolean;
  /** Takes a new `value` after mounting. */
  follow?: boolean;
  onEscape?: () => void;
  onBlur?: () => void;
  /** Called for a stored picture clicked in text that is only read. */
  onOpenPicture?: (id: string) => void;
  /** Keys for bold, italic, and links, as on the web. */
  shortcuts?: boolean;
  /** Added to the `/` menu. */
  actions?: SlashAction[];
  /** Offers links after `[[`. */
  links?: LinkFinder;
  /** Reads a note shown as a card; without it, cards stay links. */
  readNote?: NoteReader;
};

export default function MarkdownEditor({ handle, resolveImage, value, readOnly, onChange, onSave, label = "Note body", onEmptyBackspace, autoFocus = true, cursorAtEnd = false, onOpenLink, pictures = 0, source = false, follow = false, onEscape, onBlur, onOpenPicture, shortcuts = false, actions = [], links, readNote }: MarkdownEditorProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const callbacks = useRef({ onChange, onSave, resolveImage, onEmptyBackspace, onOpenLink, onEscape, onBlur, onOpenPicture, actions, links, readNote });
  callbacks.current = { onChange, onSave, resolveImage, onEmptyBackspace, onOpenLink, onEscape, onBlur, onOpenPicture, actions, links, readNote };

  // The editor owns the text after it mounts; the parent only mirrors it.
  useEffect(() => {
    const save = (openAfterSave: boolean) => () => {
      callbacks.current.onSave(openAfterSave);
      return true;
    };
    const format = (id: CommandId) => (editor: EditorView) => {
      if (editor.state.readOnly) return false;
      editor.dispatch(formatting(editor.state, id, today()));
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
            { key: "Mod-s", run: save(false) },
            {
              key: "Escape",
              run: (editor) => {
                // Escape first closes the `/` menu.
                if (!callbacks.current.onEscape || completionStatus(editor.state)) return false;
                editor.contentDOM.blur();
                callbacks.current.onEscape();
                return true;
              },
            },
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
          shortcuts ? Prec.high(keymap.of([{ key: "Mod-b", run: format("bold") }, { key: "Mod-i", run: format("italic") }, { key: "Mod-k", run: format("link") }])) : [],
          slashMenu(() => callbacks.current.actions, () => callbacks.current.links),
          history(),
          keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
          // The language alone leaves out the HTML, CSS and JavaScript grammars that markdown() bundles.
          new LanguageSupport(markdownLanguage),
          syntaxHighlighting(highlightStyle),
          source ? [] : [livePreview((id) => callbacks.current.resolveImage(id)), previewTables, readNote ? noteEmbeds((id) => callbacks.current.readNote!(id)) : []],
          EditorView.domEventHandlers({
            blur: () => {
              callbacks.current.onBlur?.();
              return false;
            },
            click: (event, editor) => {
              const picture = (event.target as HTMLElement).dataset.attachment;
              if (picture && editor.state.readOnly) {
                callbacks.current.onOpenPicture?.(picture);
                return true;
              }
              const shown = (event.target as HTMLElement).closest<HTMLElement>(".cm-preview-link");
              // A link in a drawn table carries its own address.
              const link = shown && (shown.dataset.link ?? linkAt(editor.state, editor.posAtDOM(shown)));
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
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(fromValue))) callbacks.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    handle.current = {
      focus: () => view.focus(),
      focusEnd: () => {
        view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
        view.focus();
      },
      format: (id) => {
        format(id)(view);
        view.focus();
      },
      insertLine: (text) => {
        const { from, to } = view.state.selection.main;
        const before = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n" ? "\n" : "";
        const insert = `${before}${text}\n`;
        view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
        view.focus();
      },
      scrollToEnd: () => view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length, { y: "end" }) }),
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
    if (autoFocus) {
      if (cursorAtEnd) view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
      view.focus();
    }
    const refocus = () => {
      if (autoFocus) requestAnimationFrame(() => { retakeFocus(view.contentDOM); view.focus(); });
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

  // Before the next keystroke, so that nothing is typed over a text no longer shown.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!follow || !view || view.state.doc.toString() === value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: { anchor: Math.min(view.state.selection.main.head, value.length) },
      annotations: fromValue.of(true),
    });
  }, [value, follow]);

  return <div className="note-editor" ref={parentRef} />;
}
